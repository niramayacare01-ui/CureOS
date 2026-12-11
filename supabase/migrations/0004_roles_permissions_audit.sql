-- P02 Roles, permissions, audit
-- Roles live in their own tables (never on profiles) and are enforced by has_permission() in policies.

create table public.modules (
  key text primary key,
  name text not null,
  sort int not null
);
insert into public.modules(key, name, sort) values
 ('admin','Administration',1),('registration','Patient registration',2),('appointments','Appointments & queue',3),
 ('opd_emr','Clinical notes (EMR)',4),('prescriptions','Prescriptions',5),('nursing','Nursing',6),
 ('lab','Laboratory',7),('radiology','Radiology',8),('pharmacy','Pharmacy',9),('billing','Billing',10),
 ('insurance','Insurance desk',11),('inventory','Inventory & stores',12),('hr','HR & rosters',13),
 ('medical_records','Medical records',14),('quality','Quality',15),('mis','Reports & MIS',16),('audit','Audit log',17);
alter table public.modules enable row level security;
create policy modules_read on public.modules for select to authenticated using (true);
grant select on public.modules to authenticated;

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  key text not null,
  name text not null,
  description text,
  is_system boolean not null default false,
  is_active boolean not null default true,
  cloned_from uuid references public.roles(id),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  unique (org_id, key)
);
create unique index roles_id_org on public.roles(id, org_id);

create table public.role_permissions (
  role_id uuid not null,
  org_id uuid not null,
  module text not null references public.modules(key),
  action text not null check (action in ('view','create','edit','approve','export','print')),
  primary key (role_id, module, action),
  foreign key (role_id, org_id) references public.roles(id, org_id)
);

-- a user's role in an org; branch_id null = all branches
create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid not null references public.organisations(id),
  branch_id uuid,
  role_id uuid not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  foreign key (role_id, org_id) references public.roles(id, org_id),
  foreign key (branch_id, org_id) references public.branches(id, org_id)
);
create unique index user_roles_unique on public.user_roles(user_id, role_id, coalesce(branch_id,'00000000-0000-0000-0000-000000000000'::uuid));
create index user_roles_user on public.user_roles(user_id) where is_active;

-- ---------- permission check (used by every module policy from now on) ----------
create or replace function public.has_permission(_org uuid, _branch uuid, _module text, _action text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_org_admin(_org) or exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id and r.is_active
    join public.role_permissions rp on rp.role_id = r.id and rp.module = _module and rp.action = _action
    join public.memberships m on m.user_id = ur.user_id and m.org_id = ur.org_id and m.is_active
    where ur.user_id = auth.uid() and ur.org_id = _org and ur.is_active
      and (ur.branch_id is null or _branch is null or ur.branch_id = _branch)
      and (m.branch_id is null or _branch is null or m.branch_id = _branch)
  );
$$;

-- the current user's permissions for one branch (drives the role home page)
create or replace function public.my_permissions(_org uuid, _branch uuid)
returns table(module text, action text)
language sql stable security definer set search_path = public as $$
  select m.key, a.action from public.modules m
  cross join (values ('view'),('create'),('edit'),('approve'),('export'),('print')) a(action)
  where public.is_org_admin(_org)
  union
  select rp.module, rp.action from public.user_roles ur
    join public.roles r on r.id = ur.role_id and r.is_active
    join public.role_permissions rp on rp.role_id = r.id
    join public.memberships mm on mm.user_id = ur.user_id and mm.org_id = ur.org_id and mm.is_active
  where ur.user_id = auth.uid() and ur.org_id = _org and ur.is_active
    and (ur.branch_id is null or ur.branch_id = _branch)
    and (mm.branch_id is null or mm.branch_id = _branch);
$$;

create or replace function public.my_roles(_org uuid, _branch uuid)
returns table(role_id uuid, key text, name text)
language sql stable security definer set search_path = public as $$
  select distinct r.id, r.key, r.name from public.user_roles ur join public.roles r on r.id = ur.role_id and r.is_active
  where ur.user_id = auth.uid() and ur.org_id = _org and ur.is_active and (ur.branch_id is null or ur.branch_id = _branch);
$$;

revoke all on function public.has_permission(uuid,uuid,text,text) from public, anon;
revoke all on function public.my_permissions(uuid,uuid) from public, anon;
revoke all on function public.my_roles(uuid,uuid) from public, anon;
grant execute on function public.has_permission(uuid,uuid,text,text) to authenticated;
grant execute on function public.my_permissions(uuid,uuid) to authenticated;
grant execute on function public.my_roles(uuid,uuid) to authenticated;

-- ---------- RLS ----------
alter table public.roles enable row level security;
alter table public.role_permissions enable row level security;
alter table public.user_roles enable row level security;

create policy roles_select on public.roles for select to authenticated
  using (public.is_platform_admin() or public.is_org_member(org_id));
create policy roles_insert on public.roles for insert to authenticated
  with check (public.has_permission(org_id, null, 'admin', 'create') and not is_system);
create policy roles_update on public.roles for update to authenticated
  using (public.has_permission(org_id, null, 'admin', 'edit'))
  with check (public.has_permission(org_id, null, 'admin', 'edit'));

create policy rp_select on public.role_permissions for select to authenticated
  using (public.is_platform_admin() or public.is_org_member(org_id));
-- system roles are read-only templates: clone them to customise
create policy rp_insert on public.role_permissions for insert to authenticated
  with check (public.has_permission(org_id, null, 'admin', 'edit')
    and not exists (select 1 from public.roles r where r.id = role_id and r.is_system));
create policy rp_delete on public.role_permissions for delete to authenticated
  using (public.has_permission(org_id, null, 'admin', 'edit')
    and not exists (select 1 from public.roles r where r.id = role_id and r.is_system));

create policy ur_select on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin() or public.has_permission(org_id, null, 'admin', 'view'));
create policy ur_insert on public.user_roles for insert to authenticated
  with check (public.has_permission(org_id, null, 'admin', 'edit')
    and exists (select 1 from public.memberships m where m.user_id = user_roles.user_id and m.org_id = user_roles.org_id));
create policy ur_update on public.user_roles for update to authenticated
  using (public.has_permission(org_id, null, 'admin', 'edit'))
  with check (public.has_permission(org_id, null, 'admin', 'edit'));

grant select, insert, update on public.roles, public.user_roles to authenticated;
grant select, insert, delete on public.role_permissions to authenticated;  -- permission grants are toggles, not records

-- ---------- default roles ----------
create or replace function public.seed_default_roles(_org uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  d jsonb := '{
   "org_admin":        ["Org admin", "Full access to the whole organisation", {"*":"view,create,edit,approve,export,print"}],
   "branch_admin":     ["Branch admin", "Runs one branch: views users, approves and reports", {"admin":"view","registration":"view,edit","appointments":"view,edit","billing":"view,approve,export","mis":"view,export","audit":"view","hr":"view","quality":"view"}],
   "front_desk":       ["Front desk", "Registration, appointments and queue", {"registration":"view,create,edit,print","appointments":"view,create,edit,print","billing":"view"}],
   "doctor":           ["Doctor", "Consultations, orders and prescriptions", {"registration":"view","appointments":"view,edit","opd_emr":"view,create,edit,approve,print","prescriptions":"view,create,edit,approve,print","lab":"view,create","radiology":"view,create","nursing":"view","medical_records":"view"}],
   "nurse":            ["Nurse", "Vitals, nursing notes and medication administration", {"registration":"view","appointments":"view","opd_emr":"view","prescriptions":"view","nursing":"view,create,edit","lab":"view"}],
   "lab_technician":   ["Lab technician", "Samples and result entry", {"registration":"view","lab":"view,create,edit,print"}],
   "pathologist":      ["Pathologist", "Verifies and signs lab reports", {"registration":"view","lab":"view,edit,approve,print"}],
   "radiology_technician": ["Radiology technician", "Radiology worklist", {"registration":"view","radiology":"view,create,edit"}],
   "radiologist":      ["Radiologist", "Reports and signs imaging", {"registration":"view","radiology":"view,edit,approve,print"}],
   "pharmacist":       ["Pharmacist", "Dispensing and pharmacy stock", {"registration":"view","prescriptions":"view","pharmacy":"view,create,edit,print","inventory":"view"}],
   "billing":          ["Billing", "Bills, payments and cash desk", {"registration":"view","billing":"view,create,edit,print,export"}],
   "insurance_desk":   ["Insurance desk", "Pre-authorisations and claims", {"registration":"view","billing":"view","insurance":"view,create,edit,print,export"}],
   "store_keeper":     ["Store keeper", "Central stores and purchase", {"inventory":"view,create,edit,print"}],
   "hr":               ["HR", "Staff records and rosters", {"hr":"view,create,edit,approve,export"}],
   "medical_records":  ["Medical records", "Record keeping, release and requests", {"registration":"view,edit","medical_records":"view,create,edit,print,export","opd_emr":"view"}],
   "quality_officer":  ["Quality officer", "Incidents and quality indicators", {"quality":"view,create,edit,approve,export","mis":"view","audit":"view"}]
  }';
  k text; v jsonb; rid uuid; m text; acts text; a text;
begin
  for k, v in select * from jsonb_each(d) loop
    insert into public.roles(org_id, key, name, description, is_system)
    values (_org, k, v->>0, v->>1, true)
    on conflict (org_id, key) do nothing
    returning id into rid;
    if rid is null then continue; end if;
    for m, acts in select * from jsonb_each_text(v->2) loop
      foreach a in array string_to_array(acts, ',') loop
        if m = '*' then
          insert into public.role_permissions(role_id, org_id, module, action)
          select rid, _org, key, a from public.modules;
        else
          insert into public.role_permissions(role_id, org_id, module, action) values (rid, _org, m, a);
        end if;
      end loop;
    end loop;
  end loop;
end; $$;
revoke all on function public.seed_default_roles(uuid) from public, anon, authenticated;

create or replace function public.tg_org_seed_roles() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.seed_default_roles(new.id); return new; end; $$;
create trigger org_seed_roles after insert on public.organisations for each row execute function public.tg_org_seed_roles();

select public.seed_default_roles(id) from public.organisations;

-- ---------- append-only audit log ----------
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  org_id uuid references public.organisations(id),
  branch_id uuid,
  actor_id uuid references auth.users(id),
  action text not null check (action in ('create','update','view','export','print','login','deactivate','reactivate')),
  entity text not null,
  entity_id text,
  summary text,
  changes jsonb
);
create index audit_org_at on public.audit_log(org_id, at desc);
create index audit_entity on public.audit_log(entity, entity_id);

create or replace function public.tg_audit_immutable() returns trigger
language plpgsql as $$
begin raise exception 'audit_log is append-only' using errcode = '42501'; end; $$;
create trigger audit_no_update before update or delete on public.audit_log for each row execute function public.tg_audit_immutable();
create trigger audit_no_truncate before truncate on public.audit_log for each statement execute function public.tg_audit_immutable();

alter table public.audit_log enable row level security;
create policy audit_select on public.audit_log for select to authenticated
  using (public.is_platform_admin() or (org_id is not null and public.has_permission(org_id, null, 'audit', 'view')));
-- no insert/update/delete policies: rows arrive only through triggers and log_event()
grant select on public.audit_log to authenticated;

-- generic row audit for create / update
create or replace function public.tg_audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare j jsonb := to_jsonb(new); o jsonb; diff jsonb := '{}'; k text; act text := case when tg_op = 'INSERT' then 'create' else 'update' end;
  org uuid; br uuid;
begin
  org := case when tg_table_name = 'organisations' then new.id else nullif(j->>'org_id','')::uuid end;
  br  := case when tg_table_name = 'branches' then new.id else nullif(j->>'branch_id','')::uuid end;
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    for k in select jsonb_object_keys(j) loop
      if j->k is distinct from o->k then diff := diff || jsonb_build_object(k, jsonb_build_array(o->k, j->k)); end if;
    end loop;
    if diff = '{}' then return new; end if;
    if diff ? 'is_active' and diff - 'is_active' = '{}' then
      act := case when (j->>'is_active')::boolean then 'reactivate' else 'deactivate' end;
    end if;
  else
    diff := j;
  end if;
  insert into public.audit_log(org_id, branch_id, actor_id, action, entity, entity_id, summary, changes)
  values (org, br, coalesce(auth.uid(), nullif(j->>'created_by','')::uuid), act, tg_table_name,
          coalesce(j->>'id', j->>'role_id'), coalesce(j->>'name', null), diff);
  return new;
end; $$;

create trigger audit_organisations after insert or update on public.organisations for each row execute function public.tg_audit_row();
create trigger audit_branches after insert or update on public.branches for each row execute function public.tg_audit_row();
create trigger audit_departments after insert or update on public.departments for each row execute function public.tg_audit_row();
create trigger audit_memberships after insert or update on public.memberships for each row execute function public.tg_audit_row();
create trigger audit_roles after insert or update on public.roles for each row execute function public.tg_audit_row();
create trigger audit_user_roles after insert or update on public.user_roles for each row execute function public.tg_audit_row();

-- permission toggles are logged too (insert = granted, delete = removed)
create or replace function public.tg_audit_perm() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record := coalesce(new, old);
begin
  insert into public.audit_log(org_id, actor_id, action, entity, entity_id, summary, changes)
  values (r.org_id, auth.uid(), case when tg_op = 'INSERT' then 'create' else 'update' end, 'role_permissions', r.role_id::text,
          case when tg_op = 'INSERT' then 'granted ' else 'removed ' end || r.module || '.' || r.action,
          jsonb_build_object('module', r.module, 'action', r.action, 'granted', tg_op = 'INSERT'));
  return r;
end; $$;
create trigger audit_role_permissions after insert or delete on public.role_permissions for each row execute function public.tg_audit_perm();

-- explicit events from the app: view of a patient record, export, print
create or replace function public.log_event(_org uuid, _branch uuid, _action text, _entity text, _entity_id text, _summary text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_branch_access(_org, _branch) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if _action not in ('view','export','print','login') then raise exception 'invalid action'; end if;
  insert into public.audit_log(org_id, branch_id, actor_id, action, entity, entity_id, summary)
  values (_org, _branch, auth.uid(), _action, left(_entity, 60), left(_entity_id, 80), left(_summary, 300));
end; $$;
revoke all on function public.log_event(uuid,uuid,text,text,text,text) from public, anon;
grant execute on function public.log_event(uuid,uuid,text,text,text,text) to authenticated;

-- audit viewer needs actor names: a narrow lookup that only admins with audit access can use
create or replace function public.audit_actor_names(_org uuid, _ids uuid[])
returns table(id uuid, full_name text, email text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.email from public.profiles p
  where p.id = any(_ids) and (public.is_platform_admin() or public.has_permission(_org, null, 'audit', 'view'));
$$;
revoke all on function public.audit_actor_names(uuid, uuid[]) from public, anon;
grant execute on function public.audit_actor_names(uuid, uuid[]) to authenticated;
