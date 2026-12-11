-- lets the API join memberships to profiles
alter table public.memberships add constraint memberships_profile_fk foreign key (user_id) references public.profiles(id) on delete cascade;
