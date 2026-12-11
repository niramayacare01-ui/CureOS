-- P03 Masters and settings (per branch). Tariffs are versioned with effective dates.

-- ---------- shared helpers ----------
create or replace function public.ist_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create or replace function public.branch_in_org(_branch uuid, _org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select _branch is null or exists (select 1 from public.branches where id = _branch and org_id = _org);
$$;
grant execute on function public.branch_in_org(uuid,uuid) to authenticated;

-- readable by members who can access the row's branch (or any branch for org-wide rows)
create or replace function public.can_read_master(_org uuid, _branch uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_platform_admin() or (public.is_org_member(_org) and (_branch is null or public.has_branch_access(_org, _branch)));
$$;
grant execute on function public.can_read_master(uuid,uuid) to authenticated;

-- standard module policies: view/create/edit per module, no delete (records are never hard deleted)
create or replace function public.apply_rls(_t text, _module text, _org_wide_read boolean default false, _writable boolean default true) returns void
language plpgsql as $$
begin
  execute format('alter table public.%I enable row level security', _t);
  execute format('create policy %I on public.%I for select to authenticated using (public.has_permission(org_id, %s, %L, ''view''))',
                 _t||'_sel', _t, case when _org_wide_read then 'null' else 'branch_id' end, _module);
  if _writable then
    execute format('create policy %I on public.%I for insert to authenticated with check (public.has_permission(org_id, branch_id, %L, ''create'') and public.branch_in_org(branch_id, org_id))', _t||'_ins', _t, _module);
    execute format('create policy %I on public.%I for update to authenticated using (public.has_permission(org_id, branch_id, %L, ''edit'')) with check (public.has_permission(org_id, branch_id, %L, ''edit'') and public.branch_in_org(branch_id, org_id))', _t||'_upd', _t, _module, _module);
    execute format('grant select, insert, update on public.%I to authenticated', _t);
  else
    execute format('grant select on public.%I to authenticated', _t);
  end if;
  execute format('create trigger %I after insert or update on public.%I for each row execute function public.tg_audit_row()', 'audit_'||_t, _t);
end; $$;

-- masters: readable by branch members, written by admins with admin.edit
create or replace function public.apply_master_rls(_t text) returns void
language plpgsql as $$
begin
  execute format('alter table public.%I enable row level security', _t);
  execute format('create policy %I on public.%I for select to authenticated using (public.can_read_master(org_id, branch_id))', _t||'_sel', _t);
  execute format('create policy %I on public.%I for insert to authenticated with check (public.has_permission(org_id, branch_id, ''admin'', ''edit'') and public.branch_in_org(branch_id, org_id))', _t||'_ins', _t);
  execute format('create policy %I on public.%I for update to authenticated using (public.has_permission(org_id, branch_id, ''admin'', ''edit'')) with check (public.has_permission(org_id, branch_id, ''admin'', ''edit'') and public.branch_in_org(branch_id, org_id))', _t||'_upd', _t);
  execute format('grant select, insert, update on public.%I to authenticated', _t);
  execute format('create trigger %I after insert or update on public.%I for each row execute function public.tg_audit_row()', 'audit_'||_t, _t);
end; $$;

-- ---------- doctors and schedules ----------
create table public.doctors (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  department_id uuid references public.departments(id),
  user_id uuid references auth.users(id),
  name text not null,
  qualification text,
  registration_no text not null,
  council text,
  specialty text,
  consult_service_id uuid,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, registration_no)
);
create table public.doctor_schedules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  doctor_id uuid not null references public.doctors(id),
  weekday int not null check (weekday between 0 and 6),   -- 0 = Sunday
  start_time time not null,
  end_time time not null check (end_time > start_time),
  slot_minutes int not null default 15 check (slot_minutes between 5 and 120),
  room text,
  is_active boolean not null default true
);

-- ---------- rooms, wards, beds ----------
create table public.room_classes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  name text not null, code text not null,
  is_active boolean not null default true,
  unique (org_id, code)
);
create table public.wards (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  name text not null, floor text,
  room_class_id uuid references public.room_classes(id),
  is_active boolean not null default true,
  unique (branch_id, name)
);
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  ward_id uuid not null references public.wards(id),
  name text not null,
  is_active boolean not null default true,
  unique (ward_id, name)
);
create table public.beds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  ward_id uuid not null references public.wards(id),
  room_id uuid references public.rooms(id),
  code text not null,
  status text not null default 'vacant' check (status in ('vacant','occupied','cleaning','blocked')),
  is_active boolean not null default true,
  unique (branch_id, code)
);

-- ---------- tax, services, tariffs ----------
create table public.gst_rates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  name text not null,
  rate_bp int not null check (rate_bp between 0 and 10000),   -- basis points: 1800 = 18%
  hsn_sac text,
  is_active boolean not null default true
);
create table public.services (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  code text not null,
  name text not null,
  kind text not null check (kind in ('consultation','lab','radiology','procedure','room','pharmacy','package','other')),
  department_id uuid references public.departments(id),
  gst_rate_id uuid references public.gst_rates(id),
  is_active boolean not null default true,
  unique (org_id, code)
);
alter table public.doctors add constraint doctors_consult_fk foreign key (consult_service_id) references public.services(id);

create table public.tariffs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  service_id uuid not null references public.services(id),
  patient_category text not null check (patient_category in ('cash','insurance','scheme','corporate')),
  room_class_id uuid references public.room_classes(id),
  price_paise bigint not null check (price_paise >= 0),
  effective_from date not null,
  effective_to date,
  version int not null default 1,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index tariffs_lookup on public.tariffs(service_id, patient_category, effective_from desc);

-- a new tariff closes the previous open version; prices and dates of a version never change
create or replace function public.tg_tariff_version() returns trigger
language plpgsql security definer set search_path = public as $$
declare prev record;
begin
  if tg_op = 'UPDATE' then
    if new.price_paise <> old.price_paise or new.effective_from <> old.effective_from or new.service_id <> old.service_id
       or new.patient_category <> old.patient_category or new.room_class_id is distinct from old.room_class_id then
      raise exception 'Tariffs are versioned: add a new version instead of editing' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.effective_to is not null then
    if exists (select 1 from public.tariffs x where x.service_id = new.service_id and x.patient_category = new.patient_category
               and x.room_class_id is not distinct from new.room_class_id and x.branch_id is not distinct from new.branch_id
               and x.effective_from <= new.effective_to and coalesce(x.effective_to, 'infinity'::date) >= new.effective_from) then
      raise exception 'This period overlaps an existing tariff version';
    end if;
    return new;
  end if;
  select * into prev from public.tariffs
   where service_id = new.service_id and patient_category = new.patient_category
     and room_class_id is not distinct from new.room_class_id and branch_id is not distinct from new.branch_id
     and effective_to is null and id <> new.id
   order by effective_from desc limit 1;
  if prev.id is not null then
    if new.effective_from <= prev.effective_from then
      raise exception 'New version must start after %', to_char(prev.effective_from, 'DD-Mon-YYYY');
    end if;
    update public.tariffs set effective_to = new.effective_from - 1 where id = prev.id;
    new.version := prev.version + 1;
  end if;
  return new;
end; $$;
create trigger tariff_version before insert or update on public.tariffs for each row execute function public.tg_tariff_version();

-- price on a date: branch-specific beats org-wide; falls back to cash
create or replace function public.tariff_lookup(_service uuid, _branch uuid, _category text, _room_class uuid, _on date)
returns table(tariff_id uuid, price_paise bigint)
language sql stable security definer set search_path = public as $$
  select t.id, t.price_paise from public.tariffs t
  where t.service_id = _service and t.effective_from <= _on and (t.effective_to is null or t.effective_to >= _on)
    and (t.branch_id is null or t.branch_id = _branch)
    and t.patient_category in (_category, 'cash')
    and (t.room_class_id is null or t.room_class_id = _room_class)
  order by (t.patient_category = _category) desc, (t.room_class_id is not distinct from _room_class) desc, (t.branch_id is not null) desc
  limit 1;
$$;
grant execute on function public.tariff_lookup(uuid,uuid,text,uuid,date) to authenticated;

-- ---------- discount limits per role ----------
create table public.discount_limits (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  role_id uuid not null references public.roles(id),
  max_percent_bp int not null default 0 check (max_percent_bp between 0 and 10000),
  max_amount_paise bigint not null default 0,
  is_active boolean not null default true,
  unique (org_id, role_id)
);

-- ---------- print headers ----------
create table public.print_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null unique references public.branches(id),
  title text not null,
  address text, phone text, email text, gstin text, registration text,
  footer text,
  updated_at timestamptz not null default now()
);

-- ---------- number series ----------
create table public.number_series (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  kind text not null check (kind in ('uhid','visit','admission','bill','receipt','credit_note','rx','lab','sale','po','grn')),
  prefix text not null default '',     -- tokens: {BR} branch code, {YYYY}, {YY}
  pad int not null default 6 check (pad between 1 and 12),
  next_value bigint not null default 1,
  reset text not null default 'never' check (reset in ('never','yearly')),
  period text,
  unique (branch_id, kind)
);

create or replace function public.next_number(_org uuid, _branch uuid, _kind text) returns text
language plpgsql security definer set search_path = public as $$
declare s public.number_series; yr text := to_char(public.ist_today(), 'YYYY'); bcode text; v bigint; p text;
begin
  select b.code into bcode from public.branches b where b.id = _branch and b.org_id = _org;
  if bcode is null then raise exception 'Unknown branch'; end if;
  insert into public.number_series(org_id, branch_id, kind, prefix)
  values (_org, _branch, _kind, '{BR}-' || upper(case _kind when 'uhid' then '' else _kind || '-' end))
  on conflict (branch_id, kind) do nothing;
  select * into s from public.number_series where branch_id = _branch and kind = _kind for update;
  if s.reset = 'yearly' and s.period is distinct from yr then
    s.next_value := 1;
  end if;
  v := s.next_value;
  update public.number_series set next_value = v + 1, period = yr where id = s.id;
  p := replace(replace(replace(s.prefix, '{BR}', bcode), '{YYYY}', yr), '{YY}', right(yr, 2));
  return p || lpad(v::text, s.pad, '0');
end; $$;
revoke all on function public.next_number(uuid,uuid,text) from public, anon, authenticated;

-- ---------- RLS and audit ----------
select public.apply_master_rls(t) from unnest(array['doctors','doctor_schedules','room_classes','wards','rooms','beds','gst_rates',
  'services','tariffs','discount_limits','print_settings','number_series']) t;

-- new branches get default number series
create or replace function public.tg_branch_series() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.number_series(org_id, branch_id, kind, prefix)
  select new.org_id, new.id, k, '{BR}-' || case k when 'uhid' then '' else upper(k) || '-' end
  from unnest(array['uhid','visit','admission','bill','receipt','credit_note','rx','lab','sale','po','grn']) k
  on conflict do nothing;
  insert into public.print_settings(org_id, branch_id, title) values (new.org_id, new.id, new.name) on conflict do nothing;
  return new;
end; $$;
create trigger branch_series after insert on public.branches for each row execute function public.tg_branch_series();
insert into public.number_series(org_id, branch_id, kind, prefix)
select b.org_id, b.id, k, '{BR}-' || case k when 'uhid' then '' else upper(k) || '-' end
from public.branches b cross join unnest(array['uhid','visit','admission','bill','receipt','credit_note','rx','lab','sale','po','grn']) k
on conflict do nothing;
update public.number_series set reset = 'yearly', prefix = prefix || '{YY}-' where kind in ('bill','receipt','credit_note','sale');
insert into public.print_settings(org_id, branch_id, title, address, phone)
select b.org_id, b.id, o.name, b.city || ', ' || coalesce(b.state,''), o.phone from public.branches b join public.organisations o on o.id = b.org_id
on conflict do nothing;
