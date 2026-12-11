-- P06 OPD consultation (EMR). Signed notes are locked; changes are addenda.

create table public.icd10_codes (code text primary key, title text not null);
alter table public.icd10_codes enable row level security;
create policy icd_read on public.icd10_codes for select to authenticated using (true);
grant select on public.icd10_codes to authenticated;

create table public.vitals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  visit_id uuid references public.visits(id),
  temp_c numeric(4,1) check (temp_c between 25 and 45),
  pulse int check (pulse between 20 and 250),
  bp_sys int check (bp_sys between 40 and 300),
  bp_dia int check (bp_dia between 20 and 200),
  resp_rate int check (resp_rate between 4 and 80),
  spo2 int check (spo2 between 40 and 100),
  weight_kg numeric(5,2) check (weight_kg between 0.3 and 400),
  height_cm numeric(5,1) check (height_cm between 20 and 260),
  notes text,
  recorded_by uuid default auth.uid(),
  recorded_at timestamptz not null default now()
);

create table public.encounter_notes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  visit_id uuid not null references public.visits(id),
  doctor_id uuid references public.doctors(id),
  complaints text, history text, examination text,
  diagnoses jsonb not null default '[]',          -- [{code, title}]
  advice text,
  follow_up_date date,
  status text not null default 'draft' check (status in ('draft','signed')),
  copied_from uuid references public.encounter_notes(id),
  copy_reviewed boolean not null default false,
  author_id uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  signed_by uuid, signed_at timestamptz,
  unique (visit_id)
);

create or replace function public.tg_note_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'signed' then raise exception 'Signed notes are locked. Add an addendum instead.' using errcode = '42501'; end if;
  if new.status = 'signed' and current_setting('cureos.sign', true) is distinct from 'on' then raise exception 'Use Sign to sign a note' using errcode = '42501'; end if;
  new.updated_at := now();
  return new;
end; $$;
create trigger note_lock before update on public.encounter_notes for each row execute function public.tg_note_lock();

create table public.note_addenda (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  note_id uuid not null references public.encounter_notes(id),
  body text not null check (length(trim(body)) > 0),
  author_id uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

-- templates, personal favourites and order sets
create table public.note_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  owner_id uuid references auth.users(id),      -- set = personal favourite
  kind text not null check (kind in ('template','favourite','order_set')),
  specialty text,
  name text not null,
  body jsonb not null default '{}',             -- {complaints, history, examination, advice, diagnoses[], service_ids[], rx[]}
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- investigation and procedure orders; billing and lab hang off these
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  visit_id uuid references public.visits(id),
  note_id uuid references public.encounter_notes(id),
  kind text not null check (kind in ('consultation','lab','radiology','procedure','other')),
  service_id uuid references public.services(id),
  description text not null,
  priority text not null default 'routine' check (priority in ('routine','urgent','stat')),
  status text not null default 'ordered' check (status in ('ordered','in_progress','completed','cancelled')),
  cancel_reason text,
  ordered_by uuid default auth.uid(),
  ordered_at timestamptz not null default now()
);
create index orders_visit on public.orders(visit_id);
create index orders_patient on public.orders(patient_id);

-- RLS
select public.apply_rls('encounter_notes', 'opd_emr');
select public.apply_rls('note_addenda', 'opd_emr');
alter table public.vitals enable row level security;
create policy vitals_sel on public.vitals for select to authenticated using (public.has_permission(org_id, branch_id, 'opd_emr', 'view') or public.has_permission(org_id, branch_id, 'nursing', 'view'));
create policy vitals_ins on public.vitals for insert to authenticated with check ((public.has_permission(org_id, branch_id, 'nursing', 'create') or public.has_permission(org_id, branch_id, 'opd_emr', 'create')) and public.branch_in_org(branch_id, org_id));
grant select, insert on public.vitals to authenticated;    -- vitals are corrected by a new entry
create trigger audit_vitals after insert on public.vitals for each row execute function public.tg_audit_row();

alter table public.note_templates enable row level security;
create policy nt_sel on public.note_templates for select to authenticated using (public.has_permission(org_id, null, 'opd_emr', 'view') and (owner_id is null or owner_id = auth.uid()));
create policy nt_ins on public.note_templates for insert to authenticated with check (
  public.has_permission(org_id, branch_id, 'opd_emr', 'create') and (owner_id = auth.uid() or (owner_id is null and public.has_permission(org_id, branch_id, 'admin', 'edit'))));
create policy nt_upd on public.note_templates for update to authenticated using (owner_id = auth.uid() or public.has_permission(org_id, branch_id, 'admin', 'edit'))
  with check (owner_id = auth.uid() or public.has_permission(org_id, branch_id, 'admin', 'edit'));
grant select, insert, update on public.note_templates to authenticated;

alter table public.orders enable row level security;
create policy orders_sel on public.orders for select to authenticated using (
  public.has_permission(org_id, branch_id, 'opd_emr', 'view') or public.has_permission(org_id, branch_id, 'billing', 'view')
  or (kind = 'lab' and public.has_permission(org_id, branch_id, 'lab', 'view')) or (kind = 'radiology' and public.has_permission(org_id, branch_id, 'radiology', 'view'))
  or public.has_permission(org_id, branch_id, 'nursing', 'view'));
create policy orders_ins on public.orders for insert to authenticated with check (
  (public.has_permission(org_id, branch_id, 'opd_emr', 'create') or (kind = 'lab' and public.has_permission(org_id, branch_id, 'lab', 'create'))
   or public.has_permission(org_id, branch_id, 'billing', 'create')) and public.branch_in_org(branch_id, org_id) and kind <> 'consultation');
create policy orders_upd on public.orders for update to authenticated using (public.has_permission(org_id, branch_id, 'opd_emr', 'edit') or public.has_permission(org_id, branch_id, 'lab', 'edit'))
  with check (status <> 'cancelled' or cancel_reason is not null);
grant select, insert, update on public.orders to authenticated;
create trigger audit_orders after insert or update on public.orders for each row execute function public.tg_audit_row();

-- consultation charge: every OPD visit carries a consultation order for the doctor's consult service
create or replace function public.tg_visit_consult_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare d public.doctors;
begin
  select * into d from public.doctors where id = new.doctor_id;
  if d.consult_service_id is not null then
    insert into public.orders(org_id, branch_id, patient_id, visit_id, kind, service_id, description, status, ordered_by)
    values (new.org_id, new.branch_id, new.patient_id, new.id, 'consultation', d.consult_service_id, 'Consultation: ' || d.name, 'completed', auth.uid());
  end if;
  return new;
end; $$;
create trigger visit_consult_order after insert on public.visits for each row execute function public.tg_visit_consult_order();

-- start (or reopen) the note for a visit and mark the patient as in consultation
create or replace function public.start_consult(_visit uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v public.visits; nid uuid;
begin
  select * into v from public.visits where id = _visit;
  if not public.has_permission(v.org_id, v.branch_id, 'opd_emr', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  select id into nid from public.encounter_notes where visit_id = _visit;
  if nid is null then
    insert into public.encounter_notes(org_id, branch_id, patient_id, visit_id, doctor_id)
    values (v.org_id, v.branch_id, v.patient_id, v.id, v.doctor_id) returning id into nid;
  end if;
  update public.appointments set status = 'in_consult', called_at = coalesce(called_at, now()) where visit_id = _visit and status = 'checked_in';
  return nid;
end; $$;
grant execute on function public.start_consult(uuid) to authenticated;

-- sign: needs opd_emr.approve; copied-forward content must be marked reviewed
create or replace function public.sign_note(_note uuid) returns void
language plpgsql security definer set search_path = public as $$
declare n public.encounter_notes;
begin
  select * into n from public.encounter_notes where id = _note for update;
  if not public.has_permission(n.org_id, n.branch_id, 'opd_emr', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if n.status = 'signed' then raise exception 'Already signed'; end if;
  if n.copied_from is not null and not n.copy_reviewed then raise exception 'Review the copied-forward content before signing'; end if;
  if coalesce(trim(n.complaints),'') = '' and jsonb_array_length(n.diagnoses) = 0 then raise exception 'Add complaints or a diagnosis before signing'; end if;
  perform set_config('cureos.sign', 'on', true);
  update public.encounter_notes set status = 'signed', signed_by = auth.uid(), signed_at = now() where id = _note;
  perform set_config('cureos.sign', 'off', true);
  update public.appointments set status = 'completed', completed_at = now() where visit_id = n.visit_id and status in ('checked_in','in_consult');
  update public.visits set status = 'closed' where id = n.visit_id;
end; $$;
grant execute on function public.sign_note(uuid) to authenticated;
