-- P10 Laboratory. Only signed reports are visible outside the lab.

create table public.lab_tests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  code text not null, name text not null,
  sample_type text not null default 'Blood', container text,
  service_id uuid references public.services(id),
  tat_minutes int not null default 240,
  is_active boolean not null default true,
  unique (org_id, code)
);
create table public.lab_parameters (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  test_id uuid not null references public.lab_tests(id),
  name text not null, unit text,
  kind text not null default 'numeric' check (kind in ('numeric','text')),
  sort int not null default 0,
  delta_percent numeric,             -- flag change from previous signed value above this %
  is_active boolean not null default true
);
create table public.lab_ref_ranges (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  parameter_id uuid not null references public.lab_parameters(id),
  sex text not null default 'any' check (sex in ('any','male','female')),
  age_min_years numeric not null default 0, age_max_years numeric not null default 150,
  low numeric, high numeric, critical_low numeric, critical_high numeric,
  is_active boolean not null default true
);
select public.apply_master_rls(t) from unnest(array['lab_tests','lab_parameters','lab_ref_ranges']) t;

alter table public.orders add column lab_test_id uuid references public.lab_tests(id);

create table public.lab_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  order_id uuid not null references public.orders(id),
  patient_id uuid not null references public.patients(id),
  visit_id uuid references public.visits(id),
  test_id uuid not null references public.lab_tests(id),
  priority text not null default 'routine',
  sample_no text,
  status text not null default 'ordered' check (status in ('ordered','collected','received','rejected','resulted','verified','signed')),
  ordered_at timestamptz not null default now(),
  collected_at timestamptz, collected_by uuid,
  received_at timestamptz, received_by uuid,
  rejected_at timestamptz, rejected_by uuid, rejection_reason text,
  recollect_of uuid references public.lab_requests(id),
  resulted_at timestamptz, verified_at timestamptz, signed_at timestamptz
);
create unique index one_live_request_per_order on public.lab_requests(order_id) where status <> 'rejected';
create unique index lab_sample_no on public.lab_requests(org_id, sample_no) where sample_no is not null;

create table public.lab_results (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  request_id uuid not null references public.lab_requests(id),
  version int not null default 1,
  vals jsonb not null default '[]',   -- [{parameter_id, name, unit, value, low, high, flag, delta}]
  status text not null default 'draft' check (status in ('draft','verified','signed','superseded')),
  has_critical boolean not null default false,
  amendment_reason text,
  entered_by uuid default auth.uid(), entered_at timestamptz not null default now(),
  verified_by uuid, verified_at timestamptz,
  signed_by uuid, signed_at timestamptz,
  unique (request_id, version)
);
create table public.lab_critical_alerts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  result_id uuid not null references public.lab_results(id),
  request_id uuid not null references public.lab_requests(id),
  patient_id uuid not null references public.patients(id),
  parameter text not null, value text not null, flag text not null,
  raised_at timestamptz not null default now(),
  escalation_level int not null default 0,
  escalated_at timestamptz,
  acknowledged_by uuid, acknowledged_at timestamptz, ack_note text
);

create or replace function public.tg_lab_result_lock() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('cureos.lab', true) = 'on' then return new; end if;
  raise exception 'Lab results change only through lab actions' using errcode = '42501';
end; $$;
create trigger lab_result_lock before update on public.lab_results for each row execute function public.tg_lab_result_lock();

-- lab orders become lab requests
create or replace function public.tg_order_lab_request() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'lab' and new.lab_test_id is not null then
    insert into public.lab_requests(org_id, branch_id, order_id, patient_id, visit_id, test_id, priority)
    values (new.org_id, new.branch_id, new.id, new.patient_id, new.visit_id, new.lab_test_id, new.priority);
  end if;
  return new;
end; $$;
create trigger order_lab_request after insert on public.orders for each row execute function public.tg_order_lab_request();

-- RLS
alter table public.lab_requests enable row level security;
alter table public.lab_results enable row level security;
alter table public.lab_critical_alerts enable row level security;
create policy labreq_sel on public.lab_requests for select to authenticated using (public.has_permission(org_id, branch_id, 'lab', 'view') or public.has_permission(org_id, branch_id, 'opd_emr', 'view'));
-- unsigned results stay inside the lab
create policy labres_sel_lab on public.lab_results for select to authenticated using (public.has_permission(org_id, branch_id, 'lab', 'edit') or public.has_permission(org_id, branch_id, 'lab', 'approve'));
create policy labres_sel_signed on public.lab_results for select to authenticated using (status = 'signed' and (public.has_permission(org_id, branch_id, 'lab', 'view') or public.has_permission(org_id, branch_id, 'opd_emr', 'view')));
create policy labcrit_sel on public.lab_critical_alerts for select to authenticated using (public.has_permission(org_id, branch_id, 'lab', 'view') or public.has_permission(org_id, branch_id, 'opd_emr', 'view') or public.has_permission(org_id, branch_id, 'nursing', 'view'));
grant select on public.lab_requests, public.lab_results, public.lab_critical_alerts to authenticated;
create trigger audit_lab_requests after insert or update on public.lab_requests for each row execute function public.tg_audit_row();
create trigger audit_lab_results after insert or update on public.lab_results for each row execute function public.tg_audit_row();
create trigger audit_lab_critical after insert or update on public.lab_critical_alerts for each row execute function public.tg_audit_row();

-- ---------- workflow ----------
create or replace function public.lab_step(_req uuid, _step text, _reason text default null) returns text
language plpgsql security definer set search_path = public as $$
declare r public.lab_requests; no text; nid uuid;
begin
  select * into r from public.lab_requests where id = _req for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if not public.has_permission(r.org_id, r.branch_id, 'lab', case when _step = 'collect' then 'create' else 'edit' end)
     and not public.has_permission(r.org_id, r.branch_id, 'lab', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if _step = 'collect' then
    if r.status <> 'ordered' then raise exception 'Sample already collected'; end if;
    no := public.next_number(r.org_id, r.branch_id, 'lab');
    update public.lab_requests set status = 'collected', sample_no = no, collected_at = now(), collected_by = auth.uid() where id = _req;
    update public.orders set status = 'in_progress' where id = r.order_id and status = 'ordered';
    return no;
  elsif _step = 'receive' then
    if r.status <> 'collected' then raise exception 'Only collected samples can be received'; end if;
    update public.lab_requests set status = 'received', received_at = now(), received_by = auth.uid() where id = _req;
  elsif _step = 'reject' then
    if r.status not in ('collected','received') then raise exception 'Only collected or received samples can be rejected'; end if;
    if coalesce(length(trim(_reason)),0) < 3 then raise exception 'Give a rejection reason'; end if;
    update public.lab_requests set status = 'rejected', rejected_at = now(), rejected_by = auth.uid(), rejection_reason = _reason where id = _req;
    insert into public.lab_requests(org_id, branch_id, order_id, patient_id, visit_id, test_id, priority, recollect_of)
    values (r.org_id, r.branch_id, r.order_id, r.patient_id, r.visit_id, r.test_id, r.priority, r.id) returning id into nid;
    return nid::text;
  else
    raise exception 'Unknown step';
  end if;
  return r.sample_no;
end; $$;
grant execute on function public.lab_step(uuid,text,text) to authenticated;

-- compute flags from age/sex specific ranges and delta against the last signed value
create or replace function public.lab_evaluate(_req uuid, _vals jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r public.lab_requests; p public.patients; age numeric; out jsonb := '[]'; v jsonb; par public.lab_parameters; rr public.lab_ref_ranges; x numeric; flag text; prev numeric; delta numeric;
begin
  select * into r from public.lab_requests where id = _req;
  select * into p from public.patients where id = r.patient_id;
  age := coalesce(extract(epoch from age(public.ist_today(), p.dob)) / 31557600.0, 30);
  for v in select * from jsonb_array_elements(_vals) loop
    select * into par from public.lab_parameters where id = (v->>'parameter_id')::uuid and test_id = r.test_id;
    if par.id is null then continue; end if;
    flag := null; delta := null; rr := null;
    if par.kind = 'numeric' and coalesce(v->>'value','') <> '' then
      begin x := (v->>'value')::numeric; exception when others then raise exception '% must be a number', par.name; end;
      select * into rr from public.lab_ref_ranges g where g.parameter_id = par.id and g.is_active
        and (g.sex = 'any' or g.sex = p.sex) and age >= g.age_min_years and age < g.age_max_years
        order by (g.sex <> 'any') desc limit 1;
      flag := case when rr.critical_low is not null and x < rr.critical_low then 'LL'
                   when rr.critical_high is not null and x > rr.critical_high then 'HH'
                   when rr.low is not null and x < rr.low then 'L'
                   when rr.high is not null and x > rr.high then 'H' else 'N' end;
      select (e->>'value')::numeric into prev from public.lab_results res join public.lab_requests q on q.id = res.request_id,
        jsonb_array_elements(res.vals) e
        where q.patient_id = r.patient_id and q.id <> r.id and res.status = 'signed' and e->>'parameter_id' = par.id::text and (e->>'value') ~ '^-?[0-9.]+$'
        order by res.signed_at desc limit 1;
      if prev is not null and prev <> 0 then delta := round((x - prev) / abs(prev) * 100, 1); end if;
    end if;
    out := out || jsonb_build_object('parameter_id', par.id, 'name', par.name, 'unit', par.unit, 'value', v->>'value',
      'low', rr.low, 'high', rr.high, 'flag', flag, 'prev', prev, 'delta', delta,
      'delta_flag', (delta is not null and par.delta_percent is not null and abs(delta) > par.delta_percent));
  end loop;
  return out;
end; $$;
grant execute on function public.lab_evaluate(uuid,jsonb) to authenticated;

create or replace function public.lab_save_result(_req uuid, _vals jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.lab_requests; cur public.lab_results; ev jsonb; rid uuid;
begin
  select * into r from public.lab_requests where id = _req for update;
  if not public.has_permission(r.org_id, r.branch_id, 'lab', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if r.status not in ('received','resulted','verified') then raise exception 'Receive the sample before entering results'; end if;
  ev := public.lab_evaluate(_req, _vals);
  select * into cur from public.lab_results where request_id = _req and status in ('draft','verified') order by version desc limit 1;
  perform set_config('cureos.lab', 'on', true);
  if cur.id is not null then
    update public.lab_results set vals = ev, status = 'draft', verified_by = null, verified_at = null, entered_by = auth.uid(), entered_at = now(),
      has_critical = exists (select 1 from jsonb_array_elements(ev) e where e->>'flag' in ('LL','HH')) where id = cur.id returning id into rid;
  else
    if exists (select 1 from public.lab_results where request_id = _req and status = 'signed') then raise exception 'Report is signed. Use Amend.'; end if;
    insert into public.lab_results(org_id, branch_id, request_id, version, vals, has_critical)
    values (r.org_id, r.branch_id, _req, 1, ev, exists (select 1 from jsonb_array_elements(ev) e where e->>'flag' in ('LL','HH'))) returning id into rid;
  end if;
  update public.lab_requests set status = 'resulted', resulted_at = coalesce(resulted_at, now()) where id = _req and status <> 'signed';
  perform set_config('cureos.lab', 'off', true);
  return rid;
end; $$;
grant execute on function public.lab_save_result(uuid,jsonb) to authenticated;

-- technician verification raises critical alerts at once
create or replace function public.lab_verify(_result uuid) returns void
language plpgsql security definer set search_path = public as $$
declare res public.lab_results; r public.lab_requests; e jsonb;
begin
  select * into res from public.lab_results where id = _result for update;
  select * into r from public.lab_requests where id = res.request_id;
  if not public.has_permission(r.org_id, r.branch_id, 'lab', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if res.status <> 'draft' then raise exception 'Only draft results can be verified'; end if;
  perform set_config('cureos.lab', 'on', true);
  update public.lab_results set status = 'verified', verified_by = auth.uid(), verified_at = now() where id = _result;
  perform set_config('cureos.lab', 'off', true);
  if res.version = 1 or not exists (select 1 from public.lab_results where request_id = r.id and status = 'signed') then
    update public.lab_requests set status = 'verified', verified_at = now() where id = r.id;
  end if;
  for e in select * from jsonb_array_elements(res.vals) loop
    if e->>'flag' in ('LL','HH') and not exists (select 1 from public.lab_critical_alerts a where a.result_id = res.id and a.parameter = e->>'name') then
      insert into public.lab_critical_alerts(org_id, branch_id, result_id, request_id, patient_id, parameter, value, flag)
      values (r.org_id, r.branch_id, res.id, r.id, r.patient_id, e->>'name', coalesce(e->>'value','') || ' ' || coalesce(e->>'unit',''), e->>'flag');
    end if;
  end loop;
end; $$;
grant execute on function public.lab_verify(uuid) to authenticated;

-- pathologist sign-off releases the report; earlier signed versions are superseded
create or replace function public.lab_sign(_result uuid) returns void
language plpgsql security definer set search_path = public as $$
declare res public.lab_results; r public.lab_requests;
begin
  select * into res from public.lab_results where id = _result for update;
  select * into r from public.lab_requests where id = res.request_id for update;
  if not public.has_permission(r.org_id, r.branch_id, 'lab', 'approve') then raise exception 'Sign-off needs a pathologist' using errcode = '42501'; end if;
  if res.status <> 'verified' then raise exception 'Result must be verified by a technician first'; end if;
  perform set_config('cureos.lab', 'on', true);
  update public.lab_results set status = 'superseded' where request_id = r.id and status = 'signed';
  update public.lab_results set status = 'signed', signed_by = auth.uid(), signed_at = now() where id = _result;
  perform set_config('cureos.lab', 'off', true);
  update public.lab_requests set status = 'signed', signed_at = coalesce(signed_at, now()) where id = r.id;
  update public.orders set status = 'completed' where id = r.order_id;
end; $$;
grant execute on function public.lab_sign(uuid) to authenticated;

-- amendment: a new version with a reason; it goes through verification and sign-off again
create or replace function public.lab_amend(_req uuid, _vals jsonb, _reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.lab_requests; v int; rid uuid; ev jsonb;
begin
  select * into r from public.lab_requests where id = _req for update;
  if not public.has_permission(r.org_id, r.branch_id, 'lab', 'approve') then raise exception 'Amending a signed report needs a pathologist' using errcode = '42501'; end if;
  if r.status <> 'signed' then raise exception 'Only signed reports are amended'; end if;
  if coalesce(length(trim(_reason)),0) < 5 then raise exception 'Give a reason for the amendment'; end if;
  if exists (select 1 from public.lab_results where request_id = _req and status in ('draft','verified')) then raise exception 'An amendment is already in progress'; end if;
  select max(version) + 1 into v from public.lab_results where request_id = _req;
  ev := public.lab_evaluate(_req, _vals);
  insert into public.lab_results(org_id, branch_id, request_id, version, vals, amendment_reason, has_critical)
  values (r.org_id, r.branch_id, _req, v, ev, _reason, exists (select 1 from jsonb_array_elements(ev) e where e->>'flag' in ('LL','HH'))) returning id into rid;
  return rid;
end; $$;
grant execute on function public.lab_amend(uuid,jsonb,text) to authenticated;

create or replace function public.ack_critical(_alert uuid, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.lab_critical_alerts;
begin
  select * into a from public.lab_critical_alerts where id = _alert for update;
  if not (public.has_permission(a.org_id, a.branch_id, 'opd_emr', 'create') or public.has_permission(a.org_id, a.branch_id, 'nursing', 'create')) then
    raise exception 'Only a clinician can acknowledge a critical value' using errcode = '42501';
  end if;
  if a.acknowledged_at is not null then raise exception 'Already acknowledged'; end if;
  if coalesce(length(trim(_note)),0) < 3 then raise exception 'Record what was done'; end if;
  update public.lab_critical_alerts set acknowledged_by = auth.uid(), acknowledged_at = now(), ack_note = _note where id = _alert;
end; $$;
grant execute on function public.ack_critical(uuid,text) to authenticated;

-- escalation: every 15 unacknowledged minutes raises the level (1 = treating doctor, 2 = HOD, 3 = medical superintendent)
create or replace function public.escalate_critical_alerts() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.lab_critical_alerts set escalation_level = escalation_level + 1, escalated_at = now()
  where acknowledged_at is null and escalation_level < 3 and coalesce(escalated_at, raised_at) < now() - interval '15 minutes';
  get diagnostics n = row_count;
  return n;
end; $$;
revoke all on function public.escalate_critical_alerts() from public, anon, authenticated;

-- turnaround time by test (order to sign-off)
create or replace function public.lab_tat(_branch uuid, _from date, _to date)
returns table(test_name text, target_minutes int, reports bigint, avg_minutes numeric, median_minutes numeric, within_target_pct numeric)
language sql stable security definer set search_path = public as $$
  select t.name, t.tat_minutes, count(*),
    round(avg(extract(epoch from r.signed_at - r.ordered_at) / 60)::numeric, 0),
    round((percentile_cont(0.5) within group (order by extract(epoch from r.signed_at - r.ordered_at) / 60))::numeric, 0),
    round(100.0 * count(*) filter (where r.signed_at - r.ordered_at <= make_interval(mins => t.tat_minutes)) / count(*), 0)
  from public.lab_requests r join public.lab_tests t on t.id = r.test_id
  where r.branch_id = _branch and r.signed_at is not null
    and (r.ordered_at at time zone 'Asia/Kolkata')::date between _from and _to
    and public.has_permission(r.org_id, r.branch_id, 'lab', 'view')
  group by t.name, t.tat_minutes order by t.name;
$$;
grant execute on function public.lab_tat(uuid,date,date) to authenticated;
