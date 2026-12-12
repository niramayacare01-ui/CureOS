-- P18 Insurance and TPA desk. All money in paise. Status changes are manual (no live payer APIs).

-- ---------- masters (organisation-wide) ----------
create table public.payers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  name text not null,
  kind text not null check (kind in ('insurer','tpa','pmjay','state_scheme','corporate')),
  code text, contact text, email text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, name)
);
create table public.scheme_packages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  payer_id uuid not null references public.payers(id),
  code text not null, name text not null,
  rate_paise bigint not null check (rate_paise >= 0),
  is_active boolean not null default true,
  unique (payer_id, code)
);
create table public.patient_policies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  patient_id uuid not null references public.patients(id),
  payer_id uuid not null references public.payers(id),
  tpa_id uuid references public.payers(id),
  policy_no text not null, member_id text, holder_name text, relation text,
  valid_from date, valid_to date,
  sum_insured_paise bigint check (sum_insured_paise is null or sum_insured_paise >= 0),
  eligibility text not null default 'unverified' check (eligibility in ('unverified','eligible','not_eligible')),
  eligibility_note text, eligibility_checked_by uuid, eligibility_checked_at timestamptz,
  is_active boolean not null default true,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
alter table public.payers enable row level security;
alter table public.scheme_packages enable row level security;
alter table public.patient_policies enable row level security;
create policy payers_sel on public.payers for select to authenticated using (public.is_org_member(org_id) or public.is_platform_admin());
create policy payers_ins on public.payers for insert to authenticated with check (public.has_permission(org_id, null, 'insurance', 'edit'));
create policy payers_upd on public.payers for update to authenticated using (public.has_permission(org_id, null, 'insurance', 'edit')) with check (public.has_permission(org_id, null, 'insurance', 'edit'));
create policy pkg_sel on public.scheme_packages for select to authenticated using (public.is_org_member(org_id) or public.is_platform_admin());
create policy pkg_ins on public.scheme_packages for insert to authenticated with check (public.has_permission(org_id, null, 'insurance', 'edit') and exists (select 1 from public.payers p where p.id = payer_id and p.org_id = scheme_packages.org_id));
create policy pkg_upd on public.scheme_packages for update to authenticated using (public.has_permission(org_id, null, 'insurance', 'edit')) with check (public.has_permission(org_id, null, 'insurance', 'edit'));
create policy pol_sel on public.patient_policies for select to authenticated using (public.has_permission(org_id, null, 'insurance', 'view') or public.has_permission(org_id, null, 'billing', 'view'));
create policy pol_ins on public.patient_policies for insert to authenticated with check (public.has_permission(org_id, null, 'insurance', 'create')
  and exists (select 1 from public.patients p where p.id = patient_id and p.org_id = patient_policies.org_id)
  and exists (select 1 from public.payers p where p.id = payer_id and p.org_id = patient_policies.org_id));
create policy pol_upd on public.patient_policies for update to authenticated using (public.has_permission(org_id, null, 'insurance', 'edit')) with check (public.has_permission(org_id, null, 'insurance', 'edit'));
grant select, insert, update on public.payers, public.scheme_packages, public.patient_policies to authenticated;
create trigger audit_payers after insert or update on public.payers for each row execute function public.tg_audit_row();
create trigger audit_pkg after insert or update on public.scheme_packages for each row execute function public.tg_audit_row();
create trigger audit_pol after insert or update on public.patient_policies for each row execute function public.tg_audit_row();

create or replace function public.record_eligibility(_policy uuid, _result text, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare p public.patient_policies;
begin
  select * into p from public.patient_policies where id = _policy for update;
  if p.id is null or not public.has_permission(p.org_id, null, 'insurance', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if _result not in ('eligible','not_eligible') then raise exception 'Choose eligible or not eligible'; end if;
  if coalesce(trim(_note), '') = '' then raise exception 'Note how eligibility was checked (portal, phone, card)'; end if;
  update public.patient_policies set eligibility = _result, eligibility_note = trim(_note), eligibility_checked_by = auth.uid(), eligibility_checked_at = now() where id = _policy;
end; $$;
grant execute on function public.record_eligibility(uuid, text, text) to authenticated;

-- ---------- claims ----------
create table public.claims (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  claim_no text not null,
  patient_id uuid not null references public.patients(id),
  policy_id uuid not null references public.patient_policies(id),
  payer_id uuid not null references public.payers(id),
  admission_id uuid references public.admissions(id),
  visit_id uuid references public.visits(id),
  package_id uuid references public.scheme_packages(id),
  diagnosis text, icd_code text, procedure_name text,
  estimate_paise bigint not null default 0 check (estimate_paise >= 0),
  status text not null default 'draft' check (status in ('draft','preauth_submitted','preauth_query','preauth_approved','preauth_rejected',
     'claim_submitted','claim_query','partly_settled','settled','rejected','closed')),
  payer_ref text,
  approved_paise bigint not null default 0,          -- running total of pre-auth + enhancement approvals
  claimed_paise bigint not null default 0,           -- final claim amount
  settled_paise bigint not null default 0,
  deducted_paise bigint not null default 0,
  preauth_submitted_at timestamptz, claim_submitted_at timestamptz, closed_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (org_id, claim_no),
  check (settled_paise + deducted_paise <= greatest(claimed_paise, 0) or claimed_paise = 0 and settled_paise = 0 and deducted_paise = 0)
);
create index claims_branch on public.claims(branch_id, status);
create table public.claim_documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  claim_id uuid not null references public.claims(id),
  stage text not null check (stage in ('preauth','claim')),
  name text not null,
  required boolean not null default true,
  needs_signature boolean not null default false,
  received boolean not null default false,
  signed boolean not null default false,
  reference text,
  updated_by uuid, updated_at timestamptz,
  unique (claim_id, stage, name)
);
-- every money movement and status step; append-only
create table public.claim_events (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  claim_id uuid not null references public.claims(id),
  kind text not null check (kind in ('created','preauth_submitted','preauth_approved','preauth_rejected','enhancement_requested','enhancement_approved','enhancement_rejected',
     'query_raised','query_answered','claim_submitted','deduction','settlement','rejected','closed','note')),
  amount_paise bigint, tds_paise bigint, reason text, reference text,
  query_open boolean,
  by_user uuid not null default auth.uid(), at timestamptz not null default now()
);
create or replace function public.tg_claim_event_immutable() returns trigger language plpgsql as $$
begin raise exception 'Claim history is append-only' using errcode = '42501'; end; $$;
create trigger claim_events_no_change before update or delete on public.claim_events for each row execute function public.tg_claim_event_immutable();
alter table public.claims enable row level security;
alter table public.claim_documents enable row level security;
alter table public.claim_events enable row level security;
create policy claims_sel on public.claims for select to authenticated using (public.has_permission(org_id, branch_id, 'insurance', 'view') or public.has_permission(org_id, branch_id, 'billing', 'view'));
create policy cdoc_sel on public.claim_documents for select to authenticated using (public.has_permission(org_id, branch_id, 'insurance', 'view'));
create policy cev_sel on public.claim_events for select to authenticated using (public.has_permission(org_id, branch_id, 'insurance', 'view'));
grant select on public.claims, public.claim_documents, public.claim_events to authenticated;
create trigger audit_claims after insert or update on public.claims for each row execute function public.tg_audit_row();
create trigger audit_cdoc after insert or update on public.claim_documents for each row execute function public.tg_audit_row();

create or replace function public.create_claim(_branch uuid, _policy uuid, _adm uuid, _visit uuid, _package uuid, _diagnosis text, _icd text, _procedure text, _estimate bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare p public.patient_policies; py public.payers; org uuid; cid uuid; d record;
begin
  select * into p from public.patient_policies where id = _policy;
  select org_id into org from public.branches where id = _branch;
  if p.id is null or org is null or p.org_id <> org then raise exception 'Unknown policy or branch'; end if;
  if not public.has_permission(org, _branch, 'insurance', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not p.is_active then raise exception 'This policy is inactive'; end if;
  if _adm is not null and not exists (select 1 from public.admissions where id = _adm and patient_id = p.patient_id and branch_id = _branch) then raise exception 'Admission does not belong to this patient'; end if;
  if _visit is not null and not exists (select 1 from public.visits where id = _visit and patient_id = p.patient_id and branch_id = _branch) then raise exception 'Visit does not belong to this patient'; end if;
  if _package is not null and not exists (select 1 from public.scheme_packages where id = _package and payer_id = p.payer_id and is_active) then raise exception 'Package code is not from this payer'; end if;
  if coalesce(_estimate, 0) < 0 then raise exception 'Estimate cannot be negative'; end if;
  select * into py from public.payers where id = p.payer_id;
  insert into public.claims(org_id, branch_id, claim_no, patient_id, policy_id, payer_id, admission_id, visit_id, package_id, diagnosis, icd_code, procedure_name, estimate_paise)
  values (org, _branch, public.next_number(org, _branch, 'clm'), p.patient_id, _policy, p.payer_id, _adm, _visit, _package, nullif(trim(_diagnosis), ''), nullif(trim(_icd), ''), nullif(trim(_procedure), ''), coalesce(_estimate, 0))
  returning id into cid;
  for d in select * from (values
    ('preauth','Photo ID of patient',true,false),('preauth','Policy / scheme card',true,false),('preauth','Pre-authorisation request form',true,true),
    ('preauth','Treating doctor''s notes and diagnosis',true,true),('preauth','Investigation reports supporting diagnosis',true,false),
    ('claim','Signed discharge summary',true,true),('claim','Final itemised bill',true,false),('claim','Payment receipts',false,false),
    ('claim','Investigation reports',true,false),('claim','Claim form signed by patient',true,true),('claim','Pre-authorisation approval letter',true,false),
    ('claim','Implant invoices and stickers',false,false)) t(stage, name, req, sig)
  loop
    insert into public.claim_documents(org_id, branch_id, claim_id, stage, name, required, needs_signature) values (org, _branch, cid, d.stage, d.name, d.req, d.sig);
  end loop;
  if py.kind in ('pmjay','state_scheme') then
    insert into public.claim_documents(org_id, branch_id, claim_id, stage, name, required, needs_signature) values
      (org, _branch, cid, 'preauth', 'Beneficiary e-card / ration card', true, false),
      (org, _branch, cid, 'claim', 'Patient photo at discharge', true, false);
  end if;
  insert into public.claim_events(org_id, branch_id, claim_id, kind, amount_paise, reason) values (org, _branch, cid, 'created', coalesce(_estimate, 0), 'Claim opened');
  return cid;
end; $$;
grant execute on function public.create_claim(uuid, uuid, uuid, uuid, uuid, text, text, text, bigint) to authenticated;

create or replace function public.update_claim_document(_doc uuid, _received boolean, _signed boolean, _reference text) returns void
language plpgsql security definer set search_path = public as $$
declare d public.claim_documents; c public.claims;
begin
  select * into d from public.claim_documents where id = _doc for update;
  select * into c from public.claims where id = d.claim_id;
  if not public.has_permission(d.org_id, d.branch_id, 'insurance', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if c.status in ('settled','closed','rejected') then raise exception 'This claim is closed'; end if;
  if _signed and not _received then raise exception 'Mark it received before marking it signed'; end if;
  update public.claim_documents set received = _received, signed = _signed and needs_signature, reference = nullif(trim(_reference), ''), updated_by = auth.uid(), updated_at = now() where id = _doc;
end; $$;
grant execute on function public.update_claim_document(uuid, boolean, boolean, text) to authenticated;

create or replace function public.add_claim_document(_claim uuid, _stage text, _name text, _signature boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c public.claims;
begin
  select * into c from public.claims where id = _claim;
  if not public.has_permission(c.org_id, c.branch_id, 'insurance', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(trim(_name), '') = '' then raise exception 'Name the document'; end if;
  insert into public.claim_documents(org_id, branch_id, claim_id, stage, name, required, needs_signature) values (c.org_id, c.branch_id, _claim, _stage, trim(_name), true, coalesce(_signature, false));
end; $$;
grant execute on function public.add_claim_document(uuid, text, text, boolean) to authenticated;

-- rules check before a submission: missing documents, codes and signatures
create or replace function public.claim_rules_check(_claim uuid, _stage text) returns table(rule text, problem text)
language plpgsql stable security definer set search_path = public as $$
declare c public.claims; p public.patient_policies; py public.payers;
begin
  select * into c from public.claims where id = _claim;
  if c.id is null or not public.has_permission(c.org_id, c.branch_id, 'insurance', 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into p from public.patient_policies where id = c.policy_id;
  select * into py from public.payers where id = c.payer_id;
  if p.eligibility <> 'eligible' then rule := 'eligibility'; problem := 'Eligibility has not been confirmed for this policy'; return next; end if;
  if p.valid_to is not null and p.valid_to < public.ist_today() and _stage = 'preauth' then rule := 'policy'; problem := 'Policy expired on ' || to_char(p.valid_to, 'DD-Mon-YYYY'); return next; end if;
  if c.diagnosis is null then rule := 'diagnosis'; problem := 'Diagnosis is missing'; return next; end if;
  if c.icd_code is null then rule := 'code'; problem := 'ICD-10 code is missing'; return next; end if;
  if py.kind in ('pmjay','state_scheme') and c.package_id is null then rule := 'code'; problem := 'Scheme package code is missing'; return next; end if;
  if _stage = 'preauth' and c.estimate_paise <= 0 then rule := 'amount'; problem := 'Enter the estimated cost'; return next; end if;
  return query select 'document'::text, 'Not received: ' || d.name from public.claim_documents d where d.claim_id = _claim and d.stage = _stage and d.required and not d.received order by d.name;
  return query select 'signature'::text, 'Signature missing: ' || d.name from public.claim_documents d where d.claim_id = _claim and d.stage = _stage and d.received and d.needs_signature and not d.signed order by d.name;
  if _stage = 'claim' then
    if c.admission_id is not null and not exists (select 1 from public.discharge_summaries where admission_id = c.admission_id and status = 'signed') then
      rule := 'signature'; problem := 'Discharge summary is not signed by the doctor'; return next; end if;
    if c.admission_id is not null and not exists (select 1 from public.bills b join public.admissions a on a.visit_id = b.visit_id where a.id = c.admission_id and b.status = 'finalised') then
      rule := 'bill'; problem := 'The IPD bill is not finalised'; return next; end if;
    if c.approved_paise <= 0 then rule := 'preauth'; problem := 'No pre-authorisation approval is recorded'; return next; end if;
  end if;
end; $$;
grant execute on function public.claim_rules_check(uuid, text) to authenticated;

-- one entry point for every manual status update
create or replace function public.claim_action(_claim uuid, _kind text, _amount bigint, _tds bigint, _reason text, _reference text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.claims; n int; amt bigint := coalesce(_amount, 0); outstanding bigint; open_q boolean;
begin
  select * into c from public.claims where id = _claim for update;
  if c.id is null or not public.has_permission(c.org_id, c.branch_id, 'insurance', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if c.status in ('settled','closed','rejected') and _kind <> 'note' then raise exception 'This claim is closed'; end if;
  if amt < 0 or coalesce(_tds, 0) < 0 then raise exception 'Amounts cannot be negative'; end if;
  select exists (select 1 from public.claim_events e where e.claim_id = _claim and e.kind = 'query_raised'
     and not exists (select 1 from public.claim_events r where r.claim_id = _claim and r.kind = 'query_answered' and r.at >= e.at and r.id > e.id)) into open_q;

  if _kind = 'preauth_submitted' then
    if c.status not in ('draft','preauth_rejected') then raise exception 'Pre-authorisation was already submitted'; end if;
    select count(*) into n from public.claim_rules_check(_claim, 'preauth');
    if n > 0 then raise exception 'Fix the % item(s) in the pre-submission check first', n; end if;
    update public.claims set status = 'preauth_submitted', preauth_submitted_at = now(), payer_ref = coalesce(nullif(trim(_reference), ''), payer_ref) where id = _claim;
  elsif _kind = 'preauth_approved' then
    if c.status not in ('preauth_submitted','preauth_query') then raise exception 'Submit the pre-authorisation first'; end if;
    if amt <= 0 then raise exception 'Enter the approved amount'; end if;
    update public.claims set status = 'preauth_approved', approved_paise = amt, payer_ref = coalesce(nullif(trim(_reference), ''), payer_ref) where id = _claim;
  elsif _kind = 'preauth_rejected' then
    if c.status not in ('preauth_submitted','preauth_query') then raise exception 'Submit the pre-authorisation first'; end if;
    if coalesce(trim(_reason), '') = '' then raise exception 'Record the payer''s reason'; end if;
    update public.claims set status = 'preauth_rejected' where id = _claim;
  elsif _kind = 'enhancement_requested' then
    if c.status <> 'preauth_approved' then raise exception 'Enhancement needs an approved pre-authorisation'; end if;
    if amt <= 0 or coalesce(trim(_reason), '') = '' then raise exception 'Enter the extra amount and the clinical reason'; end if;
  elsif _kind in ('enhancement_approved','enhancement_rejected') then
    if not exists (select 1 from public.claim_events where claim_id = _claim and kind = 'enhancement_requested') then raise exception 'No enhancement was requested'; end if;
    if _kind = 'enhancement_approved' then
      if amt <= 0 then raise exception 'Enter the approved extra amount'; end if;
      update public.claims set approved_paise = approved_paise + amt where id = _claim;
    elsif coalesce(trim(_reason), '') = '' then raise exception 'Record the payer''s reason'; end if;
  elsif _kind = 'query_raised' then
    if coalesce(trim(_reason), '') = '' then raise exception 'Write down the payer''s query'; end if;
    if c.status = 'preauth_submitted' then update public.claims set status = 'preauth_query' where id = _claim;
    elsif c.status in ('claim_submitted','partly_settled') then update public.claims set status = 'claim_query' where id = _claim;
    else raise exception 'Queries are recorded after a submission'; end if;
  elsif _kind = 'query_answered' then
    if not open_q then raise exception 'There is no open query'; end if;
    if coalesce(trim(_reason), '') = '' then raise exception 'Write down the response sent'; end if;
    update public.claims set status = case status when 'preauth_query' then 'preauth_submitted' when 'claim_query' then 'claim_submitted' else status end where id = _claim;
  elsif _kind = 'claim_submitted' then
    if c.status <> 'preauth_approved' then raise exception 'The final claim follows an approved pre-authorisation'; end if;
    select count(*) into n from public.claim_rules_check(_claim, 'claim');
    if n > 0 then raise exception 'Fix the % item(s) in the pre-submission check first', n; end if;
    if amt <= 0 then raise exception 'Enter the claimed amount'; end if;
    update public.claims set status = 'claim_submitted', claimed_paise = amt, claim_submitted_at = now() where id = _claim;
  elsif _kind in ('deduction','settlement') then
    if c.status not in ('claim_submitted','claim_query','partly_settled') then raise exception 'Submit the final claim first'; end if;
    if amt <= 0 then raise exception 'Enter the amount'; end if;
    outstanding := c.claimed_paise - c.settled_paise - c.deducted_paise;
    if amt > outstanding then raise exception 'Only Rs % is outstanding on this claim', to_char(outstanding / 100.0, 'FM99999999990.00'); end if;
    if _kind = 'deduction' then
      if coalesce(trim(_reason), '') = '' then raise exception 'Every deduction needs the payer''s reason'; end if;
      update public.claims set deducted_paise = deducted_paise + amt where id = _claim;
    else
      if coalesce(trim(_reference), '') = '' then raise exception 'Enter the UTR / cheque reference'; end if;
      if coalesce(_tds, 0) > amt then raise exception 'TDS cannot exceed the settlement'; end if;
      update public.claims set settled_paise = settled_paise + amt where id = _claim;
    end if;
    update public.claims set status = case when claimed_paise - settled_paise - deducted_paise = 0 then 'settled' else 'partly_settled' end,
      closed_at = case when claimed_paise - settled_paise - deducted_paise = 0 then now() end where id = _claim;
  elsif _kind = 'rejected' then
    if c.status not in ('claim_submitted','claim_query','partly_settled') then raise exception 'Only a submitted claim can be rejected'; end if;
    if coalesce(trim(_reason), '') = '' then raise exception 'Record the payer''s reason'; end if;
    -- the unpaid balance becomes a deduction with the rejection reason, so every rupee stays accounted for
    outstanding := c.claimed_paise - c.settled_paise - c.deducted_paise;
    if outstanding > 0 then
      insert into public.claim_events(org_id, branch_id, claim_id, kind, amount_paise, reason) values (c.org_id, c.branch_id, _claim, 'deduction', outstanding, 'Rejected: ' || trim(_reason));
      update public.claims set deducted_paise = deducted_paise + outstanding where id = _claim;
    end if;
    update public.claims set status = 'rejected', closed_at = now() where id = _claim;
  elsif _kind = 'closed' then
    if c.status not in ('draft','preauth_rejected') then raise exception 'Settle, deduct or reject the outstanding amount instead'; end if;
    if coalesce(trim(_reason), '') = '' then raise exception 'Say why the claim is closed'; end if;
    update public.claims set status = 'closed', closed_at = now() where id = _claim;
  elsif _kind = 'note' then
    if coalesce(trim(_reason), '') = '' then raise exception 'Write the note'; end if;
  else raise exception 'Unknown action';
  end if;
  insert into public.claim_events(org_id, branch_id, claim_id, kind, amount_paise, tds_paise, reason, reference)
  values (c.org_id, c.branch_id, _claim, _kind, nullif(amt, 0), nullif(coalesce(_tds, 0), 0), nullif(trim(_reason), ''), nullif(trim(_reference), ''));
end; $$;
grant execute on function public.claim_action(uuid, text, bigint, bigint, text, text) to authenticated;

-- reconciliation: approved / deducted / outstanding; ageing from final-claim date
create or replace view public.claim_balances with (security_invoker = true) as
  select c.id, c.org_id, c.branch_id, c.claim_no, c.status, c.payer_id, c.patient_id, c.claimed_paise, c.approved_paise, c.settled_paise, c.deducted_paise,
         c.claimed_paise - c.settled_paise - c.deducted_paise as outstanding_paise,
         case when c.claim_submitted_at is null then null else (public.ist_today() - (c.claim_submitted_at at time zone 'Asia/Kolkata')::date) end as age_days,
         case when c.claim_submitted_at is null or c.claimed_paise - c.settled_paise - c.deducted_paise = 0 then null
              when public.ist_today() - (c.claim_submitted_at at time zone 'Asia/Kolkata')::date <= 30 then '0-30'
              when public.ist_today() - (c.claim_submitted_at at time zone 'Asia/Kolkata')::date <= 60 then '31-60'
              when public.ist_today() - (c.claim_submitted_at at time zone 'Asia/Kolkata')::date <= 90 then '61-90'
              else '90+' end as age_bucket
  from public.claims c;
grant select on public.claim_balances to authenticated;

-- invented demo payers and PM-JAY style packages (codes are examples entered as an admin would)
insert into public.payers(org_id, name, kind, code) select o.id, x.name, x.kind, x.code from public.organisations o,
  (values ('Demo Health Insurance Co.','insurer','DHI'),('Demo TPA Services','tpa','DTPA'),('PM-JAY (demo)','pmjay','PMJAY'),('State Health Scheme (demo)','state_scheme','SHS')) x(name, kind, code)
on conflict (org_id, name) do nothing;
insert into public.scheme_packages(org_id, payer_id, code, name, rate_paise)
select p.org_id, p.id, x.code, x.name, x.rate from public.payers p,
  (values ('DEMO-SG039','Laparoscopic cholecystectomy (demo code)',2200000::bigint),('DEMO-MG001','Acute febrile illness, general ward per day (demo code)',180000::bigint),('DEMO-OR005','Fracture fixation with implant (demo code)',3500000::bigint)) x(code, name, rate)
where p.kind in ('pmjay','state_scheme')
on conflict (payer_id, code) do nothing;

create or replace function public.update_claim_details(_claim uuid, _package uuid, _diagnosis text, _icd text, _procedure text, _estimate bigint) returns void
language plpgsql security definer set search_path = public as $$
declare c public.claims;
begin
  select * into c from public.claims where id = _claim for update;
  if c.id is null or not public.has_permission(c.org_id, c.branch_id, 'insurance', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if c.status not in ('draft','preauth_rejected','preauth_query','preauth_approved','claim_query') then raise exception 'Details are locked at this stage'; end if;
  if _package is not null and not exists (select 1 from public.scheme_packages where id = _package and payer_id = c.payer_id) then raise exception 'Package code is not from this payer'; end if;
  if coalesce(_estimate, 0) < 0 then raise exception 'Estimate cannot be negative'; end if;
  update public.claims set package_id = _package, diagnosis = nullif(trim(_diagnosis), ''), icd_code = nullif(upper(trim(_icd)), ''), procedure_name = nullif(trim(_procedure), ''), estimate_paise = coalesce(_estimate, estimate_paise) where id = _claim;
end; $$;
grant execute on function public.update_claim_details(uuid, uuid, text, text, text, bigint) to authenticated;
