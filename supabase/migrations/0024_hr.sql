-- P20 HR: staff, credentials with expiry, rosters, swaps, attendance, leave; expired registration blocks clinical signing.
create table public.staff (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  employee_code text not null,
  full_name text not null,
  user_id uuid references auth.users(id),
  doctor_id uuid references public.doctors(id),
  category text not null check (category in ('doctor','nurse','technician','pharmacist','admin','support')),
  designation text, department_id uuid references public.departments(id),
  phone text check (phone is null or phone ~ '^[6-9][0-9]{9}$'),
  joined_on date,
  signing_suspended boolean not null default false, suspension_note text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, employee_code)
);
create unique index staff_one_user_per_org on public.staff(org_id, user_id) where user_id is not null;
create table public.staff_credentials (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  staff_id uuid not null references public.staff(id),
  kind text not null check (kind in ('registration','licence','certification','bls','acls','other')),
  is_clinical_registration boolean not null default false,
  issuer text, number text not null,
  valid_from date, valid_until date,
  verified boolean not null default false, verified_by uuid, verified_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
select public.apply_rls('staff', 'hr');
select public.apply_rls('staff_credentials', 'hr');
create policy staff_self on public.staff for select to authenticated using (user_id = auth.uid());
create policy cred_self on public.staff_credentials for select to authenticated using (exists (select 1 from public.staff s where s.id = staff_id and s.user_id = auth.uid()));

-- ---------- clinical signing guard ----------
create or replace function public.signing_block_reason(_org uuid, _uid uuid default auth.uid()) returns text
language plpgsql stable security definer set search_path = public as $$
declare s public.staff; lastexp date;
begin
  select * into s from public.staff where org_id = _org and user_id = _uid and is_active;
  if s.id is null then return null; end if;
  if s.signing_suspended then return 'Clinical signing is suspended for you' || coalesce(': ' || s.suspension_note, ''); end if;
  if exists (select 1 from public.staff_credentials c where c.staff_id = s.id and c.is_active and c.is_clinical_registration) then
    if not exists (select 1 from public.staff_credentials c where c.staff_id = s.id and c.is_active and c.is_clinical_registration and (c.valid_until is null or c.valid_until >= public.ist_today())) then
      select max(valid_until) into lastexp from public.staff_credentials c where c.staff_id = s.id and c.is_active and c.is_clinical_registration;
      return 'Your professional registration expired on ' || to_char(lastexp, 'DD-Mon-YYYY') || '. Clinical signing is suspended until HR records a renewed registration.';
    end if;
  elsif s.category in ('doctor','nurse') then
    return 'No professional registration is on file for you. Ask HR to add it before signing.';
  end if;
  return null;
end; $$;
grant execute on function public.signing_block_reason(uuid, uuid) to authenticated;

create or replace function public.tg_signing_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare why text;
begin
  if new.status in ('signed','verified') and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    why := public.signing_block_reason(new.org_id, auth.uid());
    if why is not null then raise exception '%', why using errcode = '42501'; end if;
  end if;
  return new;
end; $$;
create trigger sign_guard before insert or update of status on public.prescriptions for each row execute function public.tg_signing_guard();
create trigger sign_guard before insert or update of status on public.encounter_notes for each row execute function public.tg_signing_guard();
create trigger sign_guard before insert or update of status on public.progress_notes for each row execute function public.tg_signing_guard();
create trigger sign_guard before insert or update of status on public.discharge_summaries for each row execute function public.tg_signing_guard();
create trigger sign_guard before insert or update of status on public.radiology_reports for each row execute function public.tg_signing_guard();
create trigger sign_guard before insert or update of status on public.lab_results for each row execute function public.tg_signing_guard();

create or replace view public.credential_alerts with (security_invoker = true) as
  select c.id, c.org_id, c.branch_id, c.staff_id, s.full_name, s.employee_code, s.category, c.kind, c.issuer, c.number, c.valid_until, c.is_clinical_registration,
    (c.valid_until - public.ist_today()) as days_left,
    case when c.valid_until < public.ist_today() then 'expired' when c.valid_until <= public.ist_today() + 60 then 'expiring' else 'ok' end as state
  from public.staff_credentials c join public.staff s on s.id = c.staff_id
  where c.is_active and s.is_active and c.valid_until is not null and c.valid_until <= public.ist_today() + 60;
grant select on public.credential_alerts to authenticated;

-- ---------- rosters ----------
create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  name text not null, starts time not null, ends time not null,
  is_active boolean not null default true,
  unique (branch_id, name)
);
create table public.roster_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  staff_id uuid not null references public.staff(id),
  duty_date date not null,
  shift_id uuid not null references public.shifts(id),
  status text not null default 'scheduled' check (status in ('scheduled','on_leave','cancelled')),
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create unique index roster_one_shift_per_day on public.roster_entries(staff_id, duty_date) where status <> 'cancelled';
select public.apply_rls('shifts', 'hr');
create policy shifts_read_all on public.shifts for select to authenticated using (public.can_read_master(org_id, branch_id));
select public.apply_rls('roster_entries', 'hr');
create policy roster_self on public.roster_entries for select to authenticated using (exists (select 1 from public.staff s where s.id = staff_id and s.user_id = auth.uid()));
create policy roster_branch_read on public.roster_entries for select to authenticated using (public.has_branch_access(org_id, branch_id));

create table public.shift_swaps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  entry_a uuid not null references public.roster_entries(id),
  entry_b uuid references public.roster_entries(id),      -- null = colleague covers without giving a shift back
  cover_staff_id uuid not null references public.staff(id),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  requested_by uuid not null default auth.uid(), requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text
);
alter table public.shift_swaps enable row level security;
create policy swap_sel on public.shift_swaps for select to authenticated using (public.has_permission(org_id, branch_id, 'hr', 'view') or requested_by = auth.uid()
  or exists (select 1 from public.staff s where s.id = cover_staff_id and s.user_id = auth.uid()));
grant select on public.shift_swaps to authenticated;
create trigger audit_swap after insert or update on public.shift_swaps for each row execute function public.tg_audit_row();

create or replace function public.request_swap(_entry_a uuid, _cover_staff uuid, _entry_b uuid, _reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.roster_entries; b public.roster_entries; sid uuid; mine boolean;
begin
  select * into a from public.roster_entries where id = _entry_a;
  select exists (select 1 from public.staff where id = a.staff_id and user_id = auth.uid()) into mine;
  if not (mine or public.has_permission(a.org_id, a.branch_id, 'hr', 'edit')) then raise exception 'You can only swap your own shifts' using errcode = '42501'; end if;
  if a.status <> 'scheduled' or a.duty_date < public.ist_today() then raise exception 'Only upcoming scheduled shifts can be swapped'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Give a reason'; end if;
  if _cover_staff = a.staff_id then raise exception 'Choose a colleague'; end if;
  if not exists (select 1 from public.staff where id = _cover_staff and org_id = a.org_id and is_active) then raise exception 'Unknown colleague'; end if;
  if _entry_b is not null then
    select * into b from public.roster_entries where id = _entry_b;
    if b.staff_id <> _cover_staff or b.status <> 'scheduled' then raise exception 'That shift does not belong to the colleague'; end if;
  end if;
  if exists (select 1 from public.shift_swaps where entry_a = _entry_a and status = 'pending') then raise exception 'A swap is already pending for this shift'; end if;
  insert into public.shift_swaps(org_id, branch_id, entry_a, entry_b, cover_staff_id, reason) values (a.org_id, a.branch_id, _entry_a, _entry_b, _cover_staff, trim(_reason)) returning id into sid;
  return sid;
end; $$;
grant execute on function public.request_swap(uuid, uuid, uuid, text) to authenticated;

create or replace function public.decide_swap(_swap uuid, _approve boolean, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shift_swaps; a public.roster_entries; b public.roster_entries;
begin
  select * into s from public.shift_swaps where id = _swap for update;
  if not public.has_permission(s.org_id, s.branch_id, 'hr', 'approve') then raise exception 'Only HR or a manager can approve swaps' using errcode = '42501'; end if;
  if s.status <> 'pending' then raise exception 'Already decided'; end if;
  if not _approve and coalesce(trim(_note), '') = '' then raise exception 'Give a reason for rejecting'; end if;
  if _approve then
    select * into a from public.roster_entries where id = s.entry_a for update;
    if a.status <> 'scheduled' then raise exception 'The shift has changed since the request'; end if;
    if s.entry_b is not null then
      select * into b from public.roster_entries where id = s.entry_b for update;
      if b.status <> 'scheduled' then raise exception 'The colleague''s shift has changed since the request'; end if;
      -- swap through cancelled placeholders so the one-shift-a-day rule is checked on the result
      update public.roster_entries set status = 'cancelled' where id in (a.id, b.id);
      insert into public.roster_entries(org_id, branch_id, staff_id, duty_date, shift_id) values (a.org_id, a.branch_id, b.staff_id, a.duty_date, a.shift_id), (b.org_id, b.branch_id, a.staff_id, b.duty_date, b.shift_id);
    else
      update public.roster_entries set status = 'cancelled' where id = a.id;
      insert into public.roster_entries(org_id, branch_id, staff_id, duty_date, shift_id) values (a.org_id, a.branch_id, s.cover_staff_id, a.duty_date, a.shift_id);
    end if;
  end if;
  update public.shift_swaps set status = case when _approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(_note), '') where id = _swap;
exception when unique_violation then
  raise exception 'The colleague already has a shift that day';
end; $$;
grant execute on function public.decide_swap(uuid, boolean, text) to authenticated;

-- ---------- attendance ----------
create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  staff_id uuid not null references public.staff(id),
  att_date date not null,
  in_time time, out_time time,
  status text not null default 'present' check (status in ('present','absent','half_day','leave')),
  source text not null default 'import' check (source in ('import','manual')),
  imported_by uuid default auth.uid(), imported_at timestamptz not null default now(),
  unique (staff_id, att_date)
);
alter table public.attendance enable row level security;
create policy att_sel on public.attendance for select to authenticated using (public.has_permission(org_id, branch_id, 'hr', 'view') or exists (select 1 from public.staff s where s.id = staff_id and s.user_id = auth.uid()));
grant select on public.attendance to authenticated;
create trigger audit_att after insert or update on public.attendance for each row execute function public.tg_audit_row();

-- rows: [{employee_code, date (YYYY-MM-DD), in (HH:MM), out (HH:MM), status}]
create or replace function public.import_attendance(_branch uuid, _rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare org uuid; r jsonb; sid uuid; ok int := 0; bad jsonb := '[]'; n int := 0; d date;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'hr', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  for r in select * from jsonb_array_elements(coalesce(_rows, '[]')) loop
    n := n + 1;
    select id into sid from public.staff where org_id = org and employee_code = trim(r->>'employee_code') and is_active;
    if sid is null then bad := bad || jsonb_build_object('row', n, 'error', 'Unknown employee code ' || coalesce(r->>'employee_code', '')); continue; end if;
    begin
      d := (r->>'date')::date;
      if d > public.ist_today() then raise exception 'future'; end if;
      insert into public.attendance(org_id, branch_id, staff_id, att_date, in_time, out_time, status, source)
      values (org, _branch, sid, d, nullif(r->>'in', '')::time, nullif(r->>'out', '')::time, coalesce(nullif(r->>'status', ''), 'present'), 'import')
      on conflict (staff_id, att_date) do update set in_time = excluded.in_time, out_time = excluded.out_time, status = excluded.status, imported_by = auth.uid(), imported_at = now();
      ok := ok + 1;
    exception when others then
      bad := bad || jsonb_build_object('row', n, 'error', 'Check date, times and status');
    end;
  end loop;
  return jsonb_build_object('imported', ok, 'errors', bad);
end; $$;
grant execute on function public.import_attendance(uuid, jsonb) to authenticated;

-- ---------- leave ----------
create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  staff_id uuid not null references public.staff(id),
  leave_type text not null check (leave_type in ('casual','sick','earned','maternity','paternity','unpaid','other')),
  from_date date not null, to_date date not null, reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  requested_by uuid not null default auth.uid(), requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text,
  check (to_date >= from_date)
);
alter table public.leave_requests enable row level security;
create policy leave_sel on public.leave_requests for select to authenticated using (public.has_permission(org_id, branch_id, 'hr', 'view') or exists (select 1 from public.staff s where s.id = staff_id and s.user_id = auth.uid()));
grant select on public.leave_requests to authenticated;
create trigger audit_leave after insert or update on public.leave_requests for each row execute function public.tg_audit_row();

create or replace function public.request_leave(_staff uuid, _type text, _from date, _to date, _reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare s public.staff; lid uuid;
begin
  select * into s from public.staff where id = _staff;
  if not (s.user_id = auth.uid() or public.has_permission(s.org_id, s.branch_id, 'hr', 'create')) then raise exception 'not allowed' using errcode = '42501'; end if;
  if _to < _from then raise exception 'End date is before start date'; end if;
  if exists (select 1 from public.leave_requests where staff_id = _staff and status in ('pending','approved') and daterange(from_date, to_date, '[]') && daterange(_from, _to, '[]')) then raise exception 'Leave already requested for some of these dates'; end if;
  insert into public.leave_requests(org_id, branch_id, staff_id, leave_type, from_date, to_date, reason) values (s.org_id, s.branch_id, _staff, _type, _from, _to, nullif(trim(_reason), '')) returning id into lid;
  return lid;
end; $$;
grant execute on function public.request_leave(uuid, text, date, date, text) to authenticated;

-- approving leave marks rostered shifts in that period as on leave, so the gap is visible on the roster
create or replace function public.decide_leave(_leave uuid, _approve boolean, _note text) returns int
language plpgsql security definer set search_path = public as $$
declare l public.leave_requests; n int := 0;
begin
  select * into l from public.leave_requests where id = _leave for update;
  if not public.has_permission(l.org_id, l.branch_id, 'hr', 'approve') then raise exception 'Only HR or a manager can decide leave' using errcode = '42501'; end if;
  if l.status <> 'pending' then raise exception 'Already decided'; end if;
  if l.requested_by = auth.uid() and not public.is_org_admin(l.org_id) then raise exception 'You cannot approve your own leave'; end if;
  if not _approve and coalesce(trim(_note), '') = '' then raise exception 'Give a reason for rejecting'; end if;
  update public.leave_requests set status = case when _approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(_note), '') where id = _leave;
  if _approve then
    update public.roster_entries set status = 'on_leave' where staff_id = l.staff_id and status = 'scheduled' and duty_date between l.from_date and l.to_date;
    get diagnostics n = row_count;
  end if;
  return n;
end; $$;
grant execute on function public.decide_leave(uuid, boolean, text) to authenticated;

-- ---------- invented demo data ----------
insert into public.shifts(org_id, branch_id, name, starts, ends) select b.org_id, b.id, x.n, x.s::time, x.e::time from public.branches b,
  (values ('Morning','08:00','14:00'),('Evening','14:00','20:00'),('Night','20:00','08:00')) x(n, s, e) on conflict (branch_id, name) do nothing;
insert into public.staff(org_id, branch_id, employee_code, full_name, doctor_id, category, designation, department_id, joined_on)
select d.org_id, coalesce(d.branch_id, (select id from public.branches b where b.org_id = d.org_id order by code limit 1)),
       'DOC-' || substr(md5(d.id::text), 1, 5), d.name, d.id, 'doctor', coalesce(d.specialty, 'Consultant'), d.department_id, public.ist_today() - 400
from public.doctors d where not exists (select 1 from public.staff s where s.doctor_id = d.id);
insert into public.staff_credentials(org_id, branch_id, staff_id, kind, is_clinical_registration, issuer, number, valid_from, valid_until, verified)
select s.org_id, s.branch_id, s.id, 'registration', true, coalesce(d.council, 'State Medical Council'), d.registration_no, public.ist_today() - 1500,
       public.ist_today() + (case when row_number() over (partition by s.org_id order by s.employee_code) = 1 then 30 else 700 end), true
from public.staff s join public.doctors d on d.id = s.doctor_id
where not exists (select 1 from public.staff_credentials c where c.staff_id = s.id);
insert into public.staff(org_id, branch_id, employee_code, full_name, category, designation, joined_on)
select b.org_id, b.id, b.code || x.c, x.n, x.cat, x.des, public.ist_today() - 200 from public.branches b,
  (values ('-N001','Demo Nurse Asha','nurse','Staff nurse'),('-N002','Demo Nurse Joseph','nurse','Staff nurse'),('-T001','Demo Technician Ravi','technician','Lab technician')) x(c, n, cat, des)
on conflict (org_id, employee_code) do nothing;
insert into public.staff_credentials(org_id, branch_id, staff_id, kind, is_clinical_registration, issuer, number, valid_from, valid_until, verified)
select s.org_id, s.branch_id, s.id, 'registration', true, 'State Nursing Council (demo)', 'DEMO-RN-' || s.employee_code, public.ist_today() - 1800,
  case when s.employee_code like '%-N002' then public.ist_today() - 5 else public.ist_today() + 900 end, true
from public.staff s where s.category = 'nurse' and not exists (select 1 from public.staff_credentials c where c.staff_id = s.id);
