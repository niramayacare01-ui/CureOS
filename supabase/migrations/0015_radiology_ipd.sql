-- P11 Radiology and P12 Beds, admission, transfer.

-- ---------- shared: new modules, number series kinds, default grants ----------
insert into public.modules(key, name, sort) values ('ipd','Admissions & beds',18),('emergency','Emergency',19),('ot','Operation theatre',20)
on conflict (key) do nothing;
alter table public.number_series drop constraint if exists number_series_kind_check;
alter table public.number_series add constraint number_series_kind_check check (kind ~ '^[a-z_]+$');

create or replace function public.grant_role_defaults(_org uuid, _map jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v jsonb; m text; acts text; a text; rid uuid;
begin
  for k, v in select * from jsonb_each(_map) loop
    select id into rid from public.roles where org_id = _org and key = k and is_system;
    if rid is null then continue; end if;
    for m, acts in select * from jsonb_each_text(v) loop
      foreach a in array string_to_array(acts, ',') loop
        insert into public.role_permissions(role_id, org_id, module, action) values (rid, _org, m, a) on conflict do nothing;
      end loop;
    end loop;
  end loop;
end; $$;
revoke all on function public.grant_role_defaults(uuid, jsonb) from public, anon, authenticated;

create or replace function public.grant_defaults_v2(_org uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.grant_role_defaults(_org, '{
    "org_admin": {"ipd":"view,create,edit,approve,export,print","emergency":"view,create,edit,approve,export,print","ot":"view,create,edit,approve,export,print"},
    "branch_admin": {"ipd":"view","emergency":"view","ot":"view"},
    "front_desk": {"ipd":"view,create","emergency":"view,create"},
    "doctor": {"ipd":"view,create,edit,approve,print","emergency":"view,create,edit,approve,print","ot":"view,create,edit,approve,print","radiology":"view,create","nursing":"view"},
    "nurse": {"ipd":"view,edit","emergency":"view,create,edit","ot":"view,edit","radiology":"view"},
    "billing": {"ipd":"view"},
    "insurance_desk": {"ipd":"view"},
    "medical_records": {"ipd":"view,print","emergency":"view"},
    "radiology_technician": {"radiology":"print"},
    "pharmacist": {"ipd":"view"}
  }'::jsonb);
end; $$;
revoke all on function public.grant_defaults_v2(uuid) from public, anon, authenticated;
select public.grant_defaults_v2(id) from public.organisations;

create or replace function public.tg_org_seed_roles() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.seed_default_roles(new.id); perform public.grant_defaults_v2(new.id); return new; end; $$;

-- IPD orders go to the IPD bill, not a new OPD bill
create or replace function public.tg_order_charge() returns trigger
language plpgsql security definer set search_path = public as $$
declare b uuid; vt text;
begin
  if new.service_id is null then return new; end if;
  select visit_type into vt from public.visits where id = new.visit_id;
  b := public.open_bill_for(new.org_id, new.branch_id, new.patient_id, new.visit_id, case when vt = 'ipd' then 'ipd' else 'opd' end);
  perform public.charge_service(b, case new.kind when 'other' then 'other' else new.kind end, new.id, new.service_id, new.description, 1);
  return new;
end; $$;

-- =====================================================================
-- P11 RADIOLOGY
-- =====================================================================
create table public.radiology_modalities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  code text not null, name text not null,
  slot_minutes int not null default 15 check (slot_minutes between 5 and 240),
  is_active boolean not null default true,
  unique (org_id, code)
);
create table public.radiology_exams (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  modality_id uuid not null references public.radiology_modalities(id),
  code text not null, name text not null,
  service_id uuid references public.services(id),
  is_obstetric boolean not null default false,        -- PC-PNDT form tracking applies
  needs_contrast boolean not null default false,
  template jsonb not null default '["Technique","Findings"]',   -- report section headings
  is_active boolean not null default true,
  unique (org_id, code)
);
select public.apply_master_rls(t) from unnest(array['radiology_modalities','radiology_exams']) t;

alter table public.orders add column radiology_exam_id uuid references public.radiology_exams(id);

create table public.radiology_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  order_id uuid not null references public.orders(id),
  patient_id uuid not null references public.patients(id),
  visit_id uuid references public.visits(id),
  exam_id uuid not null references public.radiology_exams(id),
  modality_id uuid not null references public.radiology_modalities(id),
  accession_no text,
  priority text not null default 'routine',
  status text not null default 'ordered' check (status in ('ordered','scheduled','performed','reported','signed','cancelled')),
  ordered_at timestamptz not null default now(),
  scheduled_at timestamptz,
  safety jsonb,                    -- questionnaire answers
  safety_by uuid, safety_at timestamptz,
  performed_at timestamptz, performed_by uuid,
  pacs_url text check (pacs_url is null or pacs_url ~* '^https://'),
  -- PC-PNDT Form F tracking. There is deliberately no field for fetal sex.
  pndt_form_no text, pndt_lmp date, pndt_indication text, pndt_referrer_reg text, pndt_declaration boolean,
  cancel_reason text
);
create unique index rad_one_per_order on public.radiology_requests(order_id) where status <> 'cancelled';
create unique index rad_accession on public.radiology_requests(org_id, accession_no) where accession_no is not null;
create index rad_worklist on public.radiology_requests(branch_id, status, scheduled_at);

create table public.radiology_reports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  request_id uuid not null references public.radiology_requests(id),
  version int not null default 1,
  status text not null default 'draft' check (status in ('draft','signed','superseded')),
  sections jsonb not null default '{}',      -- heading -> text
  impression text,
  amend_reason text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  signed_by uuid, signed_at timestamptz,
  unique (request_id, version)
);

-- words that would disclose fetal sex are refused anywhere in an obstetric record
create or replace function public.reveals_fetal_sex(_t text) returns boolean language sql immutable as $$
  select coalesce(_t, '') ~* '(f(o)?et(al|us)|baby|child|foetus)[^.]{0,30}\m(sex|gender|male|female|boy|girl)\M'
      or coalesce(_t, '') ~* '\m(sex|gender)\M[^.]{0,20}(f(o)?et(al|us)|foetus|baby)';
$$;
create or replace function public.tg_rad_report_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  if public.reveals_fetal_sex(new.sections::text) or public.reveals_fetal_sex(new.impression) then
    raise exception 'Fetal sex must never be recorded (PC-PNDT Act). Remove that text.' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' then
    if old.status <> 'draft' and current_setting('cureos.rad', true) is distinct from 'on' then
      raise exception 'Signed reports cannot change. Use Amend.' using errcode = '42501';
    end if;
    if new.status <> old.status and current_setting('cureos.rad', true) is distinct from 'on' then
      raise exception 'Status changes only through sign or amend' using errcode = '42501';
    end if;
  elsif new.status <> 'draft' and current_setting('cureos.rad', true) is distinct from 'on' then
    raise exception 'New reports start as drafts' using errcode = '42501';
  end if;
  return new;
end; $$;
create trigger rad_report_guard before insert or update on public.radiology_reports for each row execute function public.tg_rad_report_guard();

create or replace function public.tg_rad_request_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.reveals_fetal_sex(concat_ws(' ', new.pndt_indication, new.safety::text, new.cancel_reason)) then
    raise exception 'Fetal sex must never be recorded (PC-PNDT Act).' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status and current_setting('cureos.rad', true) is distinct from 'on' then
    raise exception 'Status changes only through radiology actions' using errcode = '42501';
  end if;
  return new;
end; $$;
create trigger rad_request_guard before insert or update on public.radiology_requests for each row execute function public.tg_rad_request_guard();

create or replace function public.tg_order_rad_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare e public.radiology_exams;
begin
  if new.kind = 'radiology' and new.radiology_exam_id is not null then
    select * into e from public.radiology_exams where id = new.radiology_exam_id and org_id = new.org_id;
    if e.id is null then raise exception 'Unknown radiology exam'; end if;
    insert into public.radiology_requests(org_id, branch_id, order_id, patient_id, visit_id, exam_id, modality_id, priority)
    values (new.org_id, new.branch_id, new.id, new.patient_id, new.visit_id, e.id, e.modality_id, new.priority);
  end if;
  return new;
end; $$;
create trigger order_rad_request after insert on public.orders for each row execute function public.tg_order_rad_request();

alter table public.radiology_requests enable row level security;
alter table public.radiology_reports enable row level security;
create policy radreq_sel on public.radiology_requests for select to authenticated using (public.has_permission(org_id, branch_id, 'radiology', 'view') or public.has_permission(org_id, branch_id, 'opd_emr', 'view') or public.has_permission(org_id, branch_id, 'ipd', 'view'));
create policy radreq_upd on public.radiology_requests for update to authenticated using (public.has_permission(org_id, branch_id, 'radiology', 'edit')) with check (public.has_permission(org_id, branch_id, 'radiology', 'edit'));
create policy radrep_sel_rad on public.radiology_reports for select to authenticated using (public.has_permission(org_id, branch_id, 'radiology', 'edit') or public.has_permission(org_id, branch_id, 'radiology', 'approve'));
create policy radrep_sel_signed on public.radiology_reports for select to authenticated using (status = 'signed' and (public.has_permission(org_id, branch_id, 'radiology', 'view') or public.has_permission(org_id, branch_id, 'opd_emr', 'view') or public.has_permission(org_id, branch_id, 'ipd', 'view')));
create policy radrep_ins on public.radiology_reports for insert to authenticated with check (public.has_permission(org_id, branch_id, 'radiology', 'approve') and public.branch_in_org(branch_id, org_id));
create policy radrep_upd on public.radiology_reports for update to authenticated using (public.has_permission(org_id, branch_id, 'radiology', 'approve') and status = 'draft') with check (public.has_permission(org_id, branch_id, 'radiology', 'approve'));
grant select, update on public.radiology_requests to authenticated;
grant select, insert, update on public.radiology_reports to authenticated;
create trigger audit_radiology_requests after insert or update on public.radiology_requests for each row execute function public.tg_audit_row();
create trigger audit_radiology_reports after insert or update on public.radiology_reports for each row execute function public.tg_audit_row();

create or replace function public.rad_step(_req uuid, _step text, _data jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare r public.radiology_requests; e public.radiology_exams;
begin
  select * into r from public.radiology_requests where id = _req for update;
  if r.id is null then raise exception 'Unknown request'; end if;
  if not public.has_permission(r.org_id, r.branch_id, 'radiology', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into e from public.radiology_exams where id = r.exam_id;
  perform set_config('cureos.rad', 'on', true);
  if _step = 'schedule' then
    if r.status not in ('ordered','scheduled') then raise exception 'Already performed'; end if;
    if (_data->>'at') is null then raise exception 'Choose a time'; end if;
    update public.radiology_requests set status = 'scheduled', scheduled_at = (_data->>'at')::timestamptz where id = _req;
  elsif _step = 'safety' then
    if r.status in ('performed','reported','signed','cancelled') then raise exception 'Too late to change the questionnaire'; end if;
    update public.radiology_requests set safety = _data, safety_by = auth.uid(), safety_at = now() where id = _req;
  elsif _step = 'pndt' then
    if not e.is_obstetric then raise exception 'PC-PNDT form applies only to obstetric ultrasound'; end if;
    update public.radiology_requests set pndt_form_no = nullif(trim(_data->>'form_no'), ''), pndt_lmp = nullif(_data->>'lmp','')::date,
      pndt_indication = nullif(trim(_data->>'indication'), ''), pndt_referrer_reg = nullif(trim(_data->>'referrer_reg'), ''),
      pndt_declaration = coalesce((_data->>'declaration')::boolean, false) where id = _req;
  elsif _step = 'perform' then
    if r.status not in ('ordered','scheduled') then raise exception 'Already performed'; end if;
    if r.safety is null then raise exception 'Complete the safety questionnaire first'; end if;
    if e.is_obstetric and (r.pndt_form_no is null or r.pndt_declaration is not true or r.pndt_indication is null) then
      raise exception 'Complete the PC-PNDT Form F details and declaration first'; end if;
    update public.radiology_requests set status = 'performed', performed_at = now(), performed_by = auth.uid(),
      accession_no = coalesce(accession_no, public.next_number(r.org_id, r.branch_id, 'rad')),
      pacs_url = coalesce(nullif(trim(_data->>'pacs_url'), ''), pacs_url) where id = _req;
    update public.orders set status = 'in_progress' where id = r.order_id and status = 'ordered';
  elsif _step = 'pacs' then
    update public.radiology_requests set pacs_url = nullif(trim(_data->>'pacs_url'), '') where id = _req;
  elsif _step = 'cancel' then
    if r.status in ('reported','signed') then raise exception 'Reported studies cannot be cancelled'; end if;
    if coalesce(trim(_data->>'reason'), '') = '' then raise exception 'Give a reason'; end if;
    update public.radiology_requests set status = 'cancelled', cancel_reason = _data->>'reason' where id = _req;
    update public.orders set status = 'cancelled', cancel_reason = _data->>'reason' where id = r.order_id and status <> 'cancelled';
  else raise exception 'Unknown step'; end if;
  perform set_config('cureos.rad', 'off', true);
end; $$;
grant execute on function public.rad_step(uuid, text, jsonb) to authenticated;

create or replace function public.rad_save_report(_req uuid, _sections jsonb, _impression text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.radiology_requests; rep public.radiology_reports;
begin
  select * into r from public.radiology_requests where id = _req for update;
  if not public.has_permission(r.org_id, r.branch_id, 'radiology', 'approve') then raise exception 'Only a radiologist can report' using errcode = '42501'; end if;
  if r.status not in ('performed','reported') then raise exception 'The study has not been performed yet'; end if;
  select * into rep from public.radiology_reports where request_id = _req and status = 'draft';
  if rep.id is null then
    insert into public.radiology_reports(org_id, branch_id, request_id, version, sections, impression)
    values (r.org_id, r.branch_id, _req, coalesce((select max(version) from public.radiology_reports where request_id = _req), 0) + 1, _sections, _impression)
    returning * into rep;
  else
    update public.radiology_reports set sections = _sections, impression = _impression where id = rep.id;
  end if;
  perform set_config('cureos.rad', 'on', true);
  update public.radiology_requests set status = 'reported' where id = _req and status = 'performed';
  perform set_config('cureos.rad', 'off', true);
  return rep.id;
end; $$;
grant execute on function public.rad_save_report(uuid, jsonb, text) to authenticated;

create or replace function public.rad_sign(_report uuid) returns void
language plpgsql security definer set search_path = public as $$
declare rep public.radiology_reports;
begin
  select * into rep from public.radiology_reports where id = _report for update;
  if not public.has_permission(rep.org_id, rep.branch_id, 'radiology', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if rep.status <> 'draft' then raise exception 'Already signed'; end if;
  if coalesce(trim(rep.impression), '') = '' then raise exception 'Add an impression before signing'; end if;
  perform set_config('cureos.rad', 'on', true);
  update public.radiology_reports set status = 'superseded' where request_id = rep.request_id and status = 'signed';
  update public.radiology_reports set status = 'signed', signed_by = auth.uid(), signed_at = now() where id = _report;
  update public.radiology_requests set status = 'signed' where id = rep.request_id;
  perform set_config('cureos.rad', 'off', true);
  update public.orders set status = 'completed' where id = (select order_id from public.radiology_requests where id = rep.request_id);
end; $$;
grant execute on function public.rad_sign(uuid) to authenticated;

-- amendment opens a new draft version; the signed one stays visible until the new one is signed
create or replace function public.rad_amend(_req uuid, _reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.radiology_requests; s public.radiology_reports; nid uuid;
begin
  select * into r from public.radiology_requests where id = _req;
  if not public.has_permission(r.org_id, r.branch_id, 'radiology', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Give a reason for the amendment'; end if;
  if exists (select 1 from public.radiology_reports where request_id = _req and status = 'draft') then raise exception 'An amendment draft already exists'; end if;
  select * into s from public.radiology_reports where request_id = _req and status = 'signed';
  if s.id is null then raise exception 'Nothing signed to amend'; end if;
  insert into public.radiology_reports(org_id, branch_id, request_id, version, sections, impression, amend_reason)
  values (r.org_id, r.branch_id, _req, s.version + 1, s.sections, s.impression, _reason) returning id into nid;
  return nid;
end; $$;
grant execute on function public.rad_amend(uuid, text) to authenticated;

-- demo masters (invented)
insert into public.radiology_modalities(org_id, code, name, slot_minutes)
select o.id, m.code, m.name, m.mins from public.organisations o
cross join (values ('XR','X-ray',10),('USG','Ultrasound',20),('CT','CT scan',20),('MRI','MRI',40)) m(code,name,mins)
on conflict do nothing;
insert into public.services(org_id, code, name, kind)
select o.id, s.code, s.name, 'radiology' from public.organisations o
cross join (values ('RAD-XCH','X-ray chest PA'),('RAD-USGA','USG abdomen'),('RAD-USGOB','USG obstetric'),('RAD-CTH','CT head plain')) s(code,name)
on conflict do nothing;
insert into public.tariffs(org_id, service_id, patient_category, price_paise, effective_from)
select s.org_id, s.id, 'cash', p.price, date '2026-01-01' from public.services s
join (values ('RAD-XCH',45000),('RAD-USGA',120000),('RAD-USGOB',150000),('RAD-CTH',280000)) p(code,price) on p.code = s.code
where not exists (select 1 from public.tariffs t where t.service_id = s.id);
insert into public.radiology_exams(org_id, modality_id, code, name, service_id, is_obstetric, template)
select o.id, m.id, e.code, e.name, s.id, e.ob, e.tpl::jsonb from public.organisations o
join (values ('XCH','XR','X-ray chest PA','RAD-XCH',false,'["Technique","Findings"]'),
             ('USGA','USG','USG whole abdomen','RAD-USGA',false,'["Liver","Gall bladder","Pancreas","Spleen","Kidneys","Urinary bladder","Other findings"]'),
             ('USGOB','USG','USG obstetric','RAD-USGOB',true,'["Gestational sac and fetal number","Biometry","Placenta and liquor","Fetal anatomy survey","Other findings"]'),
             ('CTH','CT','CT head plain','RAD-CTH',false,'["Technique","Findings"]')) e(code,mod,name,svc,ob,tpl) on true
join public.radiology_modalities m on m.org_id = o.id and m.code = e.mod
join public.services s on s.org_id = o.id and s.code = e.svc
on conflict do nothing;

-- =====================================================================
-- P12 BEDS, ADMISSION, TRANSFER
-- =====================================================================
alter table public.beds drop constraint if exists beds_status_check;
alter table public.beds add constraint beds_status_check check (status in ('vacant','occupied','reserved','cleaning','blocked'));
alter table public.beds add column status_note text, add column status_at timestamptz;
alter table public.room_classes add column room_service_id uuid references public.services(id);

create table public.ipd_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  day_rule text not null default 'midnight' check (day_rule in ('midnight','hours24')),
  grace_hours int not null default 2 check (grace_hours between 0 and 12),
  min_deposit_paise bigint not null default 0,
  is_active boolean not null default true,
  unique (branch_id)
);
select public.apply_master_rls('ipd_settings');

create table public.admissions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  visit_id uuid not null references public.visits(id),
  admission_no text not null,
  doctor_id uuid references public.doctors(id),
  department_id uuid references public.departments(id),
  reason text not null,
  status text not null default 'admitted' check (status in ('admitted','discharge_ordered','discharged','cancelled')),
  discharge_type text check (discharge_type in ('routine','lama','referral','death','absconded')),
  attendant_name text, attendant_relation text, attendant_mobile text check (attendant_mobile is null or attendant_mobile ~ '^[0-9]{10}$'),
  admitted_at timestamptz not null default now(), admitted_by uuid default auth.uid(),
  discharge_ordered_at timestamptz, discharged_at timestamptz,
  unique (org_id, admission_no)
);
create unique index one_active_admission on public.admissions(patient_id) where status in ('admitted','discharge_ordered');

create table public.bed_stays (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  bed_id uuid not null references public.beds(id),
  room_class_id uuid references public.room_classes(id),
  from_at timestamptz not null default now(),
  to_at timestamptz,
  reason text,
  moved_by uuid default auth.uid(),
  check (to_at is null or to_at >= from_at)
);
-- the database guarantees one active patient per bed and one bed per admission
create unique index one_patient_per_bed on public.bed_stays(bed_id) where to_at is null;
create unique index one_bed_per_admission on public.bed_stays(admission_id) where to_at is null;

create table public.admission_consents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  kind text not null,                       -- general, high-risk procedure, anaesthesia, blood, etc.
  given_by text not null, relation text not null default 'self',
  witness text, notes text,
  recorded_by uuid default auth.uid(), at timestamptz not null default now()
);

select public.apply_rls('admissions', 'ipd', false, false);
select public.apply_rls('bed_stays', 'ipd', false, false);
select public.apply_rls('admission_consents', 'ipd', false, true);
-- clinicians outside IPD (nursing, lab, radiology) need to see who is admitted where
create policy admissions_sel_clin on public.admissions for select to authenticated using (public.has_permission(org_id, branch_id, 'nursing', 'view') or public.has_permission(org_id, branch_id, 'billing', 'view'));
create policy bed_stays_sel_clin on public.bed_stays for select to authenticated using (public.has_permission(org_id, branch_id, 'nursing', 'view') or public.has_permission(org_id, branch_id, 'billing', 'view'));

-- bed charges, recomputed from stays using the branch's documented rule
create or replace function public.stay_days(_from timestamptz, _to timestamptz, _rule text, _grace int) returns int
language sql immutable as $$
  select case when _rule = 'midnight' then
      -- one day for every midnight (IST) spent in the bed
      greatest(0, ((_to at time zone 'Asia/Kolkata')::date - (_from at time zone 'Asia/Kolkata')::date))
    else
      -- one day for every started 24 hours, ignoring the first grace hours of each block
      greatest(0, ceil(greatest(0, extract(epoch from (_to - _from)) / 3600 - _grace) / 24.0)::int)
  end;
$$;

create or replace function public.accrue_bed_charges(_adm uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.admissions; s record; st public.ipd_settings; b uuid; days int; total int := 0; first_stay uuid; cur record;
  svc uuid; t record; g int; rc_name text;
begin
  select * into a from public.admissions where id = _adm;
  if a.id is null then return; end if;
  select * into st from public.ipd_settings where branch_id = a.branch_id;
  b := public.open_bill_for(a.org_id, a.branch_id, a.patient_id, a.visit_id, 'ipd');
  perform set_config('cureos.billing', 'on', true);
  for s in select * from public.bed_stays where admission_id = _adm order by from_at loop
    if first_stay is null then first_stay := s.id; end if;
    days := public.stay_days(s.from_at, coalesce(s.to_at, now()), coalesce(st.day_rule, 'midnight'), coalesce(st.grace_hours, 2));
    total := total + days;
    -- minimum one day per admission, charged to the first bed
    if s.to_at is not null or true then null; end if;
    select room_service_id, name into svc, rc_name from public.room_classes where id = s.room_class_id;
    select * into cur from public.bill_items where source = 'room' and source_ref = s.id and not is_void;
    if svc is null then continue; end if;
    if s.id = first_stay and not exists (select 1 from public.bed_stays x where x.admission_id = _adm and x.id <> s.id and public.stay_days(x.from_at, coalesce(x.to_at, now()), coalesce(st.day_rule,'midnight'), coalesce(st.grace_hours,2)) > 0)
       and days = 0 then days := 1; end if;
    if cur.id is not null and cur.qty = days then continue; end if;
    if cur.id is not null then
      if (select status from public.bills where id = cur.bill_id) <> 'open' then continue; end if;
      update public.bill_items set is_void = true, void_reason = 'Bed days recalculated' where id = cur.id;
    end if;
    if days > 0 then
      select * into t from public.tariff_lookup(svc, a.branch_id, (select patient_category from public.bills where id = b), s.room_class_id, public.ist_today());
      select coalesce(rate_bp, 0) into g from public.gst_rates where id = (select gst_rate_id from public.services where id = svc);
      insert into public.bill_items(org_id, branch_id, bill_id, source, source_ref, service_id, tariff_id, description, qty, unit_price_paise, gst_rate_bp)
      values (a.org_id, a.branch_id, b, 'room', s.id, svc, t.tariff_id,
              'Bed charges: ' || coalesce(rc_name, 'room') || ' (' || (select code from public.beds where id = s.bed_id) || ')' || case when t.tariff_id is null then ' (no tariff set)' else '' end,
              days, coalesce(t.price_paise, 0), coalesce(g, 0));
    end if;
  end loop;
  perform set_config('cureos.billing', 'off', true);
end; $$;
revoke all on function public.accrue_bed_charges(uuid) from public, anon, authenticated;

create or replace function public.refresh_bed_charges(_adm uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.admissions;
begin
  select * into a from public.admissions where id = _adm;
  if not (public.has_permission(a.org_id, a.branch_id, 'ipd', 'view') or public.has_permission(a.org_id, a.branch_id, 'billing', 'view')) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform public.accrue_bed_charges(_adm);
end; $$;
grant execute on function public.refresh_bed_charges(uuid) to authenticated;

create or replace function public.admit_patient(_branch uuid, _patient uuid, _bed uuid, _doctor uuid, _dept uuid, _reason text,
  _attendant jsonb default '{}', _consent jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare org uuid; bd public.beds; v uuid; aid uuid; rc uuid;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'ipd', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.patients where id = _patient and org_id = org) then raise exception 'Unknown patient'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Give the reason for admission'; end if;
  select * into bd from public.beds where id = _bed and branch_id = _branch and is_active for update;
  if bd.id is null then raise exception 'Unknown bed'; end if;
  if bd.status not in ('vacant','reserved') then raise exception 'Bed % is %', bd.code, bd.status; end if;
  select room_class_id into rc from public.wards where id = bd.ward_id;
  insert into public.visits(org_id, branch_id, patient_id, doctor_id, visit_no, visit_type)
  values (org, _branch, _patient, _doctor, public.next_number(org, _branch, 'visit'), 'ipd') returning id into v;
  insert into public.admissions(org_id, branch_id, patient_id, visit_id, admission_no, doctor_id, department_id, reason, attendant_name, attendant_relation, attendant_mobile)
  values (org, _branch, _patient, v, public.next_number(org, _branch, 'admission'), _doctor, _dept, trim(_reason),
          nullif(trim(_attendant->>'name'), ''), nullif(trim(_attendant->>'relation'), ''), nullif(trim(_attendant->>'mobile'), ''))
  returning id into aid;
  insert into public.bed_stays(org_id, branch_id, admission_id, bed_id, room_class_id, reason) values (org, _branch, aid, _bed, rc, 'Admission');
  update public.beds set status = 'occupied', status_note = null, status_at = now() where id = _bed;
  if _consent is not null and coalesce(trim(_consent->>'given_by'), '') <> '' then
    insert into public.admission_consents(org_id, branch_id, admission_id, kind, given_by, relation, witness)
    values (org, _branch, aid, coalesce(_consent->>'kind', 'General consent for admission and treatment'), _consent->>'given_by', coalesce(_consent->>'relation', 'self'), _consent->>'witness');
  end if;
  perform public.open_bill_for(org, _branch, _patient, v, 'ipd');
  return aid;
end; $$;
grant execute on function public.admit_patient(uuid, uuid, uuid, uuid, uuid, text, jsonb, jsonb) to authenticated;

create or replace function public.transfer_bed(_adm uuid, _bed uuid, _reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.admissions; bd public.beds; cur public.bed_stays; rc uuid;
begin
  select * into a from public.admissions where id = _adm for update;
  if not public.has_permission(a.org_id, a.branch_id, 'ipd', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if a.status not in ('admitted','discharge_ordered') then raise exception 'Patient is not admitted'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Give a reason for the transfer'; end if;
  select * into bd from public.beds where id = _bed and branch_id = a.branch_id and is_active for update;
  if bd.id is null then raise exception 'Unknown bed'; end if;
  if bd.status not in ('vacant','reserved') then raise exception 'Bed % is %', bd.code, bd.status; end if;
  select * into cur from public.bed_stays where admission_id = _adm and to_at is null for update;
  if cur.bed_id = _bed then raise exception 'Already in that bed'; end if;
  update public.bed_stays set to_at = now() where id = cur.id;
  update public.beds set status = 'cleaning', status_note = 'After transfer', status_at = now() where id = cur.bed_id;
  select room_class_id into rc from public.wards where id = bd.ward_id;
  insert into public.bed_stays(org_id, branch_id, admission_id, bed_id, room_class_id, reason) values (a.org_id, a.branch_id, _adm, _bed, rc, trim(_reason));
  update public.beds set status = 'occupied', status_note = null, status_at = now() where id = _bed;
  perform public.accrue_bed_charges(_adm);
end; $$;
grant execute on function public.transfer_bed(uuid, uuid, text) to authenticated;

create or replace function public.set_bed_status(_bed uuid, _status text, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare bd public.beds;
begin
  select * into bd from public.beds where id = _bed for update;
  if not public.has_permission(bd.org_id, bd.branch_id, 'ipd', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if _status not in ('vacant','reserved','cleaning','blocked') then raise exception 'Choose vacant, reserved, cleaning or blocked'; end if;
  if exists (select 1 from public.bed_stays where bed_id = _bed and to_at is null) then raise exception 'Bed % has a patient. Transfer or discharge first.', bd.code; end if;
  if _status in ('reserved','blocked') and coalesce(trim(_note), '') = '' then raise exception 'Add a note saying why'; end if;
  update public.beds set status = _status, status_note = nullif(trim(_note), ''), status_at = now() where id = _bed;
end; $$;
grant execute on function public.set_bed_status(uuid, text, text) to authenticated;

-- release the bed; the discharge module (P15) calls this after clearances
create or replace function public.release_admission_bed(_adm uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cur public.bed_stays;
begin
  select * into cur from public.bed_stays where admission_id = _adm and to_at is null for update;
  if cur.id is null then return; end if;
  update public.bed_stays set to_at = now() where id = cur.id;
  update public.beds set status = 'cleaning', status_note = 'After discharge', status_at = now() where id = cur.bed_id;
  perform public.accrue_bed_charges(_adm);
end; $$;
revoke all on function public.release_admission_bed(uuid) from public, anon, authenticated;

create or replace function public.cancel_admission(_adm uuid, _reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.admissions;
begin
  select * into a from public.admissions where id = _adm for update;
  if not public.has_permission(a.org_id, a.branch_id, 'ipd', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if a.status <> 'admitted' then raise exception 'Only an active admission can be cancelled'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Give a reason'; end if;
  if a.admitted_at < now() - interval '24 hours' then raise exception 'Admissions older than 24 hours must be discharged, not cancelled'; end if;
  update public.bed_stays set to_at = now(), reason = coalesce(reason,'') || ' | cancelled: ' || _reason where admission_id = _adm and to_at is null;
  update public.beds set status = 'vacant', status_at = now() where id in (select bed_id from public.bed_stays where admission_id = _adm);
  update public.admissions set status = 'cancelled' where id = _adm;
  update public.visits set status = 'cancelled' where id = a.visit_id;
end; $$;
grant execute on function public.cancel_admission(uuid, text) to authenticated;

-- demo: bed charges per room class (invented prices)
insert into public.services(org_id, code, name, kind)
select rc.org_id, 'ROOM-' || rc.code, 'Bed charges: ' || rc.name, 'room' from public.room_classes rc
on conflict do nothing;
update public.room_classes rc set room_service_id = s.id from public.services s where s.org_id = rc.org_id and s.code = 'ROOM-' || rc.code and rc.room_service_id is null;
insert into public.tariffs(org_id, service_id, patient_category, room_class_id, price_paise, effective_from)
select rc.org_id, rc.room_service_id, 'cash', rc.id, case when rc.code ilike '%icu%' then 600000 when rc.code ilike '%priv%' or rc.code ilike '%pvt%' then 350000 when rc.code ilike '%semi%' then 220000 else 120000 end, date '2026-01-01'
from public.room_classes rc where rc.room_service_id is not null and not exists (select 1 from public.tariffs t where t.service_id = rc.room_service_id);
insert into public.ipd_settings(org_id, branch_id) select org_id, id from public.branches on conflict do nothing;
