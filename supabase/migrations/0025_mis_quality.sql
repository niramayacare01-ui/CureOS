-- P21 MIS dashboards and quality module. Every figure is computed from live records and has a drill-down.
select public.grant_role_defaults(o.id, '{
  "branch_admin": {"mis":"view,export","quality":"view,create"},
  "quality_officer": {"mis":"view,export","quality":"view,create,edit,approve,export"},
  "doctor": {"quality":"create"}, "nurse": {"quality":"create"}, "pharmacist": {"quality":"create"}
}'::jsonb) from public.organisations o;
create or replace function public.grant_defaults_v5(_org uuid) returns void language plpgsql security definer set search_path = public as $$
begin perform public.grant_role_defaults(_org, '{"branch_admin": {"mis":"view,export","quality":"view,create"}, "quality_officer": {"mis":"view,export","quality":"view,create,edit,approve,export"}, "doctor": {"quality":"create"}, "nurse": {"quality":"create"}, "pharmacist": {"quality":"create"}}'::jsonb); end; $$;
revoke all on function public.grant_defaults_v5(uuid) from public, anon, authenticated;
create or replace function public.tg_org_seed_roles() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.seed_default_roles(new.id); perform public.grant_defaults_v2(new.id); perform public.grant_defaults_v3(new.id); perform public.grant_defaults_v4(new.id); perform public.grant_defaults_v5(new.id); return new; end; $$;

create or replace function public.ist_start(_d date) returns timestamptz language sql immutable as $$ select (_d::timestamp at time zone 'Asia/Kolkata') $$;

-- patient-days in a period: time each admission spent in hospital inside the period
create or replace function public.patient_days(_branch uuid, _from date, _to date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(round(sum(extract(epoch from (least(coalesce(a.discharged_at, now()), public.ist_start(_to + 1)) - greatest(a.admitted_at, public.ist_start(_from)))) / 86400.0)::numeric, 1), 0)
  from public.admissions a where a.branch_id = _branch and a.status <> 'cancelled'
    and a.admitted_at < public.ist_start(_to + 1) and coalesce(a.discharged_at, now()) > public.ist_start(_from);
$$;
revoke all on function public.patient_days(uuid, date, date) from public, anon;

create or replace function public.mis_summary(_branch uuid, _from date, _to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare org uuid; f timestamptz := public.ist_start(_from); t timestamptz := public.ist_start(_to + 1); beds int; occ int; pd numeric; days int := (_to - _from + 1); r jsonb := '{}';
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'mis', 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  if _to < _from or days > 366 then raise exception 'Choose a period of up to one year'; end if;
  select count(*) into beds from public.beds where branch_id = _branch and is_active;
  select count(*) into occ from public.bed_stays where branch_id = _branch and to_at is null;
  pd := public.patient_days(_branch, _from, _to);
  r := jsonb_build_object(
    'opd_visits', (select count(*) from public.visits where branch_id = _branch and visit_type = 'opd' and status <> 'cancelled' and visit_date between _from and _to),
    'er_visits', (select count(*) from public.visits where branch_id = _branch and visit_type = 'emergency' and status <> 'cancelled' and visit_date between _from and _to),
    'admissions', (select count(*) from public.admissions where branch_id = _branch and status <> 'cancelled' and admitted_at >= f and admitted_at < t),
    'discharges', (select count(*) from public.admissions where branch_id = _branch and status = 'discharged' and discharged_at >= f and discharged_at < t),
    'census', (select count(*) from public.admissions where branch_id = _branch and status in ('admitted','discharge_ordered')),
    'beds_total', beds, 'beds_occupied', occ,
    'occupancy_now_pct', case when beds > 0 then round(occ * 100.0 / beds, 1) end,
    'patient_days', pd,
    'occupancy_period_pct', case when beds > 0 then round(pd * 100.0 / (beds * days), 1) end,
    'alos_days', (select round(avg(extract(epoch from discharged_at - admitted_at) / 86400.0)::numeric, 1) from public.admissions where branch_id = _branch and status = 'discharged' and discharged_at >= f and discharged_at < t),
    'revenue_by_department', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'paise', p) order by p desc) from (
        select coalesce(d.name, 'Unassigned') k, sum(i.net_paise)::bigint p from public.bill_items i join public.bills b on b.id = i.bill_id
        left join public.services s on s.id = i.service_id left join public.departments d on d.id = s.department_id
        where b.branch_id = _branch and b.status = 'finalised' and not i.is_void and b.finalised_at >= f and b.finalised_at < t group by 1) x), '[]'),
    'revenue_by_payer', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'paise', p) order by p desc) from (
        select b.patient_category k, sum(b.total_paise)::bigint p from public.bills b where b.branch_id = _branch and b.status = 'finalised' and b.finalised_at >= f and b.finalised_at < t group by 1) x), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'paise', p) order by k) from (
        select mode k, sum(case when kind = 'refund' then -amount_paise else amount_paise end)::bigint p from public.payments where branch_id = _branch and at >= f and at < t group by 1) x), '[]'),
    'claim_ageing', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'paise', p, 'count', n) order by k) from (
        select age_bucket k, sum(outstanding_paise)::bigint p, count(*) n from public.claim_balances where branch_id = _branch and age_bucket is not null group by 1) x), '[]'),
    'pharmacy_expiry_90d', (select jsonb_build_object('batches', count(*), 'value_paise', coalesce(sum(qty * cost_paise), 0)) from public.stock_on_hand where branch_id = _branch and qty > 0 and expiry_date <= public.ist_today() + 90),
    'lab_tat_min', (select round(avg(extract(epoch from signed_at - ordered_at) / 60)::numeric) from public.lab_requests where branch_id = _branch and signed_at >= f and signed_at < t),
    'lab_signed', (select count(*) from public.lab_requests where branch_id = _branch and signed_at >= f and signed_at < t),
    'discharge_tat_min', (select round(avg(extract(epoch from discharged_at - discharge_ordered_at) / 60)::numeric) from public.admissions where branch_id = _branch and status = 'discharged' and discharge_ordered_at is not null and discharged_at >= f and discharged_at < t)
  );
  return r;
end; $$;
grant execute on function public.mis_summary(uuid, date, date) to authenticated;

-- the records behind any figure; opening them is logged as a view
create or replace function public.mis_drill(_branch uuid, _metric text, _key text, _from date, _to date)
returns table(ref_id uuid, label text, detail text, value text, link text)
language plpgsql security definer set search_path = public as $$
declare org uuid; f timestamptz := public.ist_start(_from); t timestamptz := public.ist_start(_to + 1);
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'mis', 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.audit_log(org_id, branch_id, actor_id, action, entity, entity_id, summary) values (org, _branch, auth.uid(), 'view', 'mis', _metric, 'Opened records behind ' || _metric || coalesce(' / ' || _key, '') || ' for ' || _from || ' to ' || _to);
  if _metric in ('opd_visits','er_visits') then
    return query select v.id, p.full_name || ' (' || p.uhid || ')', v.visit_no || coalesce(' · ' || d.name, ''), to_char(v.visit_date, 'DD-Mon-YYYY'), '/patients/' || p.id
      from public.visits v join public.patients p on p.id = v.patient_id left join public.doctors d on d.id = v.doctor_id
      where v.branch_id = _branch and v.visit_type = case _metric when 'opd_visits' then 'opd' else 'emergency' end and v.status <> 'cancelled' and v.visit_date between _from and _to order by v.visit_date, v.visit_no;
  elsif _metric = 'admissions' then
    return query select a.id, p.full_name || ' (' || p.uhid || ')', a.admission_no || ' · ' || a.reason, public.ist_dt(a.admitted_at), '/ipd/' || a.id
      from public.admissions a join public.patients p on p.id = a.patient_id where a.branch_id = _branch and a.status <> 'cancelled' and a.admitted_at >= f and a.admitted_at < t order by a.admitted_at;
  elsif _metric in ('discharges','alos','discharge_tat') then
    return query select a.id, p.full_name || ' (' || p.uhid || ')', a.admission_no || ' · ' || coalesce(a.discharge_type, ''),
      case _metric when 'discharge_tat' then coalesce(round(extract(epoch from a.discharged_at - a.discharge_ordered_at) / 60)::text || ' min', '—')
        else round((extract(epoch from a.discharged_at - a.admitted_at) / 86400.0)::numeric, 1)::text || ' days' end, '/ipd/' || a.id
      from public.admissions a join public.patients p on p.id = a.patient_id where a.branch_id = _branch and a.status = 'discharged' and a.discharged_at >= f and a.discharged_at < t
        and (_metric <> 'discharge_tat' or a.discharge_ordered_at is not null) order by a.discharged_at;
  elsif _metric in ('census','beds_occupied') then
    return query select a.id, p.full_name || ' (' || p.uhid || ')', a.admission_no || coalesce(' · bed ' || b.code, ''), public.ist_dt(a.admitted_at), '/ipd/' || a.id
      from public.admissions a join public.patients p on p.id = a.patient_id left join public.bed_stays s on s.admission_id = a.id and s.to_at is null left join public.beds b on b.id = s.bed_id
      where a.branch_id = _branch and a.status in ('admitted','discharge_ordered') and (_metric = 'census' or s.id is not null) order by b.code nulls last;
  elsif _metric = 'patient_days' then
    return query select a.id, p.full_name || ' (' || p.uhid || ')', a.admission_no,
      round((extract(epoch from (least(coalesce(a.discharged_at, now()), t) - greatest(a.admitted_at, f))) / 86400.0)::numeric, 1)::text || ' days', '/ipd/' || a.id
      from public.admissions a join public.patients p on p.id = a.patient_id where a.branch_id = _branch and a.status <> 'cancelled' and a.admitted_at < t and coalesce(a.discharged_at, now()) > f order by a.admitted_at;
  elsif _metric = 'revenue_department' then
    return query select b.id, coalesce(p.full_name, b.buyer_name) || ' · ' || coalesce(b.bill_no, ''), i.description, (i.net_paise / 100.0)::numeric(14,2)::text, '/billing/' || b.id
      from public.bill_items i join public.bills b on b.id = i.bill_id left join public.patients p on p.id = b.patient_id
      left join public.services s on s.id = i.service_id left join public.departments d on d.id = s.department_id
      where b.branch_id = _branch and b.status = 'finalised' and not i.is_void and b.finalised_at >= f and b.finalised_at < t and coalesce(d.name, 'Unassigned') = _key order by b.finalised_at;
  elsif _metric = 'revenue_payer' then
    return query select b.id, coalesce(p.full_name, b.buyer_name) || ' · ' || coalesce(b.bill_no, ''), b.bill_type, (b.total_paise / 100.0)::numeric(14,2)::text, '/billing/' || b.id
      from public.bills b left join public.patients p on p.id = b.patient_id where b.branch_id = _branch and b.status = 'finalised' and b.finalised_at >= f and b.finalised_at < t and b.patient_category = _key order by b.finalised_at;
  elsif _metric = 'collections' then
    return query select y.id, y.receipt_no || ' · ' || y.kind, coalesce(p.full_name, ''), ((case when y.kind = 'refund' then -1 else 1 end) * y.amount_paise / 100.0)::numeric(14,2)::text, case when y.bill_id is not null then '/billing/' || y.bill_id end
      from public.payments y left join public.patients p on p.id = y.patient_id where y.branch_id = _branch and y.at >= f and y.at < t and y.mode = _key order by y.at;
  elsif _metric = 'claim_ageing' then
    return query select c.id, c.claim_no || ' · ' || p.full_name, c.status || ' · ' || c.age_days || ' days', (c.outstanding_paise / 100.0)::numeric(14,2)::text, '/insurance/' || c.id
      from public.claim_balances c join public.patients p on p.id = c.patient_id where c.branch_id = _branch and c.age_bucket = _key order by c.age_days desc;
  elsif _metric = 'pharmacy_expiry' then
    return query select s.batch_id, d.name || ' · batch ' || s.batch_no, s.qty || ' units', to_char(s.expiry_date, 'DD-Mon-YYYY'), '/pharmacy'
      from public.stock_on_hand s join public.drugs d on d.id = s.drug_id where s.branch_id = _branch and s.qty > 0 and s.expiry_date <= public.ist_today() + 90 order by s.expiry_date;
  elsif _metric = 'lab_tat' then
    return query select r.id, coalesce(r.sample_no, '') || ' · ' || lt.name, p.full_name, round(extract(epoch from r.signed_at - r.ordered_at) / 60)::text || ' min', '/lab/report/' || r.id
      from public.lab_requests r join public.lab_tests lt on lt.id = r.test_id join public.patients p on p.id = r.patient_id where r.branch_id = _branch and r.signed_at >= f and r.signed_at < t order by r.signed_at - r.ordered_at desc;
  else raise exception 'Unknown figure';
  end if;
end; $$;
grant execute on function public.mis_drill(uuid, text, text, date, date) to authenticated;

-- ---------- quality: incidents and infection surveillance ----------
create table public.incidents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  incident_no text not null,
  kind text not null check (kind in ('incident','near_miss','fall','medication_error','pressure_injury','needle_stick','equipment','other')),
  severity text not null check (severity in ('no_harm','mild','moderate','severe','death')),
  occurred_at timestamptz not null, location text,
  patient_id uuid references public.patients(id), admission_id uuid references public.admissions(id),
  description text not null, immediate_action text,
  status text not null default 'reported' check (status in ('reported','investigating','closed')),
  root_cause text, corrective_action text,
  reported_by uuid not null default auth.uid(), reported_at timestamptz not null default now(),
  closed_by uuid, closed_at timestamptz,
  unique (org_id, incident_no)
);
alter table public.incidents enable row level security;
create policy inc_sel on public.incidents for select to authenticated using (public.has_permission(org_id, branch_id, 'quality', 'view') or reported_by = auth.uid());
grant select on public.incidents to authenticated;
create trigger audit_inc after insert or update on public.incidents for each row execute function public.tg_audit_row();

-- any staff member with access to the branch may report; reporting is never blocked by role
create or replace function public.report_incident(_branch uuid, _kind text, _severity text, _occurred timestamptz, _location text, _patient uuid, _description text, _action text) returns uuid
language plpgsql security definer set search_path = public as $$
declare org uuid; iid uuid; adm uuid;
begin
  select org_id into org from public.branches where id = _branch;
  if org is null or not public.has_branch_access(org, _branch) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(trim(_description), '') = '' then raise exception 'Describe what happened'; end if;
  if _occurred is null or _occurred > now() + interval '5 minutes' then raise exception 'Enter when it happened'; end if;
  if _patient is not null then
    if not exists (select 1 from public.patients where id = _patient and org_id = org) then raise exception 'Unknown patient'; end if;
    select id into adm from public.admissions where patient_id = _patient and admitted_at <= _occurred and coalesce(discharged_at, now()) >= _occurred and status <> 'cancelled' order by admitted_at desc limit 1;
  end if;
  insert into public.incidents(org_id, branch_id, incident_no, kind, severity, occurred_at, location, patient_id, admission_id, description, immediate_action)
  values (org, _branch, public.next_number(org, _branch, 'inc'), _kind, _severity, _occurred, nullif(trim(_location), ''), _patient, adm, trim(_description), nullif(trim(_action), '')) returning id into iid;
  return iid;
end; $$;
grant execute on function public.report_incident(uuid, text, text, timestamptz, text, uuid, text, text) to authenticated;

create or replace function public.update_incident(_id uuid, _status text, _root text, _capa text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.incidents;
begin
  select * into i from public.incidents where id = _id for update;
  if not public.has_permission(i.org_id, i.branch_id, 'quality', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if i.status = 'closed' then raise exception 'This incident is closed'; end if;
  if _status = 'closed' and (coalesce(trim(_root), '') = '' or coalesce(trim(_capa), '') = '') then raise exception 'Record the root cause and corrective action before closing'; end if;
  update public.incidents set status = _status, root_cause = nullif(trim(_root), ''), corrective_action = nullif(trim(_capa), ''),
    closed_by = case when _status = 'closed' then auth.uid() end, closed_at = case when _status = 'closed' then now() end where id = _id;
end; $$;
grant execute on function public.update_incident(uuid, text, text, text) to authenticated;

create table public.infection_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  kind text not null check (kind in ('cauti','clabsi','vap','ssi','other_hai')),
  detected_on date not null, organism text, ot_case_id uuid references public.ot_cases(id), note text,
  recorded_by uuid not null default auth.uid(), recorded_at timestamptz not null default now()
);
alter table public.infection_events enable row level security;
create policy inf_sel on public.infection_events for select to authenticated using (public.has_permission(org_id, branch_id, 'quality', 'view'));
grant select on public.infection_events to authenticated;
create trigger audit_inf after insert on public.infection_events for each row execute function public.tg_audit_row();
create or replace function public.record_infection(_adm uuid, _kind text, _on date, _organism text, _ot uuid, _note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.admissions; iid uuid;
begin
  select * into a from public.admissions where id = _adm;
  if not public.has_permission(a.org_id, a.branch_id, 'quality', 'edit') then raise exception 'Only infection control / quality can record HAI events' using errcode = '42501'; end if;
  if _on is null or _on < (a.admitted_at at time zone 'Asia/Kolkata')::date or _on > public.ist_today() then raise exception 'The date must fall during or after the admission and not in the future'; end if;
  if _kind = 'ssi' and _ot is null then raise exception 'Link the operation for a surgical site infection'; end if;
  if _ot is not null and not exists (select 1 from public.ot_cases where id = _ot and patient_id = a.patient_id) then raise exception 'That operation is not this patient''s'; end if;
  insert into public.infection_events(org_id, branch_id, admission_id, kind, detected_on, organism, ot_case_id, note) values (a.org_id, a.branch_id, _adm, _kind, _on, nullif(trim(_organism), ''), _ot, nullif(trim(_note), '')) returning id into iid;
  return iid;
end; $$;
grant execute on function public.record_infection(uuid, text, date, text, uuid, text) to authenticated;

-- ---------- NABH-style indicators: formula, numerator, denominator ----------
create or replace function public.quality_indicators(_branch uuid, _from date, _to date)
returns table(code text, name text, formula text, numerator numeric, denominator numeric, value numeric, unit text)
language plpgsql stable security definer set search_path = public as $$
declare org uuid; f timestamptz := public.ist_start(_from); t timestamptz := public.ist_start(_to + 1); pd numeric; dis numeric; ot numeric;
  function_inc numeric;
begin
  select org_id into org from public.branches where id = _branch;
  if not (public.has_permission(org, _branch, 'quality', 'view') or public.has_permission(org, _branch, 'mis', 'view')) then raise exception 'not allowed' using errcode = '42501'; end if;
  pd := public.patient_days(_branch, _from, _to);
  select count(*) into dis from public.admissions where branch_id = _branch and status = 'discharged' and discharged_at >= f and discharged_at < t;
  select count(*) into ot from public.ot_cases where branch_id = _branch and status = 'closed' and out_at >= f and out_at < t;
  return query
  with inc as (select kind, count(*)::numeric n from public.incidents where branch_id = _branch and occurred_at >= f and occurred_at < t group by kind),
  rows(code, name, formula, num, den, mult, unit) as (values
    ('FALLS', 'Patient falls', 'Falls ÷ patient-days × 1000', coalesce((select n from inc where kind = 'fall'), 0), pd, 1000, 'per 1000 patient-days'),
    ('MED_ERR', 'Medication errors', 'Medication errors ÷ patient-days × 1000', coalesce((select n from inc where kind = 'medication_error'), 0), pd, 1000, 'per 1000 patient-days'),
    ('PRESSURE', 'Pressure injuries', 'New pressure injuries ÷ patient-days × 1000', coalesce((select n from inc where kind = 'pressure_injury'), 0), pd, 1000, 'per 1000 patient-days'),
    ('HAI', 'Hospital-acquired infections', 'HAI events (CAUTI, CLABSI, VAP, other) ÷ patient-days × 1000', (select count(*)::numeric from public.infection_events where branch_id = _branch and kind <> 'ssi' and detected_on between _from and _to), pd, 1000, 'per 1000 patient-days'),
    ('SSI', 'Surgical site infections', 'SSIs ÷ surgeries closed × 100', (select count(*)::numeric from public.infection_events where branch_id = _branch and kind = 'ssi' and detected_on between _from and _to), ot, 100, '%'),
    ('WHO_CHK', 'Surgical safety checklist compliance', 'Closed surgeries with all 3 WHO phases ÷ surgeries closed × 100',
       (select count(*)::numeric from public.ot_cases c where c.branch_id = _branch and c.status = 'closed' and c.out_at >= f and c.out_at < t and (select count(distinct phase) from public.ot_checklists k where k.case_id = c.id) = 3), ot, 100, '%'),
    ('MORTALITY', 'Mortality rate', 'Deaths ÷ discharges (incl. deaths) × 100', (select count(*)::numeric from public.admissions where branch_id = _branch and status = 'discharged' and discharge_type = 'death' and discharged_at >= f and discharged_at < t), dis, 100, '%'),
    ('LAMA', 'Left against medical advice', 'LAMA ÷ discharges × 100', (select count(*)::numeric from public.admissions where branch_id = _branch and status = 'discharged' and discharge_type = 'lama' and discharged_at >= f and discharged_at < t), dis, 100, '%'),
    ('LAB_TAT', 'Lab reports within 4 hours', 'Lab reports signed ≤ 4 h after order ÷ lab reports signed × 100',
       (select count(*)::numeric from public.lab_requests where branch_id = _branch and signed_at >= f and signed_at < t and signed_at - ordered_at <= interval '4 hours'),
       (select count(*)::numeric from public.lab_requests where branch_id = _branch and signed_at >= f and signed_at < t), 100, '%'),
    ('DISCH_3H', 'Discharges within 3 hours of order', 'Discharges completed ≤ 3 h after order ÷ discharges × 100',
       (select count(*)::numeric from public.admissions where branch_id = _branch and status = 'discharged' and discharged_at >= f and discharged_at < t and discharged_at - discharge_ordered_at <= interval '3 hours'),
       (select count(*)::numeric from public.admissions where branch_id = _branch and status = 'discharged' and discharged_at >= f and discharged_at < t and discharge_ordered_at is not null), 100, '%'),
    ('NEAR_MISS', 'Near-miss reporting', 'Near misses ÷ all incident reports × 100', coalesce((select n from inc where kind = 'near_miss'), 0), coalesce((select sum(n) from inc), 0), 100, '%')
  )
  select r.code, r.name, r.formula, r.num, r.den, case when r.den > 0 then round(r.num * r.mult / r.den, 2) end, r.unit from rows r;
end; $$;
grant execute on function public.quality_indicators(uuid, date, date) to authenticated;

create or replace function public.quality_drill(_branch uuid, _code text, _part text, _from date, _to date)
returns table(ref_id uuid, label text, detail text, value text, link text)
language plpgsql security definer set search_path = public as $$
declare org uuid; f timestamptz := public.ist_start(_from); t timestamptz := public.ist_start(_to + 1); k text;
begin
  select org_id into org from public.branches where id = _branch;
  if not (public.has_permission(org, _branch, 'quality', 'view') or public.has_permission(org, _branch, 'mis', 'view')) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.audit_log(org_id, branch_id, actor_id, action, entity, entity_id, summary) values (org, _branch, auth.uid(), 'view', 'quality_indicator', _code, 'Opened ' || _part || ' records for ' || _code);
  if _part = 'den' and _code in ('FALLS','MED_ERR','PRESSURE','HAI') then
    return query select * from public.mis_drill(_branch, 'patient_days', null, _from, _to);
  elsif _part = 'den' and _code in ('SSI','WHO_CHK') or (_part = 'num' and _code = 'WHO_CHK') then
    return query select c.id, c.case_no || ' · ' || c.procedure_name, p.full_name,
      (select count(distinct phase) from public.ot_checklists k2 where k2.case_id = c.id) || ' of 3 checklist phases', '/ot/' || c.id
      from public.ot_cases c join public.patients p on p.id = c.patient_id where c.branch_id = _branch and c.status = 'closed' and c.out_at >= f and c.out_at < t
        and (_part = 'den' or (select count(distinct phase) from public.ot_checklists k3 where k3.case_id = c.id) = 3) order by c.out_at;
  elsif _part = 'den' and _code in ('MORTALITY','LAMA') then
    return query select * from public.mis_drill(_branch, 'discharges', null, _from, _to);
  elsif _part = 'num' and _code in ('MORTALITY','LAMA') then
    return query select d.* from public.mis_drill(_branch, 'discharges', null, _from, _to) d where d.detail like '%· ' || case _code when 'MORTALITY' then 'death' else 'lama' end;
  elsif _code = 'LAB_TAT' then
    return query select d.* from public.mis_drill(_branch, 'lab_tat', null, _from, _to) d where _part = 'den' or split_part(d.value, ' ', 1)::numeric <= 240;
  elsif _code = 'DISCH_3H' then
    return query select d.* from public.mis_drill(_branch, 'discharge_tat', null, _from, _to) d where _part = 'den' or (d.value <> '—' and split_part(d.value, ' ', 1)::numeric <= 180);
  elsif _part = 'num' and _code in ('HAI','SSI') then
    return query select e.id, upper(e.kind) || coalesce(' · ' || e.organism, ''), p.full_name || ' · ' || a.admission_no, to_char(e.detected_on, 'DD-Mon-YYYY'), '/ipd/' || a.id
      from public.infection_events e join public.admissions a on a.id = e.admission_id join public.patients p on p.id = a.patient_id
      where e.branch_id = _branch and e.detected_on between _from and _to and ((_code = 'SSI') = (e.kind = 'ssi')) order by e.detected_on;
  elsif _code in ('FALLS','MED_ERR','PRESSURE','NEAR_MISS') then
    k := case _code when 'FALLS' then 'fall' when 'MED_ERR' then 'medication_error' when 'PRESSURE' then 'pressure_injury' else 'near_miss' end;
    return query select i.id, i.incident_no || ' · ' || replace(i.kind, '_', ' '), left(i.description, 120), replace(i.severity, '_', ' ') || ' · ' || public.ist_dt(i.occurred_at), '/quality?incident=' || i.id
      from public.incidents i where i.branch_id = _branch and i.occurred_at >= f and i.occurred_at < t and (i.kind = k or (_code = 'NEAR_MISS' and _part = 'den')) order by i.occurred_at;
  else raise exception 'Unknown indicator';
  end if;
end; $$;
grant execute on function public.quality_drill(uuid, text, text, date, date) to authenticated;
