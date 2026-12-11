-- P05 Appointments, tokens and queue. Double booking is prevented by a unique index.

create table public.doctor_leaves (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  doctor_id uuid not null references public.doctors(id),
  from_date date not null, to_date date not null check (to_date >= from_date),
  reason text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.visits (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  doctor_id uuid references public.doctors(id),
  visit_no text not null,
  visit_type text not null default 'opd' check (visit_type in ('opd','emergency','ipd')),
  visit_date date not null default public.ist_today(),
  status text not null default 'open' check (status in ('open','closed','cancelled')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (org_id, visit_no)
);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  doctor_id uuid not null references public.doctors(id),
  appt_date date not null,
  slot_start time,                       -- null for walk-ins
  kind text not null default 'scheduled' check (kind in ('scheduled','walk_in','follow_up')),
  status text not null default 'booked' check (status in ('booked','checked_in','in_consult','completed','cancelled','no_show')),
  cancel_reason text,
  rescheduled_from uuid references public.appointments(id),
  token_no int,
  visit_id uuid references public.visits(id),
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  checked_in_at timestamptz, called_at timestamptz, completed_at timestamptz,
  check (kind = 'walk_in' or slot_start is not null),
  check (status <> 'cancelled' or cancel_reason is not null)
);
-- one live booking per doctor slot, enforced by the database
create unique index appt_no_double_booking on public.appointments(doctor_id, appt_date, slot_start)
  where status not in ('cancelled','no_show') and slot_start is not null;
create unique index appt_token_unique on public.appointments(doctor_id, appt_date, token_no) where token_no is not null;
create index appt_day on public.appointments(branch_id, appt_date);

create or replace function public.tg_appt_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.appt_date <> old.appt_date or new.slot_start is distinct from old.slot_start then
    if exists (select 1 from public.doctor_leaves l where l.doctor_id = new.doctor_id and l.is_active and new.appt_date between l.from_date and l.to_date) then
      raise exception 'Doctor is on leave on that date';
    end if;
    if not exists (select 1 from public.doctors d where d.id = new.doctor_id and d.org_id = new.org_id and d.is_active) then
      raise exception 'Unknown doctor';
    end if;
    if not exists (select 1 from public.patients p where p.id = new.patient_id and p.org_id = new.org_id and p.status = 'active') then
      raise exception 'Unknown or merged patient';
    end if;
  end if;
  if tg_op = 'UPDATE' and old.status in ('completed','cancelled','no_show') and new.status <> old.status then
    raise exception 'This appointment is already closed';
  end if;
  return new;
end; $$;
create trigger appt_check before insert or update on public.appointments for each row execute function public.tg_appt_check();

create table public.queue_displays (
  id uuid primary key default gen_random_uuid(),      -- the unguessable id is the display key
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  label text not null,
  doctor_ids uuid[],
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

select public.apply_rls('appointments', 'appointments');
select public.apply_rls('doctor_leaves', 'appointments');
select public.apply_rls('queue_displays', 'appointments');
-- visits: readable by anyone working with the patient's encounter at this branch
alter table public.visits enable row level security;
create policy visits_sel on public.visits for select to authenticated using (
  public.has_permission(org_id, branch_id, 'appointments', 'view') or public.has_permission(org_id, branch_id, 'opd_emr', 'view')
  or public.has_permission(org_id, branch_id, 'billing', 'view') or public.has_permission(org_id, branch_id, 'nursing', 'view')
  or public.has_permission(org_id, branch_id, 'lab', 'view') or public.has_permission(org_id, branch_id, 'pharmacy', 'view'));
grant select on public.visits to authenticated;
create trigger audit_visits after insert or update on public.visits for each row execute function public.tg_audit_row();

-- check-in: issue the day's next token for the doctor and open a visit
create or replace function public.check_in(_appt uuid) returns int
language plpgsql security definer set search_path = public as $$
declare a public.appointments; t int; v uuid;
begin
  select * into a from public.appointments where id = _appt for update;
  if a.id is null then raise exception 'Appointment not found'; end if;
  if not public.has_permission(a.org_id, a.branch_id, 'appointments', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if a.status <> 'booked' then raise exception 'Only booked appointments can be checked in'; end if;
  if a.appt_date <> public.ist_today() then raise exception 'Check-in is only for today''s appointments'; end if;
  perform pg_advisory_xact_lock(hashtext(a.doctor_id::text || a.appt_date::text));
  select coalesce(max(token_no), 0) + 1 into t from public.appointments where doctor_id = a.doctor_id and appt_date = a.appt_date;
  insert into public.visits(org_id, branch_id, patient_id, doctor_id, visit_no, visit_type)
  values (a.org_id, a.branch_id, a.patient_id, a.doctor_id, public.next_number(a.org_id, a.branch_id, 'visit'), 'opd') returning id into v;
  update public.appointments set status = 'checked_in', token_no = t, visit_id = v, checked_in_at = now() where id = _appt;
  return t;
end; $$;
grant execute on function public.check_in(uuid) to authenticated;

-- walk-in: book and check in at once
create or replace function public.walk_in(_patient uuid, _doctor uuid) returns int
language plpgsql security definer set search_path = public as $$
declare d public.doctors; br uuid; nid uuid;
begin
  select * into d from public.doctors where id = _doctor;
  br := coalesce(d.branch_id, (select branch_id from public.patients where id = _patient));
  if not public.has_permission(d.org_id, br, 'appointments', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.appointments(org_id, branch_id, patient_id, doctor_id, appt_date, kind)
  values (d.org_id, br, _patient, _doctor, public.ist_today(), 'walk_in') returning appointments.id into nid;
  return public.check_in(nid);
end; $$;
grant execute on function public.walk_in(uuid, uuid) to authenticated;

create or replace function public.reschedule_appointment(_appt uuid, _date date, _slot time) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.appointments; nid uuid;
begin
  select * into a from public.appointments where id = _appt for update;
  if not public.has_permission(a.org_id, a.branch_id, 'appointments', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if a.status <> 'booked' then raise exception 'Only booked appointments can be rescheduled'; end if;
  update public.appointments set status = 'cancelled', cancel_reason = 'Rescheduled' where id = _appt;
  insert into public.appointments(org_id, branch_id, patient_id, doctor_id, appt_date, slot_start, kind, rescheduled_from, notes)
  values (a.org_id, a.branch_id, a.patient_id, a.doctor_id, _date, _slot, a.kind, a.id, a.notes) returning id into nid;
  return nid;
end; $$;
grant execute on function public.reschedule_appointment(uuid, date, time) to authenticated;

-- waiting-room screen: token numbers only, no patient details, no login
create or replace function public.queue_display(_display uuid)
returns table(label text, doctor text, room text, now_serving int, waiting int[])
language sql stable security definer set search_path = public as $$
  select q.label, d.name, (select s.room from public.doctor_schedules s where s.doctor_id = d.id and s.is_active and s.weekday = extract(dow from public.ist_today())::int limit 1),
    (select max(a.token_no) from public.appointments a where a.doctor_id = d.id and a.appt_date = public.ist_today() and a.status in ('in_consult')),
    (select array_agg(a.token_no order by a.token_no) from public.appointments a where a.doctor_id = d.id and a.appt_date = public.ist_today() and a.status = 'checked_in')
  from public.queue_displays q
  join public.doctors d on d.org_id = q.org_id and d.is_active and (d.branch_id = q.branch_id or d.branch_id is null)
    and (q.doctor_ids is null or d.id = any(q.doctor_ids))
  where q.id = _display and q.is_active
  order by d.name;
$$;
grant execute on function public.queue_display(uuid) to anon, authenticated;
