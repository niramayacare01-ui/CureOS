-- P07 Drug master, prescriptions and safety checks. Drug facts come only from admin-entered masters.

create table public.drugs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  generic_name text not null,
  brand_name text,
  strength text not null,                  -- as printed, e.g. "500 mg"
  strength_mg numeric,                     -- per unit, for dose checks
  form text not null check (form in ('tablet','capsule','syrup','suspension','injection','drops','cream','ointment','inhaler','other')),
  route text not null default 'oral',
  schedule text not null default 'unclassified' check (schedule in ('unclassified','otc','H','H1','X','NDPS','G')),
  drug_class text,                         -- for duplicate-therapy checks
  max_single_dose_mg numeric,
  max_daily_dose_mg numeric,
  paed_max_mg_per_kg_day numeric,
  gst_rate_bp int not null default 1200,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, generic_name, strength, form, brand_name)
);
create table public.drug_interactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  generic_a text not null, generic_b text not null,
  severity text not null check (severity in ('minor','moderate','major','contraindicated')),
  note text,
  is_active boolean not null default true,
  unique (org_id, generic_a, generic_b)
);
select public.apply_master_rls('drugs');
select public.apply_master_rls('drug_interactions');

create table public.prescriptions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  visit_id uuid references public.visits(id),
  note_id uuid references public.encounter_notes(id),
  rx_no text,
  status text not null default 'draft' check (status in ('draft','signed','cancelled')),
  regional_language text,
  prescriber_id uuid default auth.uid(),
  created_at timestamptz not null default now(),
  signed_at timestamptz,
  dispense_status text not null default 'pending' check (dispense_status in ('pending','partial','dispensed')),
  unique (visit_id)
);
create table public.prescription_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  prescription_id uuid not null references public.prescriptions(id),
  drug_id uuid not null references public.drugs(id),
  generic_name text not null,
  dose numeric not null check (dose > 0),        -- units per administration (e.g. 1 tablet)
  dose_unit text not null default 'unit',
  route text not null,
  frequency text not null check (frequency in ('OD','BD','TDS','QID','HS','SOS','STAT','Q4H','Q6H','Q8H','WEEKLY')),
  duration_days int not null check (duration_days between 0 and 365),
  instructions text,
  instructions_regional text,
  qty int,
  warnings jsonb not null default '[]',
  override_reason text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.rx_overrides (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  prescription_item_id uuid not null references public.prescription_items(id),
  patient_id uuid not null references public.patients(id),
  warnings jsonb not null,
  reason text not null,
  overridden_by uuid not null default auth.uid(),
  at timestamptz not null default now()
);

create or replace function public.freq_per_day(_f text) returns numeric language sql immutable as $$
  select case _f when 'OD' then 1 when 'HS' then 1 when 'BD' then 2 when 'TDS' then 3 when 'QID' then 4 when 'Q4H' then 6
    when 'Q6H' then 4 when 'Q8H' then 3 when 'STAT' then 1 when 'SOS' then 1 when 'WEEKLY' then 1.0/7 else 1 end $$;

-- the safety engine: allergy, duplicate therapy, interaction, dose (incl. weight-based paediatric) checks
create or replace function public.rx_check(_patient uuid, _drug uuid, _dose numeric, _frequency text, _prescription uuid default null, _exclude_item uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d public.drugs; p public.patients; w jsonb := '[]'; r record; r2 record; mg numeric; daily numeric; wt numeric; age int;
begin
  select * into d from public.drugs where id = _drug;
  select * into p from public.patients where id = _patient;
  if d.id is null or p.id is null or d.org_id <> p.org_id then raise exception 'Unknown drug or patient'; end if;
  if not (public.has_permission(p.org_id, null, 'prescriptions', 'view')) then raise exception 'not allowed' using errcode = '42501'; end if;
  -- allergy: substance matches generic name or drug class
  for r in select substance, severity from public.patient_allergies a
           where a.patient_id = any(coalesce(public.patient_history_ids(_patient), array[_patient])) and a.is_active
             and (lower(d.generic_name) like '%' || lower(trim(a.substance)) || '%' or lower(coalesce(d.drug_class,'')) = lower(trim(a.substance))) loop
    w := w || jsonb_build_object('type','allergy','level','block','message', format('Patient is allergic to %s (%s)', r.substance, r.severity));
  end loop;
  -- duplicate therapy and interactions against other active items on this prescription
  if _prescription is not null then
    for r in select i.generic_name, dd.drug_class from public.prescription_items i join public.drugs dd on dd.id = i.drug_id
             where i.prescription_id = _prescription and i.is_active and (_exclude_item is null or i.id <> _exclude_item) loop
      if lower(r.generic_name) = lower(d.generic_name) then
        w := w || jsonb_build_object('type','duplicate','level','warn','message', format('%s is already on this prescription', d.generic_name));
      elsif d.drug_class is not null and lower(coalesce(r.drug_class,'')) = lower(d.drug_class) then
        w := w || jsonb_build_object('type','duplicate','level','warn','message', format('Duplicate therapy: %s and %s are both %s', r.generic_name, d.generic_name, d.drug_class));
      end if;
      for r2 in select x.severity, x.note, r.generic_name as other from public.drug_interactions x
               where x.org_id = d.org_id and x.is_active and
                 ((lower(x.generic_a) = lower(d.generic_name) and lower(x.generic_b) = lower(r.generic_name)) or
                  (lower(x.generic_b) = lower(d.generic_name) and lower(x.generic_a) = lower(r.generic_name))) loop
        w := w || jsonb_build_object('type','interaction','level', case when r2.severity in ('major','contraindicated') then 'block' else 'warn' end,
                 'message', format('%s interaction with %s%s', initcap(r2.severity), r2.other, coalesce(': ' || r2.note, '')));
      end loop;
    end loop;
  end if;
  -- dose checks (only when the master has limits)
  if d.strength_mg is not null then
    mg := _dose * d.strength_mg;
    daily := mg * public.freq_per_day(_frequency);
    if d.max_single_dose_mg is not null and mg > d.max_single_dose_mg then
      w := w || jsonb_build_object('type','dose','level','block','message', format('Single dose %s mg is above the limit of %s mg', mg, d.max_single_dose_mg));
    end if;
    if d.max_daily_dose_mg is not null and daily > d.max_daily_dose_mg then
      w := w || jsonb_build_object('type','dose','level','block','message', format('Daily dose %s mg is above the limit of %s mg', round(daily,1), d.max_daily_dose_mg));
    end if;
    age := public.age_years(p.dob);
    if d.paed_max_mg_per_kg_day is not null and age is not null and age < 18 then
      select weight_kg into wt from public.vitals where patient_id = _patient and weight_kg is not null order by recorded_at desc limit 1;
      if wt is null then
        w := w || jsonb_build_object('type','dose','level','block','message','Child: record a weight before prescribing this drug');
      elsif daily > d.paed_max_mg_per_kg_day * wt then
        w := w || jsonb_build_object('type','dose','level','block','message', format('Paediatric dose %s mg/day is above %s mg/kg/day for %s kg (max %s mg/day)', round(daily,1), d.paed_max_mg_per_kg_day, wt, round(d.paed_max_mg_per_kg_day * wt,1)));
      end if;
    end if;
  end if;
  return w;
end; $$;
grant execute on function public.rx_check(uuid,uuid,numeric,text,uuid,uuid) to authenticated;

-- server-side enforcement: any warning needs a written override reason, which is logged
create or replace function public.tg_rx_item_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare rx public.prescriptions; w jsonb; d public.drugs;
begin
  select * into rx from public.prescriptions where id = new.prescription_id;
  if rx.status <> 'draft' then raise exception 'Signed prescriptions cannot be changed' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' and not new.is_active and old.is_active then return new; end if;  -- removing a line
  select * into d from public.drugs where id = new.drug_id;
  new.generic_name := d.generic_name;
  new.org_id := rx.org_id; new.branch_id := rx.branch_id;
  w := public.rx_check(rx.patient_id, new.drug_id, new.dose, new.frequency, rx.id, new.id);
  new.warnings := w;
  if jsonb_array_length(w) > 0 and coalesce(length(trim(new.override_reason)), 0) < 5 then
    raise exception 'SAFETY: %', (select string_agg(x->>'message', '; ') from jsonb_array_elements(w) x) using errcode = 'P0001', hint = 'override_reason required';
  end if;
  if new.qty is null and new.frequency not in ('SOS','STAT') then
    new.qty := ceil(new.dose * public.freq_per_day(new.frequency) * greatest(new.duration_days, 1));
  end if;
  return new;
end; $$;
create trigger rx_item_check before insert or update on public.prescription_items for each row execute function public.tg_rx_item_check();

create or replace function public.tg_rx_item_override_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare rx public.prescriptions;
begin
  if jsonb_array_length(new.warnings) > 0 and new.override_reason is not null and new.is_active then
    select * into rx from public.prescriptions where id = new.prescription_id;
    insert into public.rx_overrides(org_id, branch_id, prescription_item_id, patient_id, warnings, reason, overridden_by)
    values (new.org_id, new.branch_id, new.id, rx.patient_id, new.warnings, new.override_reason, coalesce(auth.uid(), rx.prescriber_id));
  end if;
  return new;
end; $$;
create trigger rx_item_override_log after insert or update on public.prescription_items for each row execute function public.tg_rx_item_override_log();

create or replace function public.tg_rx_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'signed' and (new.status not in ('signed') or new.patient_id <> old.patient_id or new.regional_language is distinct from old.regional_language)
     and current_setting('cureos.rx', true) is distinct from 'on' then
    raise exception 'Signed prescriptions cannot be changed' using errcode = '42501';
  end if;
  if new.status = 'signed' and old.status = 'draft' and current_setting('cureos.rx', true) is distinct from 'on' then
    raise exception 'Use Sign to sign a prescription' using errcode = '42501';
  end if;
  return new;
end; $$;
create trigger rx_lock before update on public.prescriptions for each row execute function public.tg_rx_lock();

create or replace function public.sign_prescription(_rx uuid) returns text
language plpgsql security definer set search_path = public as $$
declare rx public.prescriptions; no text;
begin
  select * into rx from public.prescriptions where id = _rx for update;
  if not public.has_permission(rx.org_id, rx.branch_id, 'prescriptions', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if rx.status <> 'draft' then raise exception 'Prescription is not a draft'; end if;
  if not exists (select 1 from public.prescription_items where prescription_id = _rx and is_active) then raise exception 'Add at least one medicine'; end if;
  no := public.next_number(rx.org_id, rx.branch_id, 'rx');
  perform set_config('cureos.rx', 'on', true);
  update public.prescriptions set status = 'signed', signed_at = now(), rx_no = no where id = _rx;
  perform set_config('cureos.rx', 'off', true);
  return no;
end; $$;
grant execute on function public.sign_prescription(uuid) to authenticated;

select public.apply_rls('prescriptions', 'prescriptions');
select public.apply_rls('prescription_items', 'prescriptions');
create policy rx_sel_pharm on public.prescriptions for select to authenticated using (status = 'signed' and public.has_permission(org_id, branch_id, 'pharmacy', 'view'));
create policy rxi_sel_pharm on public.prescription_items for select to authenticated using (public.has_permission(org_id, branch_id, 'pharmacy', 'view'));
alter table public.rx_overrides enable row level security;
create policy rxo_sel on public.rx_overrides for select to authenticated using (public.has_permission(org_id, branch_id, 'prescriptions', 'view') or public.has_permission(org_id, branch_id, 'quality', 'view'));
grant select on public.rx_overrides to authenticated;
create trigger audit_rx_overrides after insert on public.rx_overrides for each row execute function public.tg_audit_row();
