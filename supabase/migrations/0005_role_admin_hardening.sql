-- P02 hardening: only org admins (or platform admins) can change roles and grants,
-- so no one can grant themselves more access. Branch admins can view users and roles.

-- the system "Org admin" role counts the same as the membership's org-admin flag
create or replace function public.is_org_admin(_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships m
      where m.user_id = auth.uid() and m.org_id = _org and m.is_active and m.is_org_admin)
    or exists (select 1 from public.user_roles ur
      join public.roles r on r.id = ur.role_id and r.is_active and r.is_system and r.key = 'org_admin'
      join public.memberships m on m.user_id = ur.user_id and m.org_id = ur.org_id and m.is_active
      where ur.user_id = auth.uid() and ur.org_id = _org and ur.is_active);
$$;

drop policy roles_insert on public.roles;
drop policy roles_update on public.roles;
create policy roles_insert on public.roles for insert to authenticated
  with check ((public.is_platform_admin() or public.is_org_admin(org_id)) and not is_system);
create policy roles_update on public.roles for update to authenticated
  using ((public.is_platform_admin() or public.is_org_admin(org_id)) and not is_system)
  with check ((public.is_platform_admin() or public.is_org_admin(org_id)) and not is_system);

drop policy rp_insert on public.role_permissions;
drop policy rp_delete on public.role_permissions;
create policy rp_insert on public.role_permissions for insert to authenticated
  with check ((public.is_platform_admin() or public.is_org_admin(org_id))
    and not exists (select 1 from public.roles r where r.id = role_id and r.is_system));
create policy rp_delete on public.role_permissions for delete to authenticated
  using ((public.is_platform_admin() or public.is_org_admin(org_id))
    and not exists (select 1 from public.roles r where r.id = role_id and r.is_system));

drop policy ur_insert on public.user_roles;
drop policy ur_update on public.user_roles;
create policy ur_insert on public.user_roles for insert to authenticated
  with check ((public.is_platform_admin() or public.is_org_admin(org_id))
    and exists (select 1 from public.memberships m where m.user_id = user_roles.user_id and m.org_id = user_roles.org_id));
create policy ur_update on public.user_roles for update to authenticated
  using (public.is_platform_admin() or public.is_org_admin(org_id))
  with check (public.is_platform_admin() or public.is_org_admin(org_id));

drop policy mem_select on public.memberships;
create policy mem_select on public.memberships for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin() or public.has_permission(org_id, null, 'admin', 'view'));

drop policy profile_select on public.profiles;
create policy profile_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_platform_admin()
    or exists (select 1 from public.memberships m where m.user_id = profiles.id
               and public.has_permission(m.org_id, null, 'admin', 'view')));

-- branch admin: view users and roles only
delete from public.role_permissions rp using public.roles r
  where r.id = rp.role_id and r.key = 'branch_admin' and r.is_system and rp.module = 'admin' and rp.action <> 'view';
