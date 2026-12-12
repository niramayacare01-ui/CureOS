-- The admin-users edge function runs with the service role. This project does not grant table
-- access to service_role by default, so give it exactly what onboarding and invitations need.
grant select, insert, update on public.organisations, public.branches, public.departments, public.memberships, public.profiles, public.platform_admins to service_role;
