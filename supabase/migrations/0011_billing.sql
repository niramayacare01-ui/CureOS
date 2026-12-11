-- P08 Billing and cash desk. Finalised bills are immutable; corrections are credit notes.

create table public.cashier_shifts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  cashier_id uuid not null default auth.uid(),
  opened_at timestamptz not null default now(),
  opening_float_paise bigint not null default 0 check (opening_float_paise >= 0),
  closed_at timestamptz,
  expected_cash_paise bigint, counted_cash_paise bigint, variance_paise bigint,
  noncash_paise bigint,
  status text not null default 'open' check (status in ('open','closed')),
  notes text
);
create unique index one_open_shift on public.cashier_shifts(cashier_id, branch_id) where status = 'open';

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  patient_id uuid references public.patients(id),
  buyer_name text,
  visit_id uuid references public.visits(id),
  bill_type text not null default 'opd' check (bill_type in ('opd','ipd','pharmacy')),
  patient_category text not null default 'cash',
  status text not null default 'open' check (status in ('open','finalised','cancelled')),
  bill_no text,
  subtotal_paise bigint not null default 0, discount_paise bigint not null default 0,
  tax_paise bigint not null default 0, total_paise bigint not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  finalised_at timestamptz, finalised_by uuid,
  check (patient_id is not null or buyer_name is not null)
);
create unique index one_open_bill_per_visit on public.bills(visit_id, bill_type) where status = 'open' and visit_id is not null;

create table public.bill_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  bill_id uuid not null references public.bills(id),
  source text not null check (source in ('consultation','lab','radiology','procedure','pharmacy','package','room','manual','other')),
  source_ref uuid,                              -- order / dispense line that created the charge
  service_id uuid references public.services(id),
  tariff_id uuid references public.tariffs(id),
  description text not null,
  qty numeric not null default 1 check (qty > 0),
  unit_price_paise bigint not null check (unit_price_paise >= 0),
  gross_paise bigint generated always as (round(qty * unit_price_paise)::bigint) stored,
  gst_rate_bp int not null default 0,
  tax_inclusive boolean not null default false,
  discount_paise bigint not null default 0,
  tax_paise bigint not null default 0,
  net_paise bigint not null default 0,
  is_void boolean not null default false,
  void_reason text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (not is_void or void_reason is not null)
);
-- one live charge per order or dispense line
create unique index one_charge_per_source on public.bill_items(source, source_ref) where source_ref is not null and not is_void;

create table public.bill_discounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  bill_id uuid not null references public.bills(id),
  amount_paise bigint not null check (amount_paise > 0),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null default auth.uid(),
  requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  bill_id uuid references public.bills(id),
  patient_id uuid references public.patients(id),
  kind text not null check (kind in ('payment','deposit','refund')),
  mode text not null check (mode in ('cash','upi','card','bank')),
  amount_paise bigint not null check (amount_paise > 0),
  reference text,
  receipt_no text not null,
  shift_id uuid not null references public.cashier_shifts(id),
  received_by uuid not null default auth.uid(),
  at timestamptz not null default now(),
  notes text
);
create index payments_day on public.payments(branch_id, at);

create table public.credit_notes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  bill_id uuid not null references public.bills(id),
  cn_no text not null,
  amount_paise bigint not null check (amount_paise > 0),
  reason text not null,
  created_by uuid not null default auth.uid(),
  at timestamptz not null default now()
);

-- ---------- locks ----------
create or replace function public.tg_bill_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('cureos.billing', true) = 'on' then return new; end if;
  raise exception 'Bills change only through billing actions' using errcode = '42501';
end; $$;
create trigger bill_lock before update on public.bills for each row execute function public.tg_bill_lock();

create or replace function public.tg_bill_item_lock() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  select status into st from public.bills where id = new.bill_id;
  if st <> 'open' and current_setting('cureos.billing', true) is distinct from 'on' then
    raise exception 'This bill is finalised and cannot change. Issue a credit note.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and current_setting('cureos.billing', true) is distinct from 'on' then
    raise exception 'Charges change only through billing actions' using errcode = '42501';
  end if;
  return new;
end; $$;
create trigger bill_item_lock before insert or update on public.bill_items for each row execute function public.tg_bill_item_lock();

-- ---------- core functions ----------
create or replace function public.open_bill_for(_org uuid, _branch uuid, _patient uuid, _visit uuid, _type text) returns uuid
language plpgsql security definer set search_path = public as $$
declare b uuid; cat text;
begin
  if _visit is not null then
    select id into b from public.bills where visit_id = _visit and bill_type = _type and status = 'open';
    if b is not null then return b; end if;
  end if;
  select category into cat from public.patients where id = _patient;
  insert into public.bills(org_id, branch_id, patient_id, visit_id, bill_type, patient_category)
  values (_org, _branch, _patient, _visit, _type, coalesce(cat, 'cash')) returning id into b;
  return b;
end; $$;
revoke all on function public.open_bill_for(uuid,uuid,uuid,uuid,text) from public, anon, authenticated;

create or replace function public.charge_service(_bill uuid, _source text, _ref uuid, _service uuid, _desc text, _qty numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare b public.bills; s public.services; t record; g int; iid uuid;
begin
  select * into b from public.bills where id = _bill;
  select * into s from public.services where id = _service;
  select * into t from public.tariff_lookup(_service, b.branch_id, b.patient_category, null, public.ist_today());
  select coalesce(rate_bp, 0) into g from public.gst_rates where id = s.gst_rate_id;
  insert into public.bill_items(org_id, branch_id, bill_id, source, source_ref, service_id, tariff_id, description, qty, unit_price_paise, gst_rate_bp)
  values (b.org_id, b.branch_id, _bill, _source, _ref, _service, t.tariff_id,
          coalesce(_desc, s.name) || case when t.tariff_id is null then ' (no tariff set)' else '' end,
          coalesce(_qty, 1), coalesce(t.price_paise, 0), coalesce(g, 0))
  on conflict do nothing
  returning id into iid;
  return iid;
end; $$;
revoke all on function public.charge_service(uuid,text,uuid,uuid,text,numeric) from public, anon, authenticated;

-- orders create charges automatically, once
create or replace function public.tg_order_charge() returns trigger
language plpgsql security definer set search_path = public as $$
declare b uuid;
begin
  if new.service_id is null then return new; end if;
  b := public.open_bill_for(new.org_id, new.branch_id, new.patient_id, new.visit_id, 'opd');
  perform public.charge_service(b, case new.kind when 'other' then 'other' else new.kind end, new.id, new.service_id, new.description, 1);
  return new;
end; $$;
create trigger order_charge after insert on public.orders for each row execute function public.tg_order_charge();

-- a cancelled order voids its charge while the bill is open
create or replace function public.tg_order_cancel_charge() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    perform set_config('cureos.billing', 'on', true);
    update public.bill_items i set is_void = true, void_reason = 'Order cancelled: ' || coalesce(new.cancel_reason, '')
    from public.bills b where b.id = i.bill_id and b.status = 'open' and i.source_ref = new.id and not i.is_void;
    perform set_config('cureos.billing', 'off', true);
  end if;
  return new;
end; $$;
create trigger order_cancel_charge after update on public.orders for each row execute function public.tg_order_cancel_charge();

create or replace function public.bill_add_service(_bill uuid, _service uuid, _qty numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare b public.bills; s public.services;
begin
  select * into b from public.bills where id = _bill;
  if not public.has_permission(b.org_id, b.branch_id, 'billing', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if b.status <> 'open' then raise exception 'Bill is not open'; end if;
  select * into s from public.services where id = _service and org_id = b.org_id;
  if s.id is null then raise exception 'Unknown service'; end if;
  return public.charge_service(_bill, case when s.kind = 'package' then 'package' else 'manual' end, null, _service, null, _qty);
end; $$;
grant execute on function public.bill_add_service(uuid,uuid,numeric) to authenticated;

create or replace function public.new_bill_at(_patient uuid, _branch uuid, _type text) returns uuid
language plpgsql security definer set search_path = public as $$
declare p public.patients;
begin
  select * into p from public.patients where id = _patient;
  if not public.branch_in_org(_branch, p.org_id) or not public.has_permission(p.org_id, _branch, 'billing', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  return public.open_bill_for(p.org_id, _branch, p.id, null, _type);
end; $$;
grant execute on function public.new_bill_at(uuid,uuid,text) to authenticated;

create or replace function public.void_bill_item(_item uuid, _reason text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.bill_items; st text;
begin
  select * into i from public.bill_items where id = _item;
  select status into st from public.bills where id = i.bill_id;
  if not public.has_permission(i.org_id, i.branch_id, 'billing', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if st <> 'open' then raise exception 'Bill is finalised. Issue a credit note.'; end if;
  if coalesce(length(trim(_reason)),0) < 3 then raise exception 'Give a reason'; end if;
  perform set_config('cureos.billing', 'on', true);
  update public.bill_items set is_void = true, void_reason = _reason where id = _item;
  perform set_config('cureos.billing', 'off', true);
end; $$;
grant execute on function public.void_bill_item(uuid,text) to authenticated;

-- the user's discount authority: highest limit across their roles; org admins are unlimited
create or replace function public.my_discount_limit(_org uuid, _branch uuid, _subtotal bigint) returns bigint
language sql stable security definer set search_path = public as $$
  select case when public.is_org_admin(_org) then _subtotal else coalesce((
    select max(least(dl.max_amount_paise, (_subtotal * dl.max_percent_bp / 10000)))
    from public.discount_limits dl join public.user_roles ur on ur.role_id = dl.role_id and ur.user_id = auth.uid() and ur.is_active
      and (ur.branch_id is null or ur.branch_id = _branch)
    where dl.org_id = _org and dl.is_active and (dl.branch_id is null or dl.branch_id = _branch)), 0) end;
$$;
grant execute on function public.my_discount_limit(uuid,uuid,bigint) to authenticated;

create or replace function public.request_discount(_bill uuid, _amount bigint, _reason text) returns text
language plpgsql security definer set search_path = public as $$
declare b public.bills; sub bigint; already bigint; lim bigint; st text;
begin
  select * into b from public.bills where id = _bill for update;
  if not public.has_permission(b.org_id, b.branch_id, 'billing', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if b.status <> 'open' then raise exception 'Bill is not open'; end if;
  if coalesce(length(trim(_reason)),0) < 3 then raise exception 'Give a reason'; end if;
  select coalesce(sum(gross_paise),0) into sub from public.bill_items where bill_id = _bill and not is_void;
  select coalesce(sum(amount_paise),0) into already from public.bill_discounts where bill_id = _bill and status = 'approved';
  if _amount + already > sub then raise exception 'Discount is more than the bill'; end if;
  lim := public.my_discount_limit(b.org_id, b.branch_id, sub);
  st := case when _amount + already <= lim then 'approved' else 'pending' end;
  insert into public.bill_discounts(org_id, branch_id, bill_id, amount_paise, reason, status, decided_by, decided_at)
  values (b.org_id, b.branch_id, _bill, _amount, _reason, st, case when st = 'approved' then auth.uid() end, case when st = 'approved' then now() end);
  return st;
end; $$;
grant execute on function public.request_discount(uuid,bigint,text) to authenticated;

create or replace function public.decide_discount(_id uuid, _approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d public.bill_discounts; b public.bills; sub bigint; already bigint;
begin
  select * into d from public.bill_discounts where id = _id for update;
  select * into b from public.bills where id = d.bill_id;
  if d.status <> 'pending' or b.status <> 'open' then raise exception 'Not pending'; end if;
  if not public.has_permission(b.org_id, b.branch_id, 'billing', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if _approve then
    select coalesce(sum(gross_paise),0) into sub from public.bill_items where bill_id = b.id and not is_void;
    select coalesce(sum(amount_paise),0) into already from public.bill_discounts where bill_id = b.id and status = 'approved';
    if d.amount_paise + already > public.my_discount_limit(b.org_id, b.branch_id, sub) then raise exception 'Above your approval limit'; end if;
  end if;
  update public.bill_discounts set status = case when _approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now() where id = _id;
end; $$;
grant execute on function public.decide_discount(uuid,boolean) to authenticated;

-- finalise: allocate discount before tax, compute GST per line, number the bill, freeze it
create or replace function public.finalise_bill(_bill uuid) returns text
language plpgsql security definer set search_path = public as $$
declare b public.bills; sub bigint; disc bigint; left_disc bigint; i record; n int; k int := 0; d bigint; tx bigint; net bigint; tot_tax bigint := 0; tot bigint := 0; no text;
begin
  select * into b from public.bills where id = _bill for update;
  if not public.has_permission(b.org_id, b.branch_id, 'billing', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if b.status <> 'open' then raise exception 'Bill is not open'; end if;
  if exists (select 1 from public.bill_discounts where bill_id = _bill and status = 'pending') then raise exception 'A discount is waiting for approval'; end if;
  select coalesce(sum(gross_paise),0), count(*) into sub, n from public.bill_items where bill_id = _bill and not is_void;
  if n = 0 then raise exception 'Bill has no charges'; end if;
  select coalesce(sum(amount_paise),0) into disc from public.bill_discounts where bill_id = _bill and status = 'approved';
  left_disc := disc;
  perform set_config('cureos.billing', 'on', true);
  for i in select * from public.bill_items where bill_id = _bill and not is_void order by gross_paise, id loop
    k := k + 1;
    d := case when k = n then left_disc when sub = 0 then 0 else (disc * i.gross_paise / sub) end;
    left_disc := left_disc - d;
    if i.tax_inclusive then
      net := i.gross_paise - d; tx := round(net * i.gst_rate_bp::numeric / (10000 + i.gst_rate_bp));
    else
      tx := round((i.gross_paise - d) * i.gst_rate_bp::numeric / 10000); net := i.gross_paise - d + tx;
    end if;
    update public.bill_items set discount_paise = d, tax_paise = tx, net_paise = net where id = i.id;
    tot_tax := tot_tax + tx; tot := tot + net;
  end loop;
  no := public.next_number(b.org_id, b.branch_id, 'bill');
  update public.bills set status = 'finalised', bill_no = no, subtotal_paise = sub, discount_paise = disc, tax_paise = tot_tax, total_paise = tot,
    finalised_at = now(), finalised_by = auth.uid() where id = _bill;
  perform set_config('cureos.billing', 'off', true);
  return no;
end; $$;
grant execute on function public.finalise_bill(uuid) to authenticated;

-- ---------- cash desk ----------
create or replace function public.open_shift(_branch uuid, _float bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare org uuid; sid uuid;
begin
  select org_id into org from public.branches where id = _branch;
  if not (public.has_permission(org, _branch, 'billing', 'create') or public.has_permission(org, _branch, 'pharmacy', 'create')) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.cashier_shifts(org_id, branch_id, opening_float_paise) values (org, _branch, coalesce(_float,0)) returning id into sid;
  return sid;
exception when unique_violation then raise exception 'You already have an open shift';
end; $$;
grant execute on function public.open_shift(uuid,bigint) to authenticated;

create or replace function public.close_shift(_shift uuid, _counted bigint, _notes text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.cashier_shifts; cash_in bigint; cash_out bigint; noncash bigint; exp bigint;
begin
  select * into s from public.cashier_shifts where id = _shift for update;
  if s.cashier_id <> auth.uid() and not public.has_permission(s.org_id, s.branch_id, 'billing', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if s.status <> 'open' then raise exception 'Shift already closed'; end if;
  select coalesce(sum(amount_paise) filter (where mode = 'cash' and kind <> 'refund'),0),
         coalesce(sum(amount_paise) filter (where mode = 'cash' and kind = 'refund'),0),
         coalesce(sum(case when kind = 'refund' then -amount_paise else amount_paise end) filter (where mode <> 'cash'),0)
    into cash_in, cash_out, noncash from public.payments where shift_id = _shift;
  exp := s.opening_float_paise + cash_in - cash_out;
  update public.cashier_shifts set status = 'closed', closed_at = now(), expected_cash_paise = exp, counted_cash_paise = _counted,
    variance_paise = _counted - exp, noncash_paise = noncash, notes = _notes where id = _shift;
  return jsonb_build_object('expected', exp, 'counted', _counted, 'variance', _counted - exp, 'noncash', noncash);
end; $$;
grant execute on function public.close_shift(uuid,bigint,text) to authenticated;

create or replace function public.bill_paid(_bill uuid) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when kind = 'refund' then -amount_paise else amount_paise end),0) from public.payments where bill_id = _bill $$;
grant execute on function public.bill_paid(uuid) to authenticated;

create or replace function public.record_payment(_branch uuid, _bill uuid, _patient uuid, _kind text, _mode text, _amount bigint, _reference text) returns text
language plpgsql security definer set search_path = public as $$
declare org uuid; sid uuid; no text; b public.bills; paid bigint; cn bigint;
begin
  select org_id into org from public.branches where id = _branch;
  if _bill is not null then
    select * into b from public.bills where id = _bill;
    if b.branch_id <> _branch then raise exception 'Bill belongs to another branch'; end if;
    _patient := coalesce(b.patient_id, _patient);
  end if;
  if _kind = 'refund' then
    if not public.has_permission(org, _branch, 'billing', 'approve') then raise exception 'Refunds need approval rights' using errcode = '42501'; end if;
    paid := public.bill_paid(_bill);
    select coalesce(sum(amount_paise),0) into cn from public.credit_notes where bill_id = _bill;
    if b.status = 'finalised' and _amount > paid - (b.total_paise - cn) then raise exception 'Refund is more than the amount paid in excess'; end if;
    if b.status = 'open' and _amount > paid then raise exception 'Refund is more than the amount paid'; end if;
  elsif not (public.has_permission(org, _branch, 'billing', 'create') or (b.bill_type = 'pharmacy' and public.has_permission(org, _branch, 'pharmacy', 'create'))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if _mode <> 'cash' and coalesce(trim(_reference),'') = '' then raise exception 'Enter the UPI / card / bank reference'; end if;
  select id into sid from public.cashier_shifts where cashier_id = auth.uid() and branch_id = _branch and status = 'open';
  if sid is null then raise exception 'Open your cash shift first'; end if;
  no := public.next_number(org, _branch, 'receipt');
  insert into public.payments(org_id, branch_id, bill_id, patient_id, kind, mode, amount_paise, reference, receipt_no, shift_id)
  values (org, _branch, _bill, _patient, _kind, _mode, _amount, nullif(trim(_reference),''), no, sid);
  return no;
end; $$;
grant execute on function public.record_payment(uuid,uuid,uuid,text,text,bigint,text) to authenticated;

create or replace function public.issue_credit_note(_bill uuid, _amount bigint, _reason text) returns text
language plpgsql security definer set search_path = public as $$
declare b public.bills; prev bigint; no text;
begin
  select * into b from public.bills where id = _bill for update;
  if not public.has_permission(b.org_id, b.branch_id, 'billing', 'approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  if b.status <> 'finalised' then raise exception 'Credit notes are for finalised bills'; end if;
  if coalesce(length(trim(_reason)),0) < 3 then raise exception 'Give a reason'; end if;
  select coalesce(sum(amount_paise),0) into prev from public.credit_notes where bill_id = _bill;
  if prev + _amount > b.total_paise then raise exception 'Credit notes exceed the bill total'; end if;
  no := public.next_number(b.org_id, b.branch_id, 'credit_note');
  insert into public.credit_notes(org_id, branch_id, bill_id, cn_no, amount_paise, reason) values (b.org_id, b.branch_id, _bill, no, _amount, _reason);
  return no;
end; $$;
grant execute on function public.issue_credit_note(uuid,bigint,text) to authenticated;

-- ---------- RLS: reads by permission, writes only through the functions above ----------
alter table public.bills enable row level security;
alter table public.bill_items enable row level security;
alter table public.bill_discounts enable row level security;
alter table public.payments enable row level security;
alter table public.credit_notes enable row level security;
alter table public.cashier_shifts enable row level security;
create policy bills_sel on public.bills for select to authenticated using (public.has_permission(org_id, branch_id, 'billing', 'view') or (bill_type = 'pharmacy' and public.has_permission(org_id, branch_id, 'pharmacy', 'view')));
create policy bill_items_sel on public.bill_items for select to authenticated using (public.has_permission(org_id, branch_id, 'billing', 'view') or public.has_permission(org_id, branch_id, 'pharmacy', 'view'));
create policy bill_disc_sel on public.bill_discounts for select to authenticated using (public.has_permission(org_id, branch_id, 'billing', 'view'));
create policy payments_sel on public.payments for select to authenticated using (public.has_permission(org_id, branch_id, 'billing', 'view') or received_by = auth.uid());
create policy cn_sel on public.credit_notes for select to authenticated using (public.has_permission(org_id, branch_id, 'billing', 'view'));
create policy shifts_sel on public.cashier_shifts for select to authenticated using (cashier_id = auth.uid() or public.has_permission(org_id, branch_id, 'billing', 'approve'));
grant select on public.bills, public.bill_items, public.bill_discounts, public.payments, public.credit_notes, public.cashier_shifts to authenticated;
create trigger audit_bills after insert or update on public.bills for each row execute function public.tg_audit_row();
create trigger audit_bill_items after insert or update on public.bill_items for each row execute function public.tg_audit_row();
create trigger audit_bill_discounts after insert or update on public.bill_discounts for each row execute function public.tg_audit_row();
create trigger audit_payments after insert on public.payments for each row execute function public.tg_audit_row();
create trigger audit_credit_notes after insert on public.credit_notes for each row execute function public.tg_audit_row();
create trigger audit_cashier_shifts after insert or update on public.cashier_shifts for each row execute function public.tg_audit_row();
