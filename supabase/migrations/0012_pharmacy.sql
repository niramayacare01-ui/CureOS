-- P09 Pharmacy. Stock changes only through the ledger; stock on hand is the sum of ledger entries.

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid references public.branches(id),
  name text not null, gstin text, phone text, drug_licence text,
  is_active boolean not null default true,
  unique (org_id, name)
);
create table public.reorder_levels (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  drug_id uuid not null references public.drugs(id),
  level int not null check (level >= 0),
  reorder_qty int not null default 0,
  is_active boolean not null default true,
  unique (branch_id, drug_id)
);
select public.apply_master_rls('suppliers');
select public.apply_rls('reorder_levels', 'pharmacy');

create table public.drug_batches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  drug_id uuid not null references public.drugs(id),
  batch_no text not null,
  expiry_date date not null,
  mrp_paise bigint not null check (mrp_paise >= 0),        -- per unit, GST inclusive
  cost_paise bigint not null default 0,
  created_at timestamptz not null default now(),
  unique (branch_id, drug_id, batch_no)
);

create table public.stock_ledger (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  drug_id uuid not null references public.drugs(id),
  batch_id uuid not null references public.drug_batches(id),
  qty_change int not null check (qty_change <> 0),
  reason text not null check (reason in ('grn','dispense','sale','return','transfer_out','transfer_in','adjustment','expiry_writeoff')),
  ref_type text, ref_id uuid,
  note text,
  created_by uuid default auth.uid(),
  at timestamptz not null default now()
);
create index ledger_batch on public.stock_ledger(batch_id);
create or replace function public.tg_ledger_immutable() returns trigger language plpgsql as $$
begin raise exception 'The stock ledger is append-only' using errcode = '42501'; end; $$;
create trigger ledger_no_change before update or delete on public.stock_ledger for each row execute function public.tg_ledger_immutable();

-- stock on hand = sum of ledger
create view public.stock_on_hand with (security_invoker = true) as
  select b.org_id, b.branch_id, b.drug_id, b.id as batch_id, b.batch_no, b.expiry_date, b.mrp_paise, b.cost_paise,
         coalesce(sum(l.qty_change), 0)::int as qty
  from public.drug_batches b left join public.stock_ledger l on l.batch_id = b.id
  group by b.id;
grant select on public.stock_on_hand to authenticated;

create or replace function public.batch_qty(_batch uuid) returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty_change),0)::int from public.stock_ledger where batch_id = _batch $$;

create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  supplier_id uuid not null references public.suppliers(id),
  po_no text,
  status text not null default 'draft' check (status in ('draft','sent','received','cancelled')),
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table public.po_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  po_id uuid not null references public.purchase_orders(id),
  drug_id uuid not null references public.drugs(id),
  qty int not null check (qty > 0),
  rate_paise bigint not null default 0,
  is_active boolean not null default true
);
create table public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  grn_no text not null,
  po_id uuid references public.purchase_orders(id),
  supplier_id uuid not null references public.suppliers(id),
  invoice_no text not null,
  invoice_date date,
  items jsonb not null,
  received_by uuid default auth.uid(),
  received_at timestamptz not null default now()
);
create table public.dispenses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  sale_no text not null,
  kind text not null check (kind in ('rx','otc')),
  patient_id uuid references public.patients(id),
  buyer_name text,
  prescription_id uuid references public.prescriptions(id),
  bill_id uuid references public.bills(id),
  created_by uuid default auth.uid(),
  at timestamptz not null default now()
);
create table public.dispense_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  dispense_id uuid not null references public.dispenses(id),
  drug_id uuid not null references public.drugs(id),
  batch_id uuid not null references public.drug_batches(id),
  qty int not null check (qty > 0),
  mrp_paise bigint not null,
  prescription_item_id uuid references public.prescription_items(id),
  substituted_from uuid references public.drugs(id),
  substitution_reason text,
  returned_qty int not null default 0
);
create table public.controlled_register (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  register text not null check (register in ('H1','NDPS')),
  drug_id uuid not null references public.drugs(id),
  batch_id uuid not null references public.drug_batches(id),
  qty int not null,
  patient_id uuid references public.patients(id),
  patient_name text, prescriber text,
  prescription_id uuid references public.prescriptions(id),
  dispense_id uuid references public.dispenses(id),
  at timestamptz not null default now(),
  recorded_by uuid default auth.uid()
);
create table public.stock_audits (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  status text not null default 'open' check (status in ('open','posted')),
  counts jsonb not null default '[]',    -- [{batch_id, system_qty, counted_qty}]
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  posted_at timestamptz, posted_by uuid
);
create table public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),     -- from
  to_branch_id uuid not null references public.branches(id),
  batch_id uuid not null references public.drug_batches(id),
  qty int not null check (qty > 0),
  created_by uuid default auth.uid(),
  at timestamptz not null default now()
);

-- ---------- RLS: reads by pharmacy.view; writes through functions ----------
do $$ declare t text; begin
  foreach t in array array['drug_batches','stock_ledger','goods_receipts','dispenses','dispense_items','controlled_register','stock_transfers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.has_permission(org_id, branch_id, ''pharmacy'', ''view''))', t||'_sel', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy dispense_items_sel_rx on public.dispense_items for select to authenticated using (public.has_permission(org_id, branch_id, 'prescriptions', 'view'));
select public.apply_rls('purchase_orders', 'pharmacy');
select public.apply_rls('po_items', 'pharmacy');
select public.apply_rls('stock_audits', 'pharmacy');
create trigger audit_goods_receipts after insert on public.goods_receipts for each row execute function public.tg_audit_row();
create trigger audit_dispenses after insert on public.dispenses for each row execute function public.tg_audit_row();
create trigger audit_stock_transfers after insert on public.stock_transfers for each row execute function public.tg_audit_row();

-- ---------- functions ----------
-- goods receipt: creates batches and ledger entries. _items: [{drug_id, batch_no, expiry_date, qty, free_qty, cost_paise, mrp_paise}]
create or replace function public.receive_goods(_branch uuid, _supplier uuid, _po uuid, _invoice text, _invoice_date date, _items jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare org uuid; it jsonb; bid uuid; gid uuid; no text; q int;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'pharmacy', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if jsonb_array_length(_items) = 0 then raise exception 'Add at least one line'; end if;
  no := public.next_number(org, _branch, 'grn');
  insert into public.goods_receipts(org_id, branch_id, grn_no, po_id, supplier_id, invoice_no, invoice_date, items)
  values (org, _branch, no, _po, _supplier, _invoice, _invoice_date, _items) returning id into gid;
  for it in select * from jsonb_array_elements(_items) loop
    if (it->>'expiry_date')::date <= public.ist_today() then raise exception 'Batch % is already expired', it->>'batch_no'; end if;
    q := coalesce((it->>'qty')::int,0) + coalesce((it->>'free_qty')::int,0);
    if q <= 0 then raise exception 'Quantity must be more than zero'; end if;
    insert into public.drug_batches(org_id, branch_id, drug_id, batch_no, expiry_date, mrp_paise, cost_paise)
    values (org, _branch, (it->>'drug_id')::uuid, upper(trim(it->>'batch_no')), (it->>'expiry_date')::date, (it->>'mrp_paise')::bigint, coalesce((it->>'cost_paise')::bigint,0))
    on conflict (branch_id, drug_id, batch_no) do update set mrp_paise = excluded.mrp_paise
    returning id into bid;
    insert into public.stock_ledger(org_id, branch_id, drug_id, batch_id, qty_change, reason, ref_type, ref_id)
    values (org, _branch, (it->>'drug_id')::uuid, bid, q, 'grn', 'goods_receipt', gid);
  end loop;
  if _po is not null then update public.purchase_orders set status = 'received' where id = _po; end if;
  return no;
end; $$;
grant execute on function public.receive_goods(uuid,uuid,uuid,text,date,jsonb) to authenticated;

-- dispense / OTC sale. _items: [{drug_id, qty, batch_id?, prescription_item_id?, substituted_from?, substitution_reason?}]
-- batches are picked first-expiry-first-out; expired batches are never sold.
create or replace function public.dispense(_branch uuid, _kind text, _patient uuid, _buyer text, _rx uuid, _items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare org uuid; rx public.prescriptions; it jsonb; did uuid; no text; need int; take int; b record; bill uuid; dii uuid; d public.drugs; pname text; prescriber text; v uuid;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'pharmacy', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if _kind = 'rx' then
    select * into rx from public.prescriptions where id = _rx;
    if rx.id is null or rx.status <> 'signed' or rx.org_id <> org then raise exception 'Prescription must be signed'; end if;
    _patient := rx.patient_id; v := rx.visit_id;
    select coalesce(p.full_name,'') into prescriber from public.profiles p where p.id = rx.prescriber_id;
  end if;
  if _patient is not null then select full_name into pname from public.patients where id = _patient; end if;
  if _patient is null and coalesce(trim(_buyer),'') = '' then raise exception 'Enter the buyer''s name'; end if;
  no := public.next_number(org, _branch, 'sale');
  if v is not null then
    bill := public.open_bill_for(org, _branch, _patient, v, 'opd');
  else
    insert into public.bills(org_id, branch_id, patient_id, buyer_name, bill_type, patient_category)
    values (org, _branch, _patient, coalesce(pname, _buyer), 'pharmacy', coalesce((select category from public.patients where id = _patient), 'cash')) returning id into bill;
  end if;
  insert into public.dispenses(org_id, branch_id, sale_no, kind, patient_id, buyer_name, prescription_id, bill_id)
  values (org, _branch, no, _kind, _patient, coalesce(pname, _buyer), _rx, bill) returning id into did;

  for it in select * from jsonb_array_elements(_items) loop
    select * into d from public.drugs where id = (it->>'drug_id')::uuid and org_id = org;
    if d.id is null then raise exception 'Unknown drug'; end if;
    if _kind = 'otc' and d.schedule in ('H','H1','X','NDPS') then raise exception '% is a Schedule % drug and needs a prescription', d.generic_name, d.schedule; end if;
    if it ? 'substituted_from' and it->>'substituted_from' is not null and coalesce(trim(it->>'substitution_reason'),'') = '' then
      raise exception 'Give a reason for substituting %', d.generic_name;
    end if;
    need := (it->>'qty')::int;
    if need is null or need <= 0 then raise exception 'Quantity must be more than zero'; end if;
    for b in select s.batch_id, s.qty, s.mrp_paise, s.expiry_date from public.stock_on_hand s
             where s.branch_id = _branch and s.drug_id = d.id and s.qty > 0
               and (it->>'batch_id' is null or s.batch_id = (it->>'batch_id')::uuid)
             order by s.expiry_date, s.batch_id loop
      exit when need = 0;
      if b.expiry_date <= public.ist_today() then
        if it->>'batch_id' is not null then raise exception 'Batch has expired and cannot be sold'; end if;
        continue;
      end if;
      perform 1 from public.drug_batches where id = b.batch_id for update;
      take := least(need, public.batch_qty(b.batch_id));
      if take <= 0 then continue; end if;
      insert into public.dispense_items(org_id, branch_id, dispense_id, drug_id, batch_id, qty, mrp_paise, prescription_item_id, substituted_from, substitution_reason)
      values (org, _branch, did, d.id, b.batch_id, take, b.mrp_paise, nullif(it->>'prescription_item_id','')::uuid, nullif(it->>'substituted_from','')::uuid, nullif(it->>'substitution_reason',''))
      returning id into dii;
      insert into public.stock_ledger(org_id, branch_id, drug_id, batch_id, qty_change, reason, ref_type, ref_id)
      values (org, _branch, d.id, b.batch_id, -take, case when _kind = 'rx' then 'dispense' else 'sale' end, 'dispense', did);
      insert into public.bill_items(org_id, branch_id, bill_id, source, source_ref, description, qty, unit_price_paise, gst_rate_bp, tax_inclusive)
      values (org, _branch, bill, 'pharmacy', dii, d.generic_name || coalesce(' (' || d.brand_name || ')','') || ' ' || d.strength, take, b.mrp_paise, d.gst_rate_bp, true);
      if d.schedule in ('H1','NDPS','X') then
        insert into public.controlled_register(org_id, branch_id, register, drug_id, batch_id, qty, patient_id, patient_name, prescriber, prescription_id, dispense_id)
        values (org, _branch, case when d.schedule = 'H1' then 'H1' else 'NDPS' end, d.id, b.batch_id, take, _patient, pname, prescriber, _rx, did);
      end if;
      need := need - take;
    end loop;
    if need > 0 then raise exception 'Not enough unexpired stock of %', d.generic_name || ' ' || d.strength; end if;
  end loop;

  if _kind = 'rx' then
    perform set_config('cureos.rx', 'on', true);
    update public.prescriptions p set dispense_status = case when not exists (
        select 1 from public.prescription_items i where i.prescription_id = p.id and i.is_active and coalesce(i.qty,0) >
          (select coalesce(sum(di.qty - di.returned_qty),0) from public.dispense_items di where di.prescription_item_id = i.id)) then 'dispensed' else 'partial' end
    where p.id = _rx;
    perform set_config('cureos.rx', 'off', true);
  end if;
  return jsonb_build_object('sale_no', no, 'bill_id', bill, 'dispense_id', did);
end; $$;
grant execute on function public.dispense(uuid,text,uuid,text,uuid,jsonb) to authenticated;

-- return to stock: ledger in; voids the charge share while the bill is open, else a credit note is needed
create or replace function public.pharmacy_return(_item uuid, _qty int, _reason text) returns text
language plpgsql security definer set search_path = public as $$
declare di public.dispense_items; st text; bid uuid;
begin
  select * into di from public.dispense_items where id = _item for update;
  if not public.has_permission(di.org_id, di.branch_id, 'pharmacy', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if _qty <= 0 or _qty > di.qty - di.returned_qty then raise exception 'Return quantity is more than was sold'; end if;
  if coalesce(length(trim(_reason)),0) < 3 then raise exception 'Give a reason'; end if;
  update public.dispense_items set returned_qty = returned_qty + _qty where id = _item;
  insert into public.stock_ledger(org_id, branch_id, drug_id, batch_id, qty_change, reason, ref_type, ref_id, note)
  values (di.org_id, di.branch_id, di.drug_id, di.batch_id, _qty, 'return', 'dispense_item', di.id, _reason);
  select b.status, b.id into st, bid from public.dispenses d join public.bills b on b.id = d.bill_id where d.id = di.dispense_id;
  if st = 'open' then
    perform set_config('cureos.billing', 'on', true);
    update public.bill_items set is_void = true, void_reason = 'Returned: ' || _reason where source = 'pharmacy' and source_ref = _item and not is_void;
    if di.qty - di.returned_qty - _qty > 0 then
      insert into public.bill_items(org_id, branch_id, bill_id, source, description, qty, unit_price_paise, gst_rate_bp, tax_inclusive)
      select org_id, branch_id, bill_id, 'pharmacy', description || ' (after return)', di.qty - di.returned_qty - _qty, unit_price_paise, gst_rate_bp, true
      from public.bill_items where source = 'pharmacy' and source_ref = _item order by created_at desc limit 1;
    end if;
    perform set_config('cureos.billing', 'off', true);
    return 'Returned to stock; the bill was updated.';
  end if;
  return 'Returned to stock. The bill is finalised: issue a credit note from Billing.';
end; $$;
grant execute on function public.pharmacy_return(uuid,int,text) to authenticated;

create or replace function public.transfer_stock(_batch uuid, _to_branch uuid, _qty int) returns void
language plpgsql security definer set search_path = public as $$
declare b public.drug_batches; nb uuid; tid uuid;
begin
  select * into b from public.drug_batches where id = _batch for update;
  if not public.has_permission(b.org_id, b.branch_id, 'pharmacy', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not public.branch_in_org(_to_branch, b.org_id) or _to_branch = b.branch_id then raise exception 'Choose another branch of this organisation'; end if;
  if _qty <= 0 or _qty > public.batch_qty(_batch) then raise exception 'Not enough stock in this batch'; end if;
  insert into public.drug_batches(org_id, branch_id, drug_id, batch_no, expiry_date, mrp_paise, cost_paise)
  values (b.org_id, _to_branch, b.drug_id, b.batch_no, b.expiry_date, b.mrp_paise, b.cost_paise)
  on conflict (branch_id, drug_id, batch_no) do update set mrp_paise = excluded.mrp_paise returning id into nb;
  insert into public.stock_transfers(org_id, branch_id, to_branch_id, batch_id, qty) values (b.org_id, b.branch_id, _to_branch, _batch, _qty) returning id into tid;
  insert into public.stock_ledger(org_id, branch_id, drug_id, batch_id, qty_change, reason, ref_type, ref_id) values
    (b.org_id, b.branch_id, b.drug_id, _batch, -_qty, 'transfer_out', 'stock_transfer', tid),
    (b.org_id, _to_branch, b.drug_id, nb, _qty, 'transfer_in', 'stock_transfer', tid);
end; $$;
grant execute on function public.transfer_stock(uuid,uuid,int) to authenticated;

-- physical stock audit: posting creates adjustment entries for each difference
create or replace function public.post_stock_audit(_audit uuid) returns int
language plpgsql security definer set search_path = public as $$
declare a public.stock_audits; c jsonb; cur int; diff int; n int := 0; bt public.drug_batches;
begin
  select * into a from public.stock_audits where id = _audit for update;
  if not public.has_permission(a.org_id, a.branch_id, 'pharmacy', 'approve') then raise exception 'Posting a stock audit needs pharmacy approval rights' using errcode = '42501'; end if;
  if a.status <> 'open' then raise exception 'Already posted'; end if;
  for c in select * from jsonb_array_elements(a.counts) loop
    select * into bt from public.drug_batches where id = (c->>'batch_id')::uuid and branch_id = a.branch_id;
    if bt.id is null then continue; end if;
    cur := public.batch_qty(bt.id);
    diff := (c->>'counted_qty')::int - cur;
    if diff <> 0 then
      insert into public.stock_ledger(org_id, branch_id, drug_id, batch_id, qty_change, reason, ref_type, ref_id, note)
      values (a.org_id, a.branch_id, bt.drug_id, bt.id, diff, 'adjustment', 'stock_audit', a.id, 'Physical count');
      n := n + 1;
    end if;
  end loop;
  update public.stock_audits set status = 'posted', posted_at = now(), posted_by = auth.uid() where id = _audit;
  return n;
end; $$;
grant execute on function public.post_stock_audit(uuid) to authenticated;

create or replace function public.write_off_expired(_branch uuid) returns int
language plpgsql security definer set search_path = public as $$
declare org uuid; s record; n int := 0;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'pharmacy', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  for s in select * from public.stock_on_hand where branch_id = _branch and qty > 0 and expiry_date <= public.ist_today() loop
    insert into public.stock_ledger(org_id, branch_id, drug_id, batch_id, qty_change, reason, note) values (org, _branch, s.drug_id, s.batch_id, -s.qty, 'expiry_writeoff', 'Expired');
    n := n + 1;
  end loop;
  return n;
end; $$;
grant execute on function public.write_off_expired(uuid) to authenticated;

create or replace function public.tg_po_number() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'sent' and new.po_no is null then new.po_no := public.next_number(new.org_id, new.branch_id, 'po'); end if;
  return new;
end; $$;
create trigger po_number before insert or update on public.purchase_orders for each row execute function public.tg_po_number();
