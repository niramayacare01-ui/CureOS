-- P01 Foundation and multi-tenancy
-- platform > organisation > branch > department

create extension if not exists pgcrypto;

create table public.organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  legal_name text,
  gstin text,
  city text,
  state text,
  phone text,
  email text,
  is_demo boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  name text not null,
  code text not null,
  address text,
  city text,
  state text,
  pincode text,
  phone text,
  bed_count int,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, code)
);
create unique index branches_id_org on public.branches(id, org_id);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null,
  name text not null,
  kind text not null default 'clinical' check (kind in ('clinical','diagnostic','support','administrative')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (branch_id, org_id) references public.branches(id, org_id),
  unique (branch_id, name)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null,
  phone text,
  created_at timestamptz not null default now()
);

-- platform super admins (kept apart from profiles)
create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- membership of a user in an org; branch_id null = all branches of the org
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid not null references public.organisations(id),
  branch_id uuid,
  is_org_admin boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  foreign key (branch_id, org_id) references public.branches(id, org_id)
);
create unique index memberships_unique on public.memberships(user_id, org_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index memberships_user on public.memberships(user_id) where is_active;

-- ---------- helper functions (security definer, avoid RLS recursion) ----------
create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

create or replace function public.is_org_member(_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships m
    where m.user_id = auth.uid() and m.org_id = _org and m.is_active);
$$;

create or replace function public.is_org_admin(_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships m
    where m.user_id = auth.uid() and m.org_id = _org and m.is_active and m.is_org_admin);
$$;

create or replace function public.has_branch_access(_org uuid, _branch uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships m
    where m.user_id = auth.uid() and m.org_id = _org and m.is_active
      and (m.branch_id is null or m.branch_id = _branch));
$$;

revoke all on function public.is_platform_admin() from public, anon;
revoke all on function public.is_org_member(uuid) from public, anon;
revoke all on function public.is_org_admin(uuid) from public, anon;
revoke all on function public.has_branch_access(uuid, uuid) from public, anon;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.is_org_admin(uuid) to authenticated;
grant execute on function public.has_branch_access(uuid, uuid) to authenticated;

-- ---------- RLS ----------
alter table public.organisations enable row level security;
alter table public.branches enable row level security;
alter table public.departments enable row level security;
alter table public.profiles enable row level security;
alter table public.platform_admins enable row level security;
alter table public.memberships enable row level security;

-- organisations
create policy org_select on public.organisations for select to authenticated
  using (public.is_platform_admin() or public.is_org_member(id));
create policy org_update on public.organisations for update to authenticated
  using (public.is_platform_admin() or public.is_org_admin(id))
  with check (public.is_platform_admin() or public.is_org_admin(id));
-- inserts happen only through the onboarding server function (service role)

-- branches
create policy branch_select on public.branches for select to authenticated
  using (public.is_platform_admin() or public.has_branch_access(org_id, id));
create policy branch_insert on public.branches for insert to authenticated
  with check (public.is_platform_admin() or public.is_org_admin(org_id));
create policy branch_update on public.branches for update to authenticated
  using (public.is_platform_admin() or public.is_org_admin(org_id))
  with check (public.is_platform_admin() or public.is_org_admin(org_id));

-- departments
create policy dept_select on public.departments for select to authenticated
  using (public.is_platform_admin() or public.has_branch_access(org_id, branch_id));
create policy dept_insert on public.departments for insert to authenticated
  with check (public.is_platform_admin() or public.is_org_admin(org_id));
create policy dept_update on public.departments for update to authenticated
  using (public.is_platform_admin() or public.is_org_admin(org_id))
  with check (public.is_platform_admin() or public.is_org_admin(org_id));

-- profiles: self, platform admin, or admins of an org the user belongs to
create policy profile_select on public.profiles for select to authenticated
  using (
    id = auth.uid() or public.is_platform_admin()
    or exists (select 1 from public.memberships m where m.user_id = profiles.id and public.is_org_admin(m.org_id))
  );
create policy profile_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- platform_admins: a user can see only their own row
create policy pa_select on public.platform_admins for select to authenticated
  using (user_id = auth.uid());

-- memberships
create policy mem_select on public.memberships for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin() or public.is_org_admin(org_id));
create policy mem_update on public.memberships for update to authenticated
  using (public.is_platform_admin() or public.is_org_admin(org_id))
  with check (public.is_platform_admin() or public.is_org_admin(org_id));
-- inserts happen only through the invite server function (service role)

-- no deletes anywhere: deactivate instead (no delete policies are created)

-- ---------- profile auto-create ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end; $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- grants ----------
revoke all on all tables in schema public from anon;
grant select, insert, update on public.organisations, public.branches, public.departments, public.profiles, public.memberships to authenticated;
grant select on public.platform_admins to authenticated;
