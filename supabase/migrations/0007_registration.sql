-- P04 Patient registration. One patient record per organisation, branch-aware UHID.

create table public.patients (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),      -- registering branch
  uhid text not null,
  full_name text not null,
  sex text not null check (sex in ('male','female','other','unknown')),
  dob date,
  dob_estimated boolean not null default false,
  mobile text check (mobile is null or mobile ~ '^[6-9][0-9]{9}$'),
  address text, city text, state text, pincode text check (pincode is null or pincode ~ '^[0-9]{6}$'),
  id_type text check (id_type in ('aadhaar','pan','voter','passport','driving_licence','other')),
  id_last4 text check (id_last4 is null or id_last4 ~ '^[A-Za-z0-9]{4}$'),   -- masked: only last 4 kept
  abha_number text check (abha_number is null or abha_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{4}-[0-9]{4}$'),
  abha_address text,
  emergency_name text, emergency_phone text, emergency_relation text,
  category text not null default 'cash' check (category in ('cash','insurance','scheme','corporate')),
  is_unknown boolean not null default false,
  status text not null default 'active' check (status in ('active','merged')),
  merged_into uuid references public.patients(id),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, uhid)
);
create index patients_mobile on public.patients(org_id, mobile);
create index patients_name on public.patients(org_id, lower(full_name) text_pattern_ops);

create or replace function public.tg_patient_uhid() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.uhid := public.next_number(new.org_id, new.branch_id, 'uhid');
  else
    if new.uhid <> old.uhid or new.org_id <> old.org_id then raise exception 'UHID cannot change' using errcode = '42501'; end if;
    -- merging only through merge_patients()
    if (new.status <> old.status or new.merged_into is distinct from old.merged_into) and current_setting('cureos.merge', true) is distinct from 'on' then
      raise exception 'Use an approved merge' using errcode = '42501';
    end if;
    new.updated_at := now();
  end if;
  return new;
end; $$;
create trigger patient_uhid before insert or update on public.patients for each row execute function public.tg_patient_uhid();

create table public.patient_allergies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  substance text not null,
  reaction text,
  severity text not null default 'moderate' check (severity in ('mild','moderate','severe')),
  is_active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table public.patient_consents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  purpose text not null,
  granted boolean not null,
  consent_date date not null default public.ist_today(),
  notes text,
  recorded_by uuid default auth.uid(),
  recorded_at timestamptz not null default now()
);
create table public.patient_family_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid not null references public.patients(id),
  related_patient_id uuid not null references public.patients(id),
  relation text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check (patient_id <> related_patient_id),
  unique (patient_id, related_patient_id)
);
create table public.patient_merges (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  primary_id uuid not null references public.patients(id),
  duplicate_id uuid not null references public.patients(id),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid default auth.uid(),
  requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz,
  check (primary_id <> duplicate_id)
);

-- patients are shared across the organisation's branches
select public.apply_rls('patients', 'registration', true);
select public.apply_rls(t, 'registration', true) from unnest(array['patient_allergies','patient_consents','patient_family_links']) t;
-- clinicians record allergies too
create policy patient_allergies_ins_clin on public.patient_allergies for insert to authenticated
  with check ((public.has_permission(org_id, branch_id, 'opd_emr', 'create') or public.has_permission(org_id, branch_id, 'nursing', 'create')) and public.branch_in_org(branch_id, org_id));
create policy patient_allergies_upd_clin on public.patient_allergies for update to authenticated
  using (public.has_permission(org_id, branch_id, 'opd_emr', 'edit')) with check (public.has_permission(org_id, branch_id, 'opd_emr', 'edit'));

alter table public.patient_merges enable row level security;
create policy merges_sel on public.patient_merges for select to authenticated using (public.has_permission(org_id, null, 'registration', 'view'));
create policy merges_ins on public.patient_merges for insert to authenticated
  with check (public.has_permission(org_id, branch_id, 'registration', 'edit') and status = 'pending' and requested_by = auth.uid());
grant select, insert on public.patient_merges to authenticated;
create trigger audit_patient_merges after insert or update on public.patient_merges for each row execute function public.tg_audit_row();

-- an approver (registration.approve) completes the merge; the duplicate keeps its history and points to the primary
create or replace function public.decide_merge(_merge uuid, _approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare m public.patient_merges;
begin
  select * into m from public.patient_merges where id = _merge for update;
  if m.id is null or m.status <> 'pending' then raise exception 'Merge request not pending'; end if;
  if not public.has_permission(m.org_id, m.branch_id, 'registration', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.requested_by = auth.uid() and not public.is_org_admin(m.org_id) then raise exception 'A second person must approve the merge' using errcode = '42501'; end if;
  update public.patient_merges set status = case when _approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now() where id = _merge;
  if _approve then
    perform set_config('cureos.merge', 'on', true);
    update public.patients set status = 'merged', merged_into = m.primary_id where id = m.duplicate_id;
    update public.patients set merged_into = m.primary_id where merged_into = m.duplicate_id;
    perform set_config('cureos.merge', 'off', true);
  end if;
end; $$;
grant execute on function public.decide_merge(uuid, boolean) to authenticated;

-- ids that make up one patient's history (the patient plus records merged into it)
create or replace function public.patient_history_ids(_patient uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select array_agg(id) from public.patients p
  where (p.id = _patient or p.merged_into = _patient) and public.has_permission(p.org_id, null, 'registration', 'view');
$$;
grant execute on function public.patient_history_ids(uuid) to authenticated;

-- age helper for display and checks
create or replace function public.age_years(_dob date) returns int language sql stable as $$
  select case when _dob is null then null else extract(year from age(public.ist_today(), _dob))::int end $$;
