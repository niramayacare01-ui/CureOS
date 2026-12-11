-- P15 Discharge, P16 Emergency and medico-legal, P17 Operation theatre.

insert into public.modules(key, name, sort) values ('mlc','Medico-legal register',21) on conflict (key) do nothing;
select public.grant_role_defaults(o.id, '{
  "org_admin": {"mlc":"view,create,edit,approve,export,print"},
  "doctor": {"mlc":"view,create,print"},
  "medical_records": {"mlc":"view,print"},
  "lab_technician": {"ipd":"view"}, "pathologist": {"ipd":"view"},
  "nurse": {"nursing":"view,create,edit"}
}'::jsonb) from public.organisations o;
create or replace function public.grant_defaults_v3(_org uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.grant_role_defaults(_org, '{"org_admin": {"mlc":"view,create,edit,approve,export,print"}, "doctor": {"mlc":"view,create,print"}, "medical_records": {"mlc":"view,print"}, "lab_technician": {"ipd":"view"}, "pathologist": {"ipd":"view"}}'::jsonb);
end; $$;
revoke all on function public.grant_defaults_v3(uuid) from public, anon, authenticated;
create or replace function public.tg_org_seed_roles() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.seed_default_roles(new.id); perform public.grant_defaults_v2(new.id); perform public.grant_defaults_v3(new.id); return new; end; $$;

create or replace function public.ist_d(_t timestamptz) returns text language sql immutable as $$ select to_char(_t at time zone 'Asia/Kolkata', 'DD-Mon-YYYY') $$;
create or replace function public.ist_dt(_t timestamptz) returns text language sql immutable as $$ select to_char(_t at time zone 'Asia/Kolkata', 'DD-Mon-YYYY HH24:MI') $$;

-- =====================================================================
-- P15 DISCHARGE
-- =====================================================================
create table public.discharge_tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  kind text not null check (kind in ('doctor_summary','nursing','pharmacy_returns','lab','billing','insurance')),
  owner_module text not null, owner_action text not null default 'edit',
  status text not null default 'open' check (status in ('open','done','not_needed')),
  due_at timestamptz not null, done_by uuid, done_at timestamptz, note text,
  created_at timestamptz not null default now(),
  unique (admission_id, kind)
);
create table public.discharge_summaries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  discharge_type text not null,
  sections jsonb not null,            -- [{key,title,text,draft,source,missing,na,edited}]
  follow_up_date date, follow_up_doctor_id uuid references public.doctors(id), follow_up_appt_id uuid references public.appointments(id),
  status text not null default 'draft' check (status in ('draft','signed')),
  drafted_at timestamptz not null default now(), drafted_by uuid default auth.uid(),
  signed_by uuid, signed_at timestamptz
);
create unique index one_summary_per_admission on public.discharge_summaries(admission_id);
alter table public.discharge_tasks enable row level security;
alter table public.discharge_summaries enable row level security;
create policy dt_sel on public.discharge_tasks for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view'));
create policy ds_sel on public.discharge_summaries for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view') or public.has_permission(org_id, branch_id, 'medical_records', 'view'));
grant select on public.discharge_tasks, public.discharge_summaries to authenticated;
create trigger audit_dt after insert or update on public.discharge_tasks for each row execute function public.tg_audit_row();
create trigger audit_ds after insert or update on public.discharge_summaries for each row execute function public.tg_audit_row();

create or replace function public.order_discharge(_adm uuid, _type text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.admissions; cat text;
begin
  select * into a from public.admissions where id = _adm for update;
  if not public.has_permission(a.org_id, a.branch_id, 'ipd', 'approve') then raise exception 'Only a doctor can order discharge' using errcode = '42501'; end if;
  if a.status <> 'admitted' then raise exception 'Discharge is already ordered or the patient has left'; end if;
  if _type not in ('routine','lama','referral','death','absconded') then raise exception 'Unknown discharge type'; end if;
  select category into cat from public.patients where id = a.patient_id;
  update public.admissions set status = 'discharge_ordered', discharge_type = _type, discharge_ordered_at = now() where id = _adm;
  insert into public.discharge_tasks(org_id, branch_id, admission_id, kind, owner_module, owner_action, due_at, status, note)
  select a.org_id, a.branch_id, _adm, t.kind, t.m, t.act, now() + make_interval(mins => t.mins),
         case when t.kind = 'insurance' and coalesce(cat, 'cash') = 'cash' then 'not_needed' else 'open' end,
         case when t.kind = 'insurance' and coalesce(cat, 'cash') = 'cash' then 'Cash patient' end
  from (values ('doctor_summary','ipd','approve',60),('nursing','nursing','edit',45),('pharmacy_returns','pharmacy','edit',60),('lab','lab','edit',30),('billing','billing','edit',90),('insurance','insurance','edit',120)) t(kind, m, act, mins)
  on conflict (admission_id, kind) do update set status = excluded.status, due_at = excluded.due_at, done_by = null, done_at = null;
end; $$;
grant execute on function public.order_discharge(uuid, text) to authenticated;

create or replace function public.revoke_discharge(_adm uuid, _reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.admissions;
begin
  select * into a from public.admissions where id = _adm for update;
  if not public.has_permission(a.org_id, a.branch_id, 'ipd', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if a.status <> 'discharge_ordered' then raise exception 'Discharge is not pending'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Give a reason'; end if;
  if exists (select 1 from public.discharge_summaries where admission_id = _adm and status = 'signed') then raise exception 'The summary is already signed'; end if;
  update public.admissions set status = 'admitted', discharge_type = null, discharge_ordered_at = null where id = _adm;
  delete from public.discharge_tasks where admission_id = _adm;
  delete from public.discharge_summaries where admission_id = _adm;
  insert into public.audit_log(org_id, branch_id, actor_id, action, entity, entity_id, summary) values (a.org_id, a.branch_id, auth.uid(), 'update', 'admissions', _adm::text, 'Discharge order withdrawn: ' || _reason);
end; $$;
grant execute on function public.revoke_discharge(uuid, text) to authenticated;

create or replace function public.complete_discharge_task(_task uuid, _status text, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare t public.discharge_tasks; a public.admissions;
begin
  select * into t from public.discharge_tasks where id = _task for update;
  if not public.has_permission(t.org_id, t.branch_id, t.owner_module, t.owner_action) then raise exception 'This task belongs to another department' using errcode = '42501'; end if;
  if _status not in ('done','not_needed') then raise exception 'Unknown status'; end if;
  if _status = 'not_needed' and coalesce(trim(_note), '') = '' then raise exception 'Say why it is not needed'; end if;
  select * into a from public.admissions where id = t.admission_id;
  if a.status <> 'discharge_ordered' then raise exception 'Discharge is not pending'; end if;
  if t.kind = 'doctor_summary' and not exists (select 1 from public.discharge_summaries where admission_id = t.admission_id and status = 'signed') then raise exception 'Sign the discharge summary first'; end if;
  if t.kind = 'billing' and _status = 'done' then
    perform public.accrue_bed_charges(t.admission_id);
    if exists (select 1 from public.bills where visit_id = a.visit_id and status = 'open' and exists (select 1 from public.bill_items i where i.bill_id = bills.id and not i.is_void)) then
      raise exception 'Finalise the IPD bill first'; end if;
  end if;
  if t.kind = 'pharmacy_returns' and _status = 'done' and exists (select 1 from public.ipd_med_orders where admission_id = t.admission_id and status = 'active' and frequency <> 'STAT') and coalesce(trim(_note), '') = '' then
    raise exception 'Medicines are still active. Note what was returned or sent home.'; end if;
  update public.discharge_tasks set status = _status, done_by = auth.uid(), done_at = now(), note = nullif(trim(_note), '') where id = _task;
end; $$;
grant execute on function public.complete_discharge_task(uuid, text, text) to authenticated;

-- draft built only from the record; empty sections stay blank and flagged
create or replace function public.draft_discharge_summary(_adm uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.admissions; p public.patients; s jsonb := '[]'; txt text; dname text; dept text; v public.vitals; sid uuid;
  procedure_txt text; ot_txt text;
begin
  select * into a from public.admissions where id = _adm;
  if not public.has_permission(a.org_id, a.branch_id, 'ipd', 'approve') then raise exception 'Only a doctor can draft the summary' using errcode = '42501'; end if;
  if a.status <> 'discharge_ordered' then raise exception 'Order the discharge first'; end if;
  if exists (select 1 from public.discharge_summaries where admission_id = _adm and status = 'signed') then raise exception 'The summary is already signed'; end if;
  select * into p from public.patients where id = a.patient_id;
  select name into dname from public.doctors where id = a.doctor_id;
  select name into dept from public.departments where id = a.department_id;

  s := s || jsonb_build_object('key','admission','title','Admission details','source','Admission record',
    'text', format('Admission %s. Admitted %s%s%s.', a.admission_no, public.ist_dt(a.admitted_at), coalesce(' under ' || dname, ''), coalesce(', ' || dept, '')));
  s := s || jsonb_build_object('key','reason','title','Reason for admission','source','Admission record','text', a.reason);
  select string_agg(problem || coalesce(' (' || icd_code || ')', '') || case when status = 'resolved' then ' (resolved)' else '' end, E'\n' order by noted_at) into txt from public.problem_list where admission_id = _adm;
  s := s || jsonb_build_object('key','diagnoses','title','Diagnoses / problems','source','Problem list','text', coalesce(txt, ''));
  select string_agg(public.ist_d(signed_at) || ': ' || concat_ws(' ', nullif('Assessment: ' || assessment, 'Assessment: '), nullif('Plan: ' || plan, 'Plan: ')), E'\n' order by signed_at) into txt
    from public.progress_notes where admission_id = _adm and status = 'signed' and kind = 'soap';
  s := s || jsonb_build_object('key','course','title','Course in hospital','source','Signed progress notes','text', coalesce(txt, ''));
  select string_agg(public.ist_d(signed_at) || ': ' || procedure_name || coalesce('. Findings: ' || findings, '') || coalesce('. Complications: ' || complications, ''), E'\n' order by signed_at) into procedure_txt
    from public.progress_notes where admission_id = _adm and status = 'signed' and kind = 'procedure';
  select string_agg(public.ist_d(out_at) || ': ' || procedure_name || ' (operation theatre)', E'\n' order by out_at) into ot_txt
    from public.ot_cases where admission_id = _adm and status = 'closed';
  s := s || jsonb_build_object('key','procedures','title','Procedures','source','Signed procedure notes and closed OT cases','text', coalesce(concat_ws(E'\n', procedure_txt, ot_txt), ''));
  select string_agg(line, E'\n' order by at) into txt from (
    select r.signed_at at, public.ist_d(r.signed_at) || ' ' || t.name || ': ' || (select string_agg((x->>'name') || ' ' || coalesce(x->>'value','') || coalesce(' ' || (x->>'unit'), '') || coalesce(' (' || nullif(x->>'flag','') || ')', ''), ', ') from jsonb_array_elements(r.vals) x) line
      from public.lab_results r join public.lab_requests q on q.id = r.request_id join public.lab_tests t on t.id = q.test_id
      where q.visit_id = a.visit_id and r.status = 'signed'
    union all
    select rr.signed_at, public.ist_d(rr.signed_at) || ' ' || e.name || ': ' || rr.impression
      from public.radiology_reports rr join public.radiology_requests q on q.id = rr.request_id join public.radiology_exams e on e.id = q.exam_id
      where q.visit_id = a.visit_id and rr.status = 'signed') z;
  s := s || jsonb_build_object('key','investigations','title','Investigations','source','Signed lab results and radiology reports','text', coalesce(txt, ''));
  select string_agg(generic_name || ' ' || dose || ' ' || dose_unit || ', ' || route || ', ' || frequency || coalesce(', ' || instructions, ''), E'\n' order by ordered_at) into txt
    from public.ipd_med_orders where admission_id = _adm and status = 'active' and frequency not in ('STAT');
  s := s || jsonb_build_object('key','medicines','title','Medicines on discharge','source','Active medication orders (doctor to confirm)','text', coalesce(txt, ''));
  select string_agg(substance || coalesce(' (' || reaction || ')', '') || ', ' || severity, E'\n') into txt from public.patient_allergies where patient_id = a.patient_id and is_active;
  s := s || jsonb_build_object('key','allergies','title','Allergies','source','Patient allergy record','text', coalesce(txt, ''));
  select * into v from public.vitals where visit_id = a.visit_id order by recorded_at desc limit 1;
  s := s || jsonb_build_object('key','condition','title','Condition at discharge','source','Latest vitals',
    'text', case when v.id is null then '' else format('Vitals %s: BP %s/%s, pulse %s, RR %s, SpO2 %s%%, temp %s °C.', public.ist_dt(v.recorded_at), coalesce(v.bp_sys::text,'—'), coalesce(v.bp_dia::text,'—'), coalesce(v.pulse::text,'—'), coalesce(v.resp_rate::text,'—'), coalesce(v.spo2::text,'—'), coalesce(v.temp_c::text,'—')) end);
  if a.discharge_type = 'lama' then
    select string_agg(format('Left against medical advice. Refusal recorded %s, given by %s (%s)%s.', public.ist_dt(at), given_by, relation, coalesce(', witness ' || witness, '')), E'\n') into txt
      from public.admission_consents where admission_id = _adm and kind ilike '%LAMA%';
    s := s || jsonb_build_object('key','lama','title','Left against medical advice','source','LAMA consent record','text', coalesce(txt, ''));
  elsif a.discharge_type = 'referral' then
    s := s || jsonb_build_object('key','referral','title','Referred to','source','Doctor to enter','text','');
  elsif a.discharge_type = 'death' then
    s := s || jsonb_build_object('key','death','title','Death: date, time and cause','source','Doctor to enter','text','');
  end if;
  if a.discharge_type in ('routine','referral','lama') then
    s := s || jsonb_build_object('key','advice','title','Advice and follow-up','source','Doctor to enter','text','');
  end if;
  -- flag blanks, remember the draft text so later edits are visible
  select jsonb_agg(x || jsonb_build_object('missing', coalesce(trim(x->>'text'), '') = '', 'draft', x->>'text', 'na', false, 'edited', false)) into s from jsonb_array_elements(s) x;

  delete from public.discharge_summaries where admission_id = _adm and status = 'draft';
  insert into public.discharge_summaries(org_id, branch_id, admission_id, discharge_type, sections) values (a.org_id, a.branch_id, _adm, a.discharge_type, s) returning id into sid;
  return sid;
end; $$;
grant execute on function public.draft_discharge_summary(uuid) to authenticated;

create or replace function public.save_discharge_summary(_id uuid, _sections jsonb, _fu_date date, _fu_doctor uuid, _fu_appt uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d public.discharge_summaries; merged jsonb;
begin
  select * into d from public.discharge_summaries where id = _id for update;
  if not public.has_permission(d.org_id, d.branch_id, 'ipd', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if d.status = 'signed' then raise exception 'Signed summaries cannot change'; end if;
  -- only text and "not applicable" come from the client; title, source and draft stay as drafted
  select jsonb_agg(o || jsonb_build_object('text', coalesce(n->>'text', o->>'text'), 'na', coalesce((n->>'na')::boolean, false),
           'edited', coalesce(n->>'text', o->>'text') is distinct from (o->>'draft'),
           'missing', coalesce(trim(coalesce(n->>'text', o->>'text')), '') = '') order by ord)
    into merged
    from jsonb_array_elements(d.sections) with ordinality o(o, ord)
    left join lateral (select y from jsonb_array_elements(_sections) y where y->>'key' = o->>'key' limit 1) nn(n) on true;
  update public.discharge_summaries set sections = merged, follow_up_date = _fu_date, follow_up_doctor_id = _fu_doctor, follow_up_appt_id = coalesce(_fu_appt, follow_up_appt_id) where id = _id;
end; $$;
grant execute on function public.save_discharge_summary(uuid, jsonb, date, uuid, uuid) to authenticated;

create or replace function public.sign_discharge_summary(_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d public.discharge_summaries; blanks text;
begin
  select * into d from public.discharge_summaries where id = _id for update;
  if not public.has_permission(d.org_id, d.branch_id, 'ipd', 'approve') then raise exception 'Only a doctor can sign' using errcode = '42501'; end if;
  if d.status = 'signed' then raise exception 'Already signed'; end if;
  select string_agg(x->>'title', ', ') into blanks from jsonb_array_elements(d.sections) x where (x->>'missing')::boolean and not (x->>'na')::boolean;
  if blanks is not null then raise exception 'Fill in or mark as not applicable: %', blanks; end if;
  if d.discharge_type in ('death','referral') and exists (select 1 from jsonb_array_elements(d.sections) x where x->>'key' in ('death','referral') and (x->>'na')::boolean) then
    raise exception 'This section is required for this discharge type'; end if;
  update public.discharge_summaries set status = 'signed', signed_by = auth.uid(), signed_at = now() where id = _id;
  update public.discharge_tasks set status = 'done', done_by = auth.uid(), done_at = now() where admission_id = d.admission_id and kind = 'doctor_summary' and status = 'open';
end; $$;
grant execute on function public.sign_discharge_summary(uuid) to authenticated;

create or replace function public.complete_discharge(_adm uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.admissions; pending text;
begin
  select * into a from public.admissions where id = _adm for update;
  if not (public.has_permission(a.org_id, a.branch_id, 'ipd', 'approve') or public.has_permission(a.org_id, a.branch_id, 'nursing', 'edit')) then raise exception 'not allowed' using errcode = '42501'; end if;
  if a.status <> 'discharge_ordered' then raise exception 'Discharge is not pending'; end if;
  if not exists (select 1 from public.discharge_summaries where admission_id = _adm and status = 'signed') then raise exception 'The discharge summary is not signed'; end if;
  select string_agg(replace(kind, '_', ' '), ', ') into pending from public.discharge_tasks where admission_id = _adm and status = 'open';
  if pending is not null then raise exception 'Still open: %', pending; end if;
  if a.discharge_type = 'lama' and not exists (select 1 from public.admission_consents where admission_id = _adm and kind ilike '%LAMA%') then raise exception 'Record the LAMA refusal form first'; end if;
  perform public.release_admission_bed(_adm);
  update public.admissions set status = 'discharged', discharged_at = now() where id = _adm;
  update public.visits set status = 'closed' where id = a.visit_id;
  update public.ipd_med_orders set status = 'stopped', stop_at = now(), stop_reason = 'Discharged' where admission_id = _adm and status = 'active';
end; $$;
grant execute on function public.complete_discharge(uuid) to authenticated;

-- =====================================================================
-- P16 EMERGENCY AND MEDICO-LEGAL
-- =====================================================================
create table public.er_cases (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  case_no text not null,
  patient_id uuid not null references public.patients(id),
  visit_id uuid not null references public.visits(id),
  arrival_at timestamptz not null default now(),
  arrival_mode text not null default 'walk_in' check (arrival_mode in ('walk_in','ambulance','police','referred','other')),
  complaint text not null,
  triage_level int check (triage_level between 1 and 5),
  triage_at timestamptz, triage_by uuid, triage_notes text,
  bay text,
  status text not null default 'waiting' check (status in ('waiting','in_treatment','observation','admitted','discharged','referred','lama','died','left_unseen')),
  is_mlc boolean not null default false,
  seen_at timestamptz, seen_by uuid,
  disposition_at timestamptz, disposition_note text,
  admission_id uuid references public.admissions(id),
  created_by uuid default auth.uid(),
  unique (org_id, case_no)
);
create table public.er_treatments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  case_id uuid not null references public.er_cases(id),
  kind text not null check (kind in ('medicine','procedure','fluid','oxygen','note')),
  detail text not null check (length(trim(detail)) > 0),
  at timestamptz not null default now(), recorded_by uuid default auth.uid()
);
create table public.ambulance_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  case_id uuid references public.er_cases(id),
  vehicle_no text not null, service text, crew text,
  call_at timestamptz, pickup_location text, arrived_at timestamptz not null default now(), notes text,
  recorded_by uuid default auth.uid()
);
select public.apply_rls('er_cases', 'emergency');
select public.apply_rls('er_treatments', 'emergency');
select public.apply_rls('ambulance_log', 'emergency');
create trigger ert_append before update or delete on public.er_treatments for each row execute function public.tg_append_only();
create or replace function public.tg_er_guard() returns trigger language plpgsql as $$
begin
  if current_setting('cureos.er', true) is distinct from 'on' and (new.status is distinct from old.status or new.triage_level is distinct from old.triage_level or new.patient_id is distinct from old.patient_id or new.admission_id is distinct from old.admission_id or new.is_mlc is distinct from old.is_mlc) then
    raise exception 'Use the emergency actions to change triage or status' using errcode = '42501'; end if;
  return new;
end; $$;
create trigger er_guard before update on public.er_cases for each row execute function public.tg_er_guard();

create table public.mlc_cases (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  case_id uuid not null unique references public.er_cases(id),
  mlc_no text not null,
  brought_by text, police_station text, informed_at timestamptz, informed_officer text,
  history text not null, injuries text,
  created_by uuid not null default auth.uid(), created_at timestamptz not null default now(),
  unique (org_id, mlc_no)
);
create table public.mlc_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  mlc_id uuid not null references public.mlc_cases(id),
  kind text not null check (kind in ('note','correction','police_intimation','document','examination')),
  text text not null check (length(trim(text)) > 0),
  created_by uuid not null default auth.uid(), created_at timestamptz not null default now()
);
alter table public.mlc_cases enable row level security;
alter table public.mlc_entries enable row level security;
create policy mlc_sel on public.mlc_cases for select to authenticated using (public.has_permission(org_id, branch_id, 'mlc', 'view'));
create policy mlce_sel on public.mlc_entries for select to authenticated using (public.has_permission(org_id, branch_id, 'mlc', 'view'));
create policy mlce_ins on public.mlc_entries for insert to authenticated with check (public.has_permission(org_id, branch_id, 'mlc', 'create') and created_by = auth.uid()
  and exists (select 1 from public.mlc_cases m where m.id = mlc_id and m.org_id = mlc_entries.org_id and m.branch_id = mlc_entries.branch_id));
grant select on public.mlc_cases to authenticated; grant select, insert on public.mlc_entries to authenticated;
create trigger mlc_append before update or delete on public.mlc_cases for each row execute function public.tg_append_only();
create trigger mlce_append before update or delete on public.mlc_entries for each row execute function public.tg_append_only();
create trigger audit_mlc after insert on public.mlc_cases for each row execute function public.tg_audit_row();
create trigger audit_mlce after insert on public.mlc_entries for each row execute function public.tg_audit_row();

-- arrival: works for an unknown patient; nothing waits on payment or full registration
create or replace function public.er_arrive(_branch uuid, _patient uuid, _name text, _sex text, _age int, _mode text, _complaint text, _ambulance jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare org uuid; pid uuid := _patient; v uuid; cid uuid; no text;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'emergency', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(trim(_complaint), '') = '' then raise exception 'Enter the presenting complaint'; end if;
  no := public.next_number(org, _branch, 'er');
  if pid is null then
    insert into public.patients(org_id, branch_id, full_name, sex, dob, dob_estimated, is_unknown)
    values (org, _branch, coalesce(nullif(trim(_name), ''), 'Unknown ' || coalesce(nullif(_sex, 'unknown'), 'patient') || ' ' || no),
            coalesce(nullif(_sex, ''), 'unknown'), case when _age is not null then (public.ist_today() - make_interval(years => _age))::date end, _age is not null,
            nullif(trim(_name), '') is null)
    returning id into pid;
  elsif not exists (select 1 from public.patients where id = pid and org_id = org) then raise exception 'Unknown patient';
  end if;
  insert into public.visits(org_id, branch_id, patient_id, visit_no, visit_type) values (org, _branch, pid, public.next_number(org, _branch, 'visit'), 'emergency') returning id into v;
  insert into public.er_cases(org_id, branch_id, case_no, patient_id, visit_id, arrival_mode, complaint) values (org, _branch, no, pid, v, coalesce(_mode, 'walk_in'), trim(_complaint)) returning id into cid;
  if _ambulance is not null and coalesce(trim(_ambulance->>'vehicle_no'), '') <> '' then
    insert into public.ambulance_log(org_id, branch_id, case_id, vehicle_no, service, crew, pickup_location, notes)
    values (org, _branch, cid, _ambulance->>'vehicle_no', _ambulance->>'service', _ambulance->>'crew', _ambulance->>'pickup', _ambulance->>'notes');
  end if;
  return cid;
end; $$;
grant execute on function public.er_arrive(uuid, uuid, text, text, int, text, text, jsonb) to authenticated;

create or replace function public.er_action(_case uuid, _action text, _data jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare c public.er_cases; lvl int; st text;
begin
  select * into c from public.er_cases where id = _case for update;
  if not public.has_permission(c.org_id, c.branch_id, 'emergency', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  perform set_config('cureos.er', 'on', true);
  if _action = 'triage' then
    lvl := (_data->>'level')::int; if lvl is null or lvl not between 1 and 5 then raise exception 'Choose a triage level'; end if;
    update public.er_cases set triage_level = lvl, triage_at = now(), triage_by = auth.uid(), triage_notes = nullif(trim(_data->>'notes'), ''), bay = coalesce(nullif(trim(_data->>'bay'), ''), bay) where id = _case;
  elsif _action = 'seen' then
    if c.status <> 'waiting' then raise exception 'Already being treated'; end if;
    update public.er_cases set status = 'in_treatment', seen_at = now(), seen_by = auth.uid() where id = _case;
  elsif _action = 'observe' then
    update public.er_cases set status = 'observation', bay = coalesce(nullif(trim(_data->>'bay'), ''), bay) where id = _case;
  elsif _action = 'dispose' then
    st := _data->>'status';
    if st not in ('discharged','referred','lama','died','left_unseen') then raise exception 'Unknown outcome'; end if;
    if c.status in ('admitted','discharged','referred','lama','died','left_unseen') then raise exception 'Case already closed'; end if;
    if st <> 'left_unseen' and not public.has_permission(c.org_id, c.branch_id, 'emergency', 'approve') then raise exception 'A doctor must record the outcome' using errcode = '42501'; end if;
    if coalesce(trim(_data->>'note'), '') = '' then raise exception 'Add a note for the outcome'; end if;
    update public.er_cases set status = st, disposition_at = now(), disposition_note = _data->>'note' where id = _case;
    update public.visits set status = 'closed' where id = c.visit_id;
  elsif _action = 'mark_mlc' then
    update public.er_cases set is_mlc = true where id = _case;
  else raise exception 'Unknown action'; end if;
  perform set_config('cureos.er', 'off', true);
end; $$;
grant execute on function public.er_action(uuid, text, jsonb) to authenticated;

create or replace function public.er_admit(_case uuid, _bed uuid, _doctor uuid, _dept uuid, _reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c public.er_cases; aid uuid;
begin
  select * into c from public.er_cases where id = _case for update;
  if c.status in ('admitted','discharged','referred','lama','died','left_unseen') then raise exception 'Case already closed'; end if;
  aid := public.admit_patient(c.branch_id, c.patient_id, _bed, _doctor, _dept, coalesce(nullif(trim(_reason), ''), c.complaint), '{}', null);
  perform set_config('cureos.er', 'on', true);
  update public.er_cases set status = 'admitted', admission_id = aid, disposition_at = now(), disposition_note = 'Admitted' where id = _case;
  perform set_config('cureos.er', 'off', true);
  update public.visits set status = 'closed' where id = c.visit_id;
  return aid;
end; $$;
grant execute on function public.er_admit(uuid, uuid, uuid, uuid, text) to authenticated;

create or replace function public.mlc_register(_case uuid, _data jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare c public.er_cases; mid uuid;
begin
  select * into c from public.er_cases where id = _case for update;
  if not public.has_permission(c.org_id, c.branch_id, 'mlc', 'create') then raise exception 'Only authorised doctors can open a medico-legal case' using errcode = '42501'; end if;
  if exists (select 1 from public.mlc_cases where case_id = _case) then raise exception 'Already registered as MLC'; end if;
  if coalesce(trim(_data->>'history'), '') = '' then raise exception 'Record the history as given'; end if;
  insert into public.mlc_cases(org_id, branch_id, case_id, mlc_no, brought_by, police_station, informed_at, informed_officer, history, injuries)
  values (c.org_id, c.branch_id, _case, public.next_number(c.org_id, c.branch_id, 'mlc'), nullif(trim(_data->>'brought_by'), ''), nullif(trim(_data->>'police_station'), ''),
          nullif(_data->>'informed_at', '')::timestamptz, nullif(trim(_data->>'informed_officer'), ''), trim(_data->>'history'), nullif(trim(_data->>'injuries'), ''))
  returning id into mid;
  perform set_config('cureos.er', 'on', true);
  update public.er_cases set is_mlc = true where id = _case;
  perform set_config('cureos.er', 'off', true);
  return mid;
end; $$;
grant execute on function public.mlc_register(uuid, jsonb) to authenticated;

-- =====================================================================
-- P17 OPERATION THEATRE
-- =====================================================================
create table public.ot_rooms (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid references public.branches(id),
  name text not null, is_active boolean not null default true,
  unique (branch_id, name)
);
select public.apply_master_rls('ot_rooms');
insert into public.ot_rooms(org_id, branch_id, name) select org_id, id, n from public.branches cross join (values ('OT-1'),('OT-2')) x(n) on conflict do nothing;

create table public.ot_cases (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  case_no text not null,
  patient_id uuid not null references public.patients(id),
  admission_id uuid references public.admissions(id),
  visit_id uuid not null references public.visits(id),
  room_id uuid not null references public.ot_rooms(id),
  surgeon_id uuid not null references public.doctors(id),
  anaesthetist_id uuid references public.doctors(id),
  procedure_name text not null, side text check (side in ('left','right','bilateral','na')),
  anaesthesia text, priority text not null default 'elective' check (priority in ('elective','emergency')),
  start_at timestamptz not null, end_at timestamptz not null, check (end_at > start_at),
  status text not null default 'booked' check (status in ('booked','in_progress','recovery','closed','cancelled')),
  pac jsonb, pac_by uuid, pac_at timestamptz,
  consent_by text, consent_relation text, consent_witness text, consent_at timestamptz,
  in_room_at timestamptz, incision_at timestamptz, closure_at timestamptz, out_at timestamptz,
  intraop_notes text, recovery_notes text, aldrete int check (aldrete between 0 and 10),
  cancel_reason text,
  booked_by uuid default auth.uid(), booked_at timestamptz not null default now(),
  unique (org_id, case_no)
);
create index ot_cases_time on public.ot_cases(branch_id, start_at);
create table public.ot_checklists (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  case_id uuid not null references public.ot_cases(id),
  phase text not null check (phase in ('sign_in','time_out','sign_out')),
  items jsonb not null, completed_by uuid not null default auth.uid(), completed_at timestamptz not null default now(),
  unique (case_id, phase)
);
create table public.ot_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id), branch_id uuid not null references public.branches(id),
  case_id uuid not null references public.ot_cases(id),
  kind text not null check (kind in ('implant','consumable')),
  drug_id uuid references public.drugs(id), batch_id uuid references public.drug_batches(id),
  description text not null, serial_no text, lot_no text, manufacturer text,
  qty int not null check (qty > 0), unit_price_paise bigint not null check (unit_price_paise >= 0),
  bill_item_id uuid, recorded_by uuid default auth.uid(), at timestamptz not null default now()
);
alter table public.ot_cases enable row level security; alter table public.ot_checklists enable row level security; alter table public.ot_items enable row level security;
create policy ot_sel on public.ot_cases for select to authenticated using (public.has_permission(org_id, branch_id, 'ot', 'view'));
create policy ot_sel_ipd on public.ot_cases for select to authenticated using (public.has_permission(org_id, branch_id, 'ipd', 'view'));
create policy otc_sel on public.ot_checklists for select to authenticated using (public.has_permission(org_id, branch_id, 'ot', 'view'));
create policy oti_sel on public.ot_items for select to authenticated using (public.has_permission(org_id, branch_id, 'ot', 'view') or public.has_permission(org_id, branch_id, 'billing', 'view'));
grant select on public.ot_cases, public.ot_checklists, public.ot_items to authenticated;
create trigger audit_ot after insert or update on public.ot_cases for each row execute function public.tg_audit_row();
create trigger audit_otc after insert on public.ot_checklists for each row execute function public.tg_audit_row();
create trigger audit_oti after insert on public.ot_items for each row execute function public.tg_audit_row();
create trigger otc_append before update or delete on public.ot_checklists for each row execute function public.tg_append_only();
create trigger oti_append before update or delete on public.ot_items for each row execute function public.tg_append_only();

-- WHO Surgical Safety Checklist items (2009)
create or replace function public.who_checklist(_phase text) returns text[] language sql immutable as $$
  select case _phase
    when 'sign_in' then array['Patient has confirmed identity, site, procedure and consent','Site marked (or not applicable)','Anaesthesia machine and medication check complete','Pulse oximeter on patient and functioning','Known allergy checked','Difficult airway or aspiration risk assessed, equipment available','Risk of >500 ml blood loss (7 ml/kg in children) assessed, IV access and fluids planned']
    when 'time_out' then array['All team members introduced by name and role','Surgeon, anaesthetist and nurse confirm patient, site and procedure','Antibiotic prophylaxis given within the last 60 minutes (or not applicable)','Surgeon reviewed critical or unexpected steps, duration and blood loss','Anaesthesia team reviewed patient-specific concerns','Nursing team confirmed sterility and equipment issues','Essential imaging displayed (or not applicable)']
    when 'sign_out' then array['Name of the procedure recorded','Instrument, sponge and needle counts correct (or not applicable)','Specimen labelled, including patient name','Equipment problems to be addressed noted','Surgeon, anaesthetist and nurse reviewed key concerns for recovery'] end;
$$;
grant execute on function public.who_checklist(text) to authenticated;

create or replace function public.ot_conflicts(_branch uuid, _room uuid, _surgeon uuid, _anaes uuid, _start timestamptz, _end timestamptz, _exclude uuid) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(distinct msg, '; ') from (
    select case when c.room_id = _room then 'Room busy with ' || c.case_no
                when c.surgeon_id = _surgeon or c.anaesthetist_id = _surgeon then 'Surgeon busy with ' || c.case_no
                else 'Anaesthetist busy with ' || c.case_no end || ' (' || to_char(c.start_at at time zone 'Asia/Kolkata', 'HH24:MI') || '–' || to_char(c.end_at at time zone 'Asia/Kolkata', 'HH24:MI') || ')' msg
    from public.ot_cases c
    where c.branch_id = _branch and c.status not in ('cancelled','closed') and c.id is distinct from _exclude
      and tstzrange(c.start_at, c.end_at) && tstzrange(_start, _end)
      and (c.room_id = _room or c.surgeon_id in (_surgeon, _anaes) or c.anaesthetist_id in (_surgeon, _anaes))) z;
$$;
grant execute on function public.ot_conflicts(uuid, uuid, uuid, uuid, timestamptz, timestamptz, uuid) to authenticated;

create or replace function public.ot_book(_branch uuid, _patient uuid, _adm uuid, _room uuid, _surgeon uuid, _anaes uuid, _procedure text, _side text, _anaesthesia text, _priority text, _start timestamptz, _end timestamptz) returns uuid
language plpgsql security definer set search_path = public as $$
declare org uuid; v uuid; conf text; cid uuid;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'ot', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(trim(_procedure), '') = '' then raise exception 'Name the procedure'; end if;
  if _end <= _start then raise exception 'End time must be after start'; end if;
  if _surgeon = _anaes then raise exception 'Surgeon and anaesthetist must be different people'; end if;
  perform pg_advisory_xact_lock(hashtext('ot' || _branch::text));
  conf := public.ot_conflicts(_branch, _room, _surgeon, _anaes, _start, _end, null);
  if conf is not null then raise exception 'Clash: %', conf; end if;
  if _adm is not null then
    select visit_id into v from public.admissions where id = _adm and patient_id = _patient and status in ('admitted','discharge_ordered');
    if v is null then raise exception 'That admission is not active for this patient'; end if;
  else
    insert into public.visits(org_id, branch_id, patient_id, doctor_id, visit_no, visit_type) values (org, _branch, _patient, _surgeon, public.next_number(org, _branch, 'visit'), 'opd') returning id into v;
  end if;
  insert into public.ot_cases(org_id, branch_id, case_no, patient_id, admission_id, visit_id, room_id, surgeon_id, anaesthetist_id, procedure_name, side, anaesthesia, priority, start_at, end_at)
  values (org, _branch, public.next_number(org, _branch, 'ot'), _patient, _adm, v, _room, _surgeon, _anaes, trim(_procedure), _side, _anaesthesia, coalesce(_priority, 'elective'), _start, _end)
  returning id into cid;
  return cid;
end; $$;
grant execute on function public.ot_book(uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, text, timestamptz, timestamptz) to authenticated;

create or replace function public.ot_step(_case uuid, _step text, _data jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare c public.ot_cases; conf text; missing text;
begin
  select * into c from public.ot_cases where id = _case for update;
  if not public.has_permission(c.org_id, c.branch_id, 'ot', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if c.status in ('closed','cancelled') then raise exception 'Case is %', c.status; end if;
  if _step = 'reschedule' then
    if c.status <> 'booked' then raise exception 'Only booked cases can move'; end if;
    perform pg_advisory_xact_lock(hashtext('ot' || c.branch_id::text));
    conf := public.ot_conflicts(c.branch_id, coalesce((_data->>'room_id')::uuid, c.room_id), c.surgeon_id, c.anaesthetist_id, (_data->>'start_at')::timestamptz, (_data->>'end_at')::timestamptz, _case);
    if conf is not null then raise exception 'Clash: %', conf; end if;
    update public.ot_cases set start_at = (_data->>'start_at')::timestamptz, end_at = (_data->>'end_at')::timestamptz, room_id = coalesce((_data->>'room_id')::uuid, room_id) where id = _case;
  elsif _step = 'pac' then
    if not public.has_permission(c.org_id, c.branch_id, 'ot', 'approve') then raise exception 'Only an anaesthetist can record the pre-anaesthetic check' using errcode = '42501'; end if;
    if coalesce(_data->>'asa', '') = '' or coalesce(_data->>'fit', '') = '' then raise exception 'Record ASA grade and fitness'; end if;
    update public.ot_cases set pac = _data, pac_by = auth.uid(), pac_at = now() where id = _case;
  elsif _step = 'consent' then
    if coalesce(trim(_data->>'given_by'), '') = '' then raise exception 'Who gave consent?'; end if;
    update public.ot_cases set consent_by = trim(_data->>'given_by'), consent_relation = coalesce(_data->>'relation', 'self'), consent_witness = nullif(trim(_data->>'witness'), ''), consent_at = now() where id = _case;
  elsif _step = 'in_room' then
    if c.status <> 'booked' then raise exception 'Already started'; end if;
    if c.pac is null or (c.pac->>'fit') not in ('fit','fit_with_risk') then raise exception 'Pre-anaesthetic check must say fit'; end if;
    if c.consent_at is null then raise exception 'Record consent first'; end if;
    if not exists (select 1 from public.ot_checklists where case_id = _case and phase = 'sign_in') then raise exception 'Complete WHO Sign In first'; end if;
    update public.ot_cases set status = 'in_progress', in_room_at = now() where id = _case;
  elsif _step = 'incision' then
    if c.status <> 'in_progress' then raise exception 'Patient is not in theatre'; end if;
    if not exists (select 1 from public.ot_checklists where case_id = _case and phase = 'time_out') then raise exception 'Complete WHO Time Out before incision'; end if;
    update public.ot_cases set incision_at = coalesce(incision_at, now()) where id = _case;
  elsif _step = 'closure' then
    if c.incision_at is null then raise exception 'Record incision first'; end if;
    update public.ot_cases set closure_at = now() where id = _case;
  elsif _step = 'notes' then
    if c.status not in ('in_progress','recovery') then raise exception 'Notes are for cases in theatre or recovery'; end if;
    update public.ot_cases set intraop_notes = coalesce(_data->>'intraop', intraop_notes), recovery_notes = coalesce(_data->>'recovery', recovery_notes), aldrete = coalesce((_data->>'aldrete')::int, aldrete) where id = _case;
  elsif _step = 'to_recovery' then
    if c.status <> 'in_progress' then raise exception 'Patient is not in theatre'; end if;
    if not exists (select 1 from public.ot_checklists where case_id = _case and phase = 'sign_out') then raise exception 'Complete WHO Sign Out before the patient leaves theatre'; end if;
    if coalesce(trim(c.intraop_notes), '') = '' then raise exception 'Write the operation notes first'; end if;
    update public.ot_cases set status = 'recovery', out_at = now(), closure_at = coalesce(closure_at, now()) where id = _case;
  elsif _step = 'close' then
    select string_agg(ph, ', ') into missing from unnest(array['sign_in','time_out','sign_out']) ph where not exists (select 1 from public.ot_checklists where case_id = _case and phase = ph);
    if missing is not null then raise exception 'Checklist incomplete: %', missing; end if;
    if c.status <> 'recovery' then raise exception 'Case must pass through recovery'; end if;
    if coalesce(trim(c.recovery_notes), '') = '' or c.aldrete is null then raise exception 'Record recovery notes and Aldrete score'; end if;
    if c.aldrete < 9 then raise exception 'Aldrete score must be 9 or more to leave recovery'; end if;
    update public.ot_cases set status = 'closed' where id = _case;
  elsif _step = 'cancel' then
    if c.status <> 'booked' then raise exception 'Only booked cases can be cancelled'; end if;
    if coalesce(trim(_data->>'reason'), '') = '' then raise exception 'Give a reason'; end if;
    update public.ot_cases set status = 'cancelled', cancel_reason = _data->>'reason' where id = _case;
  else raise exception 'Unknown step'; end if;
end; $$;
grant execute on function public.ot_step(uuid, text, jsonb) to authenticated;

create or replace function public.ot_checklist_complete(_case uuid, _phase text, _items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare c public.ot_cases; want text[]; it text; prev text;
begin
  select * into c from public.ot_cases where id = _case for update;
  if not public.has_permission(c.org_id, c.branch_id, 'ot', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if c.status in ('closed','cancelled') then raise exception 'Case is %', c.status; end if;
  prev := case _phase when 'time_out' then 'sign_in' when 'sign_out' then 'time_out' end;
  if prev is not null and not exists (select 1 from public.ot_checklists where case_id = _case and phase = prev) then raise exception 'Complete % first', replace(prev, '_', ' '); end if;
  want := public.who_checklist(_phase); if want is null then raise exception 'Unknown phase'; end if;
  foreach it in array want loop
    if coalesce((_items->>it)::boolean, false) is not true then raise exception 'Not confirmed: %', it; end if;
  end loop;
  insert into public.ot_checklists(org_id, branch_id, case_id, phase, items) values (c.org_id, c.branch_id, _case, _phase, _items);
exception when unique_violation then raise exception 'This checklist is already complete';
end; $$;
grant execute on function public.ot_checklist_complete(uuid, text, jsonb) to authenticated;

-- implants and consumables: charged to the patient's bill and, for stock items, taken out of stock
create or replace function public.ot_add_item(_case uuid, _kind text, _batch uuid, _desc text, _serial text, _lot text, _maker text, _qty int, _price bigint, _gst_bp int default 1200) returns uuid
language plpgsql security definer set search_path = public as $$
declare c public.ot_cases; b public.drug_batches; d public.drugs; bill uuid; bi uuid; iid uuid; price bigint; descr text; g int;
begin
  select * into c from public.ot_cases where id = _case;
  if not public.has_permission(c.org_id, c.branch_id, 'ot', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if c.status not in ('in_progress','recovery') then raise exception 'Record items while the case is in theatre or recovery'; end if;
  if coalesce(_qty, 0) <= 0 then raise exception 'Quantity must be positive'; end if;
  if _kind = 'implant' and coalesce(trim(_serial), '') = '' and coalesce(trim(_lot), '') = '' then raise exception 'Implants need a serial or lot number'; end if;
  if _batch is not null then
    select * into b from public.drug_batches where id = _batch and branch_id = c.branch_id;
    if b.id is null then raise exception 'Unknown stock batch'; end if;
    if b.expiry_date < public.ist_today() then raise exception 'Batch % has expired', b.batch_no; end if;
    if public.batch_qty(_batch) < _qty then raise exception 'Only % in stock for batch %', public.batch_qty(_batch), b.batch_no; end if;
    select * into d from public.drugs where id = b.drug_id;
    price := b.mrp_paise; descr := d.generic_name || ' ' || d.strength || ' (batch ' || b.batch_no || ')'; g := d.gst_rate_bp;
  else
    if _kind = 'consumable' then raise exception 'Pick the stock batch for consumables'; end if;
    if coalesce(trim(_desc), '') = '' or _price is null then raise exception 'Describe the implant and its price'; end if;
    price := _price; descr := trim(_desc); g := coalesce(_gst_bp, 1200);
  end if;
  bill := public.open_bill_for(c.org_id, c.branch_id, c.patient_id, c.visit_id, case when c.admission_id is not null then 'ipd' else 'opd' end);
  insert into public.ot_items(org_id, branch_id, case_id, kind, drug_id, batch_id, description, serial_no, lot_no, manufacturer, qty, unit_price_paise)
  values (c.org_id, c.branch_id, _case, _kind, d.id, _batch, descr, nullif(trim(_serial), ''), nullif(trim(_lot), ''), nullif(trim(_maker), ''), _qty, price) returning id into iid;
  insert into public.bill_items(org_id, branch_id, bill_id, source, source_ref, description, qty, unit_price_paise, gst_rate_bp)
  values (c.org_id, c.branch_id, bill, case when _batch is not null then 'pharmacy' else 'other' end, iid, 'OT ' || c.case_no || ': ' || descr || coalesce(' SN ' || nullif(trim(_serial), ''), ''), _qty, price, g) returning id into bi;
  if _batch is not null then
    insert into public.stock_ledger(org_id, branch_id, drug_id, batch_id, qty_change, reason, ref_type, ref_id, note)
    values (c.org_id, c.branch_id, d.id, _batch, -_qty, 'dispense', 'ot_case', _case, 'Used in ' || c.case_no);
  end if;
  return iid;
end; $$;
grant execute on function public.ot_add_item(uuid, text, uuid, text, text, text, text, int, bigint, int) to authenticated;

create or replace function public.ot_utilisation(_branch uuid, _from date, _to date, _hours_per_day numeric default 10)
returns table(room text, cases int, cancelled int, booked_min int, used_min int, available_min int, utilisation_pct numeric, avg_turnover_min int)
language sql stable security definer set search_path = public as $$
  select r.name,
    count(c.id) filter (where c.status = 'closed' or c.status = 'recovery')::int,
    count(c.id) filter (where c.status = 'cancelled')::int,
    coalesce(sum(extract(epoch from c.end_at - c.start_at) / 60) filter (where c.status <> 'cancelled'), 0)::int,
    coalesce(sum(extract(epoch from c.out_at - c.in_room_at) / 60) filter (where c.out_at is not null), 0)::int,
    ((_to - _from + 1) * _hours_per_day * 60)::int,
    round(100 * coalesce(sum(extract(epoch from c.out_at - c.in_room_at) / 60) filter (where c.out_at is not null), 0) / nullif((_to - _from + 1) * _hours_per_day * 60, 0), 1),
    (select avg(extract(epoch from n.in_room_at - p.out_at) / 60)::int from public.ot_cases p join lateral (
        select x.in_room_at from public.ot_cases x where x.room_id = p.room_id and x.in_room_at > p.out_at and (x.in_room_at at time zone 'Asia/Kolkata')::date = (p.out_at at time zone 'Asia/Kolkata')::date order by x.in_room_at limit 1) n on true
      where p.room_id = r.id and (p.out_at at time zone 'Asia/Kolkata')::date between _from and _to)
  from public.ot_rooms r
  left join public.ot_cases c on c.room_id = r.id and (c.start_at at time zone 'Asia/Kolkata')::date between _from and _to
  where r.branch_id = _branch and r.is_active
    and (public.has_permission(r.org_id, _branch, 'ot', 'view') or public.has_permission(r.org_id, _branch, 'mis', 'view'))
  group by r.id, r.name order by r.name;
$$;
grant execute on function public.ot_utilisation(uuid, date, date, numeric) to authenticated;
