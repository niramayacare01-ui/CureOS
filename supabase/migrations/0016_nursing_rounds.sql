-- P13 Nursing station and P14 Doctor rounds and orders.

create or replace function public.tg_append_only() returns trigger
language plpgsql as $$
begin raise exception 'This record cannot be changed. Add a new entry instead.' using errcode = '42501'; end; $$;

alter table public.vitals add column consciousness text check (consciousness in ('A','C','V','P','U')), add column on_oxygen boolean;
alter table public.drugs add column barcode text;
alter table public.ipd_settings add column verbal_countersign_hours int not null default 24 check (verbal_countersign_hours between 1 and 72);

-- ---------- NEWS2 (Royal College of Physicians, SpO2 scale 1) ----------
create or replace function public.news2(_rr int, _spo2 int, _o2 boolean, _sys int, _pulse int, _avpu text, _temp numeric) returns jsonb
language plpgsql immutable as $$
declare p jsonb := '{}'; s int; total int := 0; missing text[] := '{}'; any3 boolean := false;
begin
  if _rr is null then missing := missing || 'respiration rate'; else
    s := case when _rr <= 8 then 3 when _rr <= 11 then 1 when _rr <= 20 then 0 when _rr <= 24 then 2 else 3 end; p := p || jsonb_build_object('Respiration rate', jsonb_build_array(_rr, s)); total := total + s; any3 := any3 or s = 3; end if;
  if _spo2 is null then missing := missing || 'SpO2'; else
    s := case when _spo2 <= 91 then 3 when _spo2 <= 93 then 2 when _spo2 <= 95 then 1 else 0 end; p := p || jsonb_build_object('SpO2', jsonb_build_array(_spo2, s)); total := total + s; any3 := any3 or s = 3; end if;
  s := case when coalesce(_o2, false) then 2 else 0 end; p := p || jsonb_build_object('Air or oxygen', jsonb_build_array(case when coalesce(_o2,false) then 'oxygen' else 'air' end, s)); total := total + s;
  if _sys is null then missing := missing || 'systolic BP'; else
    s := case when _sys <= 90 then 3 when _sys <= 100 then 2 when _sys <= 110 then 1 when _sys <= 219 then 0 else 3 end; p := p || jsonb_build_object('Systolic BP', jsonb_build_array(_sys, s)); total := total + s; any3 := any3 or s = 3; end if;
  if _pulse is null then missing := missing || 'pulse'; else
    s := case when _pulse <= 40 then 3 when _pulse <= 50 then 1 when _pulse <= 90 then 0 when _pulse <= 110 then 1 when _pulse <= 130 then 2 else 3 end; p := p || jsonb_build_object('Pulse', jsonb_build_array(_pulse, s)); total := total + s; any3 := any3 or s = 3; end if;
  if _avpu is null then missing := missing || 'consciousness'; else
    s := case when _avpu = 'A' then 0 else 3 end; p := p || jsonb_build_object('Consciousness', jsonb_build_array(_avpu, s)); total := total + s; any3 := any3 or s = 3; end if;
  if _temp is null then missing := missing || 'temperature'; else
    s := case when _temp <= 35.0 then 3 when _temp <= 36.0 then 1 when _temp <= 38.0 then 0 when _temp <= 39.0 then 1 else 2 end; p := p || jsonb_build_object('Temperature', jsonb_build_array(_temp, s)); total := total + s; any3 := any3 or s = 3; end if;
  return jsonb_build_object('score', total, 'parts', p, 'missing', to_jsonb(missing),
    'risk', case when array_length(missing,1) > 0 then 'incomplete' when total >= 7 then 'high' when total >= 5 then 'medium' when any3 then 'low-medium' else 'low' end);
end; $$;

-- ---------- nursing records ----------
create table public.io_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  kind text not null check (kind in ('intake','output')),
  route text not null,            -- oral, IV, RT feed / urine, drain, vomit, stool
  volume_ml int not null check (volume_ml between 0 and 10000),
  at timestamptz not null default now(), recorded_by uuid default auth.uid(), notes text
);
create table public.nursing_notes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  note text not null check (length(trim(note)) > 0),
  at timestamptz not null default now(), recorded_by uuid default auth.uid()
);
create table public.risk_assessments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  kind text not null check (kind in ('braden','morse')),
  inputs jsonb not null, score int not null, risk text not null,
  at timestamptz not null default now(), recorded_by uuid default auth.uid()
);
create table public.nursing_tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  title text not null, due_at timestamptz not null,
  status text not null default 'open' check (status in ('open','done','cancelled')),
  done_at timestamptz, done_by uuid, notes text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create table public.handovers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  shift text not null check (shift in ('morning','evening','night')),
  situation text not null, background text, assessment text, recommendation text,
  given_by uuid default auth.uid(), at timestamptz not null default now(),
  received_by uuid, received_at timestamptz
);
select public.apply_rls(t, 'nursing') from unnest(array['io_entries','nursing_notes','risk_assessments','nursing_tasks','handovers']) t;
create trigger nn_append before update or delete on public.nursing_notes for each row execute function public.tg_append_only();
create trigger io_append before update or delete on public.io_entries for each row execute function public.tg_append_only();
create trigger ra_append before update or delete on public.risk_assessments for each row execute function public.tg_append_only();
-- doctors read the nursing record during rounds
create policy io_sel_ipd on public.io_entries for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view'));
create policy nn_sel_ipd on public.nursing_notes for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view'));
create policy ra_sel_ipd on public.risk_assessments for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view'));
create policy ho_sel_ipd on public.handovers for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view'));

create or replace function public.tg_handover_guard() returns trigger language plpgsql as $$
begin
  if old.received_at is not null then raise exception 'Handover already acknowledged' using errcode = '42501'; end if;
  if new.situation is distinct from old.situation or new.background is distinct from old.background or new.assessment is distinct from old.assessment or new.recommendation is distinct from old.recommendation or new.given_by is distinct from old.given_by then
    raise exception 'Handover content cannot change after it is given' using errcode = '42501'; end if;
  if new.received_by is distinct from auth.uid() then raise exception 'Acknowledge as yourself'; end if;
  if new.received_by = old.given_by then raise exception 'Another nurse must receive the handover'; end if;
  return new;
end; $$;
create trigger ho_guard before update on public.handovers for each row execute function public.tg_handover_guard();

-- ---------- inpatient medication orders and MAR ----------
create table public.ipd_med_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  patient_id uuid not null references public.patients(id),
  drug_id uuid not null references public.drugs(id),
  generic_name text not null, dose numeric not null check (dose > 0), dose_unit text not null default 'unit',
  route text not null, frequency text not null check (frequency in ('OD','BD','TDS','QID','HS','SOS','STAT','Q4H','Q6H','Q8H','WEEKLY')),
  instructions text,
  start_at timestamptz not null default now(), stop_at timestamptz,
  status text not null default 'active' check (status in ('active','stopped')),
  stop_reason text,
  warnings jsonb not null default '[]', override_reason text,
  ordered_by uuid not null default auth.uid(), ordered_at timestamptz not null default now(),
  is_verbal boolean not null default false, verbal_doctor text,
  countersign_due_at timestamptz, countersigned_by uuid, countersigned_at timestamptz
);
create index med_orders_adm on public.ipd_med_orders(admission_id, status);

create table public.mar_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  order_id uuid not null references public.ipd_med_orders(id),
  admission_id uuid not null references public.admissions(id),
  scheduled_at timestamptz not null,
  status text not null check (status in ('given','held','missed','refused')),
  reason text,
  dose_given numeric,
  patient_scan_ok boolean not null default false, drug_scan_ok boolean not null default false, scan_override_reason text,
  recorded_by uuid not null default auth.uid(), at timestamptz not null default now(),
  check (status = 'given' or coalesce(trim(reason), '') <> ''),
  check (status <> 'given' or (patient_scan_ok and drug_scan_ok) or coalesce(trim(scan_override_reason), '') <> '')
);
create unique index mar_once on public.mar_entries(order_id, scheduled_at);
create trigger mar_append before update or delete on public.mar_entries for each row execute function public.tg_append_only();

alter table public.ipd_med_orders enable row level security;
alter table public.mar_entries enable row level security;
create policy med_sel on public.ipd_med_orders for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view') or public.has_permission(org_id, branch_id, 'nursing', 'view') or public.has_permission(org_id, branch_id, 'pharmacy', 'view'));
create policy mar_sel on public.mar_entries for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view') or public.has_permission(org_id, branch_id, 'nursing', 'view'));
grant select on public.ipd_med_orders, public.mar_entries to authenticated;
create trigger audit_med_orders after insert or update on public.ipd_med_orders for each row execute function public.tg_audit_row();
create trigger audit_mar after insert on public.mar_entries for each row execute function public.tg_audit_row();

-- scheduled administration times (IST clock) for each frequency
create or replace function public.freq_times(_f text) returns time[] language sql immutable as $$
  select case _f when 'OD' then array['09:00'::time] when 'BD' then array['09:00'::time,'21:00'] when 'TDS' then array['08:00'::time,'14:00','20:00']
    when 'QID' then array['06:00'::time,'12:00','18:00','23:59'] when 'HS' then array['22:00'::time] when 'Q6H' then array['00:00'::time,'06:00','12:00','18:00']
    when 'Q8H' then array['06:00'::time,'14:00','22:00'] when 'Q4H' then array['02:00'::time,'06:00','10:00','14:00','18:00','22:00'] else array[]::time[] end;
$$;

-- doses due between two times; stopped orders stop producing doses at their stop time
create or replace function public.mar_due(_branch uuid, _adm uuid, _from timestamptz, _to timestamptz)
returns table(order_id uuid, admission_id uuid, scheduled_at timestamptz, generic_name text, dose numeric, dose_unit text, route text, frequency text, is_verbal boolean, countersigned boolean, entry_status text, entry_reason text, entry_at timestamptz)
language sql stable security definer set search_path = public as $$
  with o as (
    select * from public.ipd_med_orders m
    where m.branch_id = _branch and (_adm is null or m.admission_id = _adm)
      and (public.has_permission(m.org_id, m.branch_id, 'nursing', 'view') or public.has_permission(m.org_id, m.branch_id, 'ipd', 'view'))
      and exists (select 1 from public.admissions a where a.id = m.admission_id and a.status in ('admitted','discharge_ordered'))
  ), slots as (
    select o.id, d.d + t.t as local_ts
    from o cross join lateral unnest(public.freq_times(o.frequency)) t(t)
    cross join lateral generate_series(((_from at time zone 'Asia/Kolkata')::date - 1), (_to at time zone 'Asia/Kolkata')::date, interval '1 day') d(d)
    union all select o.id, (o.start_at at time zone 'Asia/Kolkata') from o where o.frequency in ('STAT','WEEKLY')
    union all select o.id, (o.start_at at time zone 'Asia/Kolkata') + (k * interval '7 days') from o cross join generate_series(1, 52) k where o.frequency = 'WEEKLY'
  )
  select o.id, o.admission_id, (s.local_ts at time zone 'Asia/Kolkata') sched, o.generic_name, o.dose, o.dose_unit, o.route, o.frequency, o.is_verbal, o.countersigned_at is not null,
         e.status, e.reason, e.at
  from slots s join o on o.id = s.id
  left join public.mar_entries e on e.order_id = o.id and e.scheduled_at = (s.local_ts at time zone 'Asia/Kolkata')
  where (s.local_ts at time zone 'Asia/Kolkata') between _from and _to
    and (s.local_ts at time zone 'Asia/Kolkata') >= o.start_at - interval '1 minute'
    and (o.stop_at is null or (s.local_ts at time zone 'Asia/Kolkata') < o.stop_at or e.id is not null)
  order by 3, 4;
$$;
grant execute on function public.mar_due(uuid, uuid, timestamptz, timestamptz) to authenticated;

create or replace function public.med_order_create(_adm uuid, _drug uuid, _dose numeric, _unit text, _route text, _freq text, _instructions text,
  _days int, _override text, _verbal_doctor text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.admissions; dr public.drugs; w jsonb; verbal boolean; st public.ipd_settings; oid uuid;
begin
  select * into a from public.admissions where id = _adm;
  if a.status not in ('admitted','discharge_ordered') then raise exception 'Patient is not admitted'; end if;
  verbal := not public.has_permission(a.org_id, a.branch_id, 'ipd', 'approve');
  if verbal then
    if not public.has_permission(a.org_id, a.branch_id, 'nursing', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
    if coalesce(trim(_verbal_doctor), '') = '' then raise exception 'Name the doctor who gave the verbal order'; end if;
  end if;
  select * into dr from public.drugs where id = _drug and org_id = a.org_id and is_active;
  if dr.id is null then raise exception 'Unknown drug'; end if;
  w := coalesce(to_jsonb(array(select row_to_json(x) from public.rx_check(a.patient_id, _drug, _dose, _freq, null, null) x)), '[]');
  if jsonb_array_length(w) > 0 and coalesce(trim(_override), '') = '' then
    raise exception 'Safety warnings: %. Enter a reason to override.', (select string_agg(e->>'message', '; ') from jsonb_array_elements(w) e);
  end if;
  select * into st from public.ipd_settings where branch_id = a.branch_id;
  insert into public.ipd_med_orders(org_id, branch_id, admission_id, patient_id, drug_id, generic_name, dose, dose_unit, route, frequency, instructions, stop_at, warnings, override_reason, is_verbal, verbal_doctor, countersign_due_at)
  values (a.org_id, a.branch_id, _adm, a.patient_id, _drug, dr.generic_name, _dose, coalesce(_unit, 'unit'), coalesce(_route, dr.route), _freq, nullif(trim(_instructions), ''),
          case when coalesce(_days, 0) > 0 then now() + make_interval(days => _days) end, w, nullif(trim(_override), ''), verbal, nullif(trim(_verbal_doctor), ''),
          case when verbal then now() + make_interval(hours => coalesce(st.verbal_countersign_hours, 24)) end)
  returning id into oid;
  if jsonb_array_length(w) > 0 then
    insert into public.audit_log(org_id, branch_id, actor_id, action, entity, entity_id, summary, changes)
    values (a.org_id, a.branch_id, auth.uid(), 'create', 'medication_override', oid::text, 'Safety warning overridden: ' || _override, w);
  end if;
  return oid;
end; $$;
grant execute on function public.med_order_create(uuid, uuid, numeric, text, text, text, text, int, text, text) to authenticated;

create or replace function public.med_order_stop(_order uuid, _reason text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ipd_med_orders;
begin
  select * into o from public.ipd_med_orders where id = _order for update;
  if not public.has_permission(o.org_id, o.branch_id, 'ipd', 'approve') then raise exception 'Only a doctor can stop a medicine' using errcode = '42501'; end if;
  if o.status = 'stopped' then raise exception 'Already stopped'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Give a reason'; end if;
  update public.ipd_med_orders set status = 'stopped', stop_at = now(), stop_reason = _reason where id = _order;
end; $$;
grant execute on function public.med_order_stop(uuid, text) to authenticated;

create or replace function public.med_order_countersign(_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ipd_med_orders;
begin
  select * into o from public.ipd_med_orders where id = _order for update;
  if not public.has_permission(o.org_id, o.branch_id, 'ipd', 'approve') then raise exception 'Only a doctor can countersign' using errcode = '42501'; end if;
  if not o.is_verbal or o.countersigned_at is not null then raise exception 'Nothing to countersign'; end if;
  update public.ipd_med_orders set countersigned_by = auth.uid(), countersigned_at = now() where id = _order;
end; $$;
grant execute on function public.med_order_countersign(uuid) to authenticated;

create or replace function public.mar_record(_order uuid, _scheduled timestamptz, _status text, _reason text, _patient_code text, _drug_code text, _override text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ipd_med_orders; uh text; dc text; pok boolean; dok boolean;
begin
  select * into o from public.ipd_med_orders where id = _order;
  if not public.has_permission(o.org_id, o.branch_id, 'nursing', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.mar_due(o.branch_id, o.admission_id, _scheduled - interval '1 minute', _scheduled + interval '1 minute') d where d.order_id = _order and d.scheduled_at = _scheduled)
     and o.frequency <> 'SOS' then raise exception 'That dose is not due (the order may have been stopped)'; end if;
  if o.frequency = 'SOS' and o.status <> 'active' then raise exception 'Order is stopped'; end if;
  select uhid into uh from public.patients where id = o.patient_id;
  select coalesce(barcode, upper(left(id::text, 8))) into dc from public.drugs where id = o.drug_id;
  pok := upper(trim(coalesce(_patient_code, ''))) = upper(uh);
  dok := upper(trim(coalesce(_drug_code, ''))) = upper(dc);
  if _status = 'given' and coalesce(trim(_patient_code), '') <> '' and not pok then raise exception 'Wrong patient: wristband does not match this patient'; end if;
  if _status = 'given' and coalesce(trim(_drug_code), '') <> '' and not dok then raise exception 'Wrong drug: the scanned code does not match this order'; end if;
  insert into public.mar_entries(org_id, branch_id, order_id, admission_id, scheduled_at, status, reason, dose_given, patient_scan_ok, drug_scan_ok, scan_override_reason)
  values (o.org_id, o.branch_id, _order, o.admission_id, _scheduled, _status, nullif(trim(_reason), ''), case when _status = 'given' then o.dose end, pok, dok, nullif(trim(_override), ''));
end; $$;
grant execute on function public.mar_record(uuid, timestamptz, text, text, text, text, text) to authenticated;

-- ---------- rounds: progress notes, problems, consults, procedures ----------
create table public.progress_notes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  kind text not null default 'soap' check (kind in ('soap','procedure','addendum')),
  subjective text, objective text, assessment text, plan text,
  procedure_name text, indication text, findings text, complications text,
  addendum_to uuid references public.progress_notes(id),
  status text not null default 'draft' check (status in ('draft','signed')),
  author_id uuid not null default auth.uid(), created_at timestamptz not null default now(),
  signed_at timestamptz
);
create table public.problem_list (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  problem text not null, icd_code text,
  status text not null default 'active' check (status in ('active','resolved')),
  noted_at timestamptz not null default now(), resolved_at timestamptz, created_by uuid default auth.uid()
);
create table public.consult_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  to_doctor_id uuid references public.doctors(id), to_department_id uuid references public.departments(id),
  reason text not null, urgency text not null default 'routine' check (urgency in ('routine','urgent','emergency')),
  status text not null default 'requested' check (status in ('requested','seen','closed')),
  response text, responded_by uuid, responded_at timestamptz,
  requested_by uuid default auth.uid(), requested_at timestamptz not null default now()
);
alter table public.progress_notes enable row level security;
create policy pn_sel on public.progress_notes for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view') or public.has_permission(org_id, branch_id, 'nursing', 'view'));
create policy pn_ins on public.progress_notes for insert to authenticated with check (public.has_permission(org_id, branch_id, 'ipd', 'approve') and author_id = auth.uid() and status = 'draft' and public.branch_in_org(branch_id, org_id));
create policy pn_upd on public.progress_notes for update to authenticated using (author_id = auth.uid() and status = 'draft') with check (author_id = auth.uid());
grant select, insert, update on public.progress_notes to authenticated;
create trigger audit_progress_notes after insert or update on public.progress_notes for each row execute function public.tg_audit_row();
create or replace function public.tg_pn_lock() returns trigger language plpgsql as $$
begin
  if old.status = 'signed' then raise exception 'Signed notes are locked. Add an addendum.' using errcode = '42501'; end if;
  if new.status = 'signed' and current_setting('cureos.sign', true) is distinct from 'on' then raise exception 'Use Sign' using errcode = '42501'; end if;
  return new;
end; $$;
create trigger pn_lock before update on public.progress_notes for each row execute function public.tg_pn_lock();
create or replace function public.sign_progress_note(_note uuid) returns void
language plpgsql security definer set search_path = public as $$
declare n public.progress_notes;
begin
  select * into n from public.progress_notes where id = _note for update;
  if n.author_id <> auth.uid() or not public.has_permission(n.org_id, n.branch_id, 'ipd', 'approve') then raise exception 'Only the author can sign' using errcode = '42501'; end if;
  if n.status = 'signed' then raise exception 'Already signed'; end if;
  if n.kind = 'soap' and coalesce(trim(n.assessment), '') = '' and coalesce(trim(n.plan), '') = '' then raise exception 'Add an assessment or plan'; end if;
  if n.kind = 'procedure' and coalesce(trim(n.procedure_name), '') = '' then raise exception 'Name the procedure'; end if;
  if n.kind = 'addendum' and coalesce(trim(n.plan), '') = '' then raise exception 'Write the addendum text'; end if;
  perform set_config('cureos.sign', 'on', true);
  update public.progress_notes set status = 'signed', signed_at = now() where id = _note;
  perform set_config('cureos.sign', 'off', true);
end; $$;
grant execute on function public.sign_progress_note(uuid) to authenticated;

select public.apply_rls('problem_list', 'ipd');
select public.apply_rls('consult_requests', 'ipd');
create policy pl_sel_n on public.problem_list for select to authenticated using (public.has_permission(org_id, branch_id, 'nursing', 'view'));

-- rounds list: admitted patients with their latest NEWS2, pending results and unsigned verbal orders
create or replace function public.rounds_list(_branch uuid)
returns table(admission_id uuid, admission_no text, patient_id uuid, full_name text, uhid text, bed text, doctor text, admitted_at timestamptz, status text,
  news2 int, news2_risk text, vitals_at timestamptz, pending_results int, verbal_unsigned int, open_consults int)
language sql stable security definer set search_path = public as $$
  select a.id, a.admission_no, a.patient_id, p.full_name, p.uhid, b.code, d.name, a.admitted_at, a.status,
    (n.j->>'score')::int, n.j->>'risk', v.recorded_at,
    ((select count(*) from public.lab_requests l where l.visit_id = a.visit_id and l.status not in ('signed','rejected'))
      + (select count(*) from public.radiology_requests r where r.visit_id = a.visit_id and r.status not in ('signed','cancelled')))::int,
    (select count(*) from public.ipd_med_orders m where m.admission_id = a.id and m.is_verbal and m.countersigned_at is null)::int,
    (select count(*) from public.consult_requests c where c.admission_id = a.id and c.status = 'requested')::int
  from public.admissions a
  join public.patients p on p.id = a.patient_id
  left join public.bed_stays s on s.admission_id = a.id and s.to_at is null
  left join public.beds b on b.id = s.bed_id
  left join public.doctors d on d.id = a.doctor_id
  left join lateral (select * from public.vitals x where x.visit_id = a.visit_id order by recorded_at desc limit 1) v on true
  left join lateral (select public.news2(v.resp_rate, v.spo2, v.on_oxygen, v.bp_sys, v.pulse, v.consciousness, v.temp_c) j) n on v.id is not null
  where a.branch_id = _branch and a.status in ('admitted','discharge_ordered')
    and (public.has_permission(a.org_id, a.branch_id, 'ipd', 'view') or public.has_permission(a.org_id, a.branch_id, 'nursing', 'view'))
  order by 13 desc, coalesce((n.j->>'score')::int, -1) desc, a.admitted_at;
$$;
grant execute on function public.rounds_list(uuid) to authenticated;

-- nurses chart vitals on the admission visit
create policy vitals_ins_nursing on public.vitals for insert to authenticated with check (public.has_permission(org_id, branch_id, 'nursing', 'create'));
create policy vitals_sel_ipd on public.vitals for select to authenticated using (public.has_permission(org_id, branch_id, 'nursing', 'view') or public.has_permission(org_id, branch_id, 'ipd', 'view'));
