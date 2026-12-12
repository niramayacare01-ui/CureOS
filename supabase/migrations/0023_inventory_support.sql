-- P19 Central stores, assets, CSSD, linen, housekeeping, diet and biomedical waste.
insert into public.modules(key, name, sort) values ('support','Support services',22) on conflict (key) do nothing;
select public.grant_role_defaults(o.id, '{
  "org_admin": {"support":"view,create,edit,approve,export,print"},
  "branch_admin": {"inventory":"view,approve","support":"view,approve"},
  "store_keeper": {"inventory":"view,create,edit,print"},
  "nurse": {"inventory":"view,create","support":"view,create,edit"},
  "doctor": {"support":"view"},
  "quality_officer": {"support":"view","inventory":"view"}
}'::jsonb) from public.organisations o;
create or replace function public.grant_defaults_v4(_org uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.grant_role_defaults(_org, '{"org_admin": {"support":"view,create,edit,approve,export,print"}, "branch_admin": {"inventory":"view,approve","support":"view,approve"}, "nurse": {"inventory":"view,create","support":"view,create,edit"}, "doctor": {"support":"view"}, "quality_officer": {"support":"view","inventory":"view"}}'::jsonb);
end; $$;
revoke all on function public.grant_defaults_v4(uuid) from public, anon, authenticated;
create or replace function public.tg_org_seed_roles() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.seed_default_roles(new.id); perform public.grant_defaults_v2(new.id); perform public.grant_defaults_v3(new.id); perform public.grant_defaults_v4(new.id); return new; end; $$;

-- ---------- item master and ledger ----------
create table public.store_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  code text not null, name text not null,
  category text not null check (category in ('consumable','surgical','linen','stationery','housekeeping','lab','other')),
  unit text not null default 'nos', reorder_level int not null default 0 check (reorder_level >= 0),
  rate_paise bigint not null default 0 check (rate_paise >= 0),
  is_active boolean not null default true,
  unique (org_id, code)
);
alter table public.store_items enable row level security;
create policy si_sel on public.store_items for select to authenticated using (public.is_org_member(org_id) or public.is_platform_admin());
create policy si_ins on public.store_items for insert to authenticated with check (public.has_permission(org_id, null, 'inventory', 'edit'));
create policy si_upd on public.store_items for update to authenticated using (public.has_permission(org_id, null, 'inventory', 'edit')) with check (public.has_permission(org_id, null, 'inventory', 'edit'));
grant select, insert, update on public.store_items to authenticated;
create trigger audit_si after insert or update on public.store_items for each row execute function public.tg_audit_row();

create table public.store_ledger (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  item_id uuid not null references public.store_items(id),
  qty_change numeric not null check (qty_change <> 0),
  reason text not null check (reason in ('receipt','issue','return','adjustment','writeoff')),
  department_id uuid references public.departments(id),       -- set for issue/return: the consuming department
  ref_type text, ref_id uuid, note text,
  created_by uuid default auth.uid(), at timestamptz not null default now(),
  check ((reason in ('issue','return')) = (department_id is not null))
);
create index store_ledger_item on public.store_ledger(branch_id, item_id);
create trigger store_ledger_no_change before update or delete on public.store_ledger for each row execute function public.tg_ledger_immutable();
alter table public.store_ledger enable row level security;
create policy sl_sel on public.store_ledger for select to authenticated using (public.has_permission(org_id, branch_id, 'inventory', 'view'));
grant select on public.store_ledger to authenticated;

create view public.store_stock with (security_invoker = true) as
  select l.org_id, l.branch_id, l.item_id, sum(l.qty_change) as qty from public.store_ledger l group by l.org_id, l.branch_id, l.item_id;
grant select on public.store_stock to authenticated;

create or replace function public.store_qty(_branch uuid, _item uuid) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty_change), 0) from public.store_ledger where branch_id = _branch and item_id = _item $$;
revoke all on function public.store_qty(uuid, uuid) from public, anon;
grant execute on function public.store_qty(uuid, uuid) to authenticated;

create or replace function public.store_adjust(_branch uuid, _item uuid, _qty numeric, _reason text, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'inventory', 'approve') then raise exception 'Stock adjustments need approval rights' using errcode = '42501'; end if;
  if _reason not in ('adjustment','writeoff') then raise exception 'Unknown reason'; end if;
  if coalesce(trim(_note), '') = '' then raise exception 'Give a reason for the adjustment'; end if;
  if _reason = 'writeoff' and _qty >= 0 then raise exception 'A write-off reduces stock'; end if;
  if public.store_qty(_branch, _item) + _qty < 0 then raise exception 'Stock cannot go below zero'; end if;
  if not exists (select 1 from public.store_items where id = _item and org_id = org) then raise exception 'Unknown item'; end if;
  insert into public.store_ledger(org_id, branch_id, item_id, qty_change, reason, note) values (org, _branch, _item, _qty, _reason, trim(_note));
end; $$;
grant execute on function public.store_adjust(uuid, uuid, numeric, text, text) to authenticated;

-- ---------- indents (department -> store) ----------
create table public.indents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  indent_no text not null,
  department_id uuid not null references public.departments(id),
  status text not null default 'submitted' check (status in ('submitted','approved','rejected','issued','partly_issued','cancelled')),
  note text,
  requested_by uuid not null default auth.uid(), requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text,
  unique (org_id, indent_no)
);
create table public.indent_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  indent_id uuid not null references public.indents(id),
  item_id uuid not null references public.store_items(id),
  qty_requested numeric not null check (qty_requested > 0),
  qty_approved numeric check (qty_approved is null or qty_approved >= 0),
  qty_issued numeric not null default 0 check (qty_issued >= 0),
  unique (indent_id, item_id)
);
alter table public.indents enable row level security; alter table public.indent_items enable row level security;
create policy ind_sel on public.indents for select to authenticated using (public.has_permission(org_id, branch_id, 'inventory', 'view'));
create policy indi_sel on public.indent_items for select to authenticated using (public.has_permission(org_id, branch_id, 'inventory', 'view'));
grant select on public.indents, public.indent_items to authenticated;
create trigger audit_ind after insert or update on public.indents for each row execute function public.tg_audit_row();

create or replace function public.raise_indent(_branch uuid, _dept uuid, _items jsonb, _note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare org uuid; iid uuid; x jsonb;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'inventory', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.departments where id = _dept and org_id = org) then raise exception 'Unknown department'; end if;
  if jsonb_array_length(coalesce(_items, '[]')) = 0 then raise exception 'Add at least one item'; end if;
  insert into public.indents(org_id, branch_id, indent_no, department_id, note) values (org, _branch, public.next_number(org, _branch, 'ind'), _dept, nullif(trim(_note), '')) returning id into iid;
  for x in select * from jsonb_array_elements(_items) loop
    if not exists (select 1 from public.store_items where id = (x->>'item_id')::uuid and org_id = org and is_active) then raise exception 'Unknown item'; end if;
    insert into public.indent_items(org_id, branch_id, indent_id, item_id, qty_requested) values (org, _branch, iid, (x->>'item_id')::uuid, (x->>'qty')::numeric);
  end loop;
  return iid;
end; $$;
grant execute on function public.raise_indent(uuid, uuid, jsonb, text) to authenticated;

create or replace function public.decide_indent(_indent uuid, _approve boolean, _qtys jsonb, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.indents; x record;
begin
  select * into i from public.indents where id = _indent for update;
  if not public.has_permission(i.org_id, i.branch_id, 'inventory', 'approve') then raise exception 'Only an approver can decide indents' using errcode = '42501'; end if;
  if i.requested_by = auth.uid() and not public.is_org_admin(i.org_id) then raise exception 'You cannot approve your own indent'; end if;
  if i.status <> 'submitted' then raise exception 'This indent was already decided'; end if;
  if not _approve and coalesce(trim(_note), '') = '' then raise exception 'Give a reason for rejecting'; end if;
  if _approve then
    for x in select * from public.indent_items where indent_id = _indent loop
      update public.indent_items set qty_approved = least(qty_requested, greatest(0, coalesce((_qtys->>x.id::text)::numeric, qty_requested))) where id = x.id;
    end loop;
  end if;
  update public.indents set status = case when _approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(_note), '') where id = _indent;
end; $$;
grant execute on function public.decide_indent(uuid, boolean, jsonb, text) to authenticated;

-- issuing writes one ledger line per item, tagged with the consuming department
create or replace function public.issue_indent(_indent uuid, _qtys jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare i public.indents; x record; q numeric; any_short boolean := false; total numeric := 0;
begin
  select * into i from public.indents where id = _indent for update;
  if not public.has_permission(i.org_id, i.branch_id, 'inventory', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if i.status not in ('approved','partly_issued') then raise exception 'Only approved indents can be issued'; end if;
  for x in select * from public.indent_items where indent_id = _indent for update loop
    q := coalesce((_qtys->>x.id::text)::numeric, x.qty_approved - x.qty_issued);
    if q < 0 or q > x.qty_approved - x.qty_issued then raise exception 'Cannot issue more than approved'; end if;
    if q > 0 then
      if public.store_qty(i.branch_id, x.item_id) < q then raise exception 'Not enough stock for %', (select name from public.store_items where id = x.item_id); end if;
      insert into public.store_ledger(org_id, branch_id, item_id, qty_change, reason, department_id, ref_type, ref_id) values (i.org_id, i.branch_id, x.item_id, -q, 'issue', i.department_id, 'indent', _indent);
      update public.indent_items set qty_issued = qty_issued + q where id = x.id;
      total := total + q;
    end if;
    if x.qty_issued + q < x.qty_approved then any_short := true; end if;
  end loop;
  if total = 0 then raise exception 'Nothing to issue'; end if;
  update public.indents set status = case when any_short then 'partly_issued' else 'issued' end where id = _indent;
end; $$;
grant execute on function public.issue_indent(uuid, jsonb) to authenticated;

create or replace function public.return_to_store(_branch uuid, _dept uuid, _item uuid, _qty numeric, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare org uuid; issued numeric;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'inventory', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if _qty <= 0 then raise exception 'Enter a quantity'; end if;
  select -coalesce(sum(qty_change), 0) into issued from public.store_ledger where branch_id = _branch and item_id = _item and department_id = _dept;
  if _qty > issued then raise exception 'The department has only % of this item on issue', issued; end if;
  insert into public.store_ledger(org_id, branch_id, item_id, qty_change, reason, department_id, note) values (org, _branch, _item, _qty, 'return', _dept, nullif(trim(_note), ''));
end; $$;
grant execute on function public.return_to_store(uuid, uuid, uuid, numeric, text) to authenticated;

-- ---------- purchase orders and receipts (general stores; pharmacy keeps its own) ----------
create table public.store_pos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  po_no text not null,
  supplier_id uuid not null references public.suppliers(id),
  status text not null default 'draft' check (status in ('draft','approved','partly_received','received','cancelled')),
  items jsonb not null,                        -- [{item_id, qty, rate_paise, received}]
  total_paise bigint not null default 0,
  created_by uuid not null default auth.uid(), created_at timestamptz not null default now(),
  approved_by uuid, approved_at timestamptz,
  unique (org_id, po_no)
);
create table public.store_receipts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  grn_no text not null, po_id uuid not null references public.store_pos(id),
  invoice_no text not null, invoice_date date, items jsonb not null,
  received_by uuid not null default auth.uid(), received_at timestamptz not null default now(),
  unique (org_id, grn_no)
);
alter table public.store_pos enable row level security; alter table public.store_receipts enable row level security;
create policy spo_sel on public.store_pos for select to authenticated using (public.has_permission(org_id, branch_id, 'inventory', 'view'));
create policy sgr_sel on public.store_receipts for select to authenticated using (public.has_permission(org_id, branch_id, 'inventory', 'view'));
grant select on public.store_pos, public.store_receipts to authenticated;
create trigger audit_spo after insert or update on public.store_pos for each row execute function public.tg_audit_row();
create trigger audit_sgr after insert on public.store_receipts for each row execute function public.tg_audit_row();

create or replace function public.create_store_po(_branch uuid, _supplier uuid, _items jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare org uuid; pid uuid; x jsonb; clean jsonb := '[]'; tot bigint := 0;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'inventory', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.suppliers where id = _supplier and org_id = org) then raise exception 'Unknown supplier'; end if;
  if jsonb_array_length(coalesce(_items, '[]')) = 0 then raise exception 'Add at least one item'; end if;
  for x in select * from jsonb_array_elements(_items) loop
    if not exists (select 1 from public.store_items where id = (x->>'item_id')::uuid and org_id = org) then raise exception 'Unknown item'; end if;
    if (x->>'qty')::numeric <= 0 or (x->>'rate_paise')::bigint < 0 then raise exception 'Check quantities and rates'; end if;
    clean := clean || jsonb_build_object('item_id', x->>'item_id', 'qty', (x->>'qty')::numeric, 'rate_paise', (x->>'rate_paise')::bigint, 'received', 0);
    tot := tot + round((x->>'qty')::numeric * (x->>'rate_paise')::bigint);
  end loop;
  insert into public.store_pos(org_id, branch_id, po_no, supplier_id, items, total_paise) values (org, _branch, public.next_number(org, _branch, 'spo'), _supplier, clean, tot) returning id into pid;
  return pid;
end; $$;
grant execute on function public.create_store_po(uuid, uuid, jsonb) to authenticated;

create or replace function public.approve_store_po(_po uuid, _approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare p public.store_pos;
begin
  select * into p from public.store_pos where id = _po for update;
  if not public.has_permission(p.org_id, p.branch_id, 'inventory', 'approve') then raise exception 'Only an approver can approve purchase orders' using errcode = '42501'; end if;
  if p.created_by = auth.uid() and not public.is_org_admin(p.org_id) then raise exception 'You cannot approve your own purchase order'; end if;
  if p.status <> 'draft' then raise exception 'This purchase order was already decided'; end if;
  update public.store_pos set status = case when _approve then 'approved' else 'cancelled' end, approved_by = auth.uid(), approved_at = now() where id = _po;
end; $$;
grant execute on function public.approve_store_po(uuid, boolean) to authenticated;

create or replace function public.receive_store_po(_po uuid, _invoice text, _invoice_date date, _qtys jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare p public.store_pos; x jsonb; q numeric; newitems jsonb := '[]'; got jsonb := '[]'; gid uuid; done boolean := true; i int := 0;
begin
  select * into p from public.store_pos where id = _po for update;
  if not public.has_permission(p.org_id, p.branch_id, 'inventory', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.status not in ('approved','partly_received') then raise exception 'Only approved purchase orders can be received'; end if;
  if coalesce(trim(_invoice), '') = '' then raise exception 'Enter the supplier invoice number'; end if;
  for x in select * from jsonb_array_elements(p.items) loop
    q := coalesce((_qtys->>(x->>'item_id'))::numeric, 0);
    if q < 0 or q > (x->>'qty')::numeric - (x->>'received')::numeric then raise exception 'Cannot receive more than ordered'; end if;
    if q > 0 then got := got || jsonb_build_object('item_id', x->>'item_id', 'qty', q, 'rate_paise', x->'rate_paise'); end if;
    if (x->>'received')::numeric + q < (x->>'qty')::numeric then done := false; end if;
    newitems := newitems || jsonb_set(x, '{received}', to_jsonb((x->>'received')::numeric + q));
  end loop;
  if jsonb_array_length(got) = 0 then raise exception 'Enter received quantities'; end if;
  insert into public.store_receipts(org_id, branch_id, grn_no, po_id, invoice_no, invoice_date, items) values (p.org_id, p.branch_id, public.next_number(p.org_id, p.branch_id, 'sgrn'), _po, trim(_invoice), _invoice_date, got) returning id into gid;
  insert into public.store_ledger(org_id, branch_id, item_id, qty_change, reason, ref_type, ref_id)
    select p.org_id, p.branch_id, (g->>'item_id')::uuid, (g->>'qty')::numeric, 'receipt', 'grn', gid from jsonb_array_elements(got) g;
  update public.store_pos set items = newitems, status = case when done then 'received' else 'partly_received' end where id = _po;
  return gid;
end; $$;
grant execute on function public.receive_store_po(uuid, text, date, jsonb) to authenticated;

-- department consumption report straight from the ledger, with the indent cross-check
create or replace function public.dept_consumption(_branch uuid, _from date, _to date)
returns table(department_id uuid, department text, item_id uuid, item text, unit text, issued numeric, returned numeric, net numeric, value_paise bigint, indent_issued numeric)
language sql stable security definer set search_path = public as $$
  select d.id, d.name, i.id, i.name, i.unit,
    sum(-l.qty_change) filter (where l.reason = 'issue'), coalesce(sum(l.qty_change) filter (where l.reason = 'return'), 0), sum(-l.qty_change),
    round(sum(-l.qty_change) * i.rate_paise)::bigint,
    (select coalesce(sum(ii.qty_issued), 0) from public.indent_items ii join public.indents n on n.id = ii.indent_id
       where n.branch_id = _branch and n.department_id = d.id and ii.item_id = i.id
         and exists (select 1 from public.store_ledger x where x.ref_id = n.id and x.item_id = i.id and (x.at at time zone 'Asia/Kolkata')::date between _from and _to))
  from public.store_ledger l join public.departments d on d.id = l.department_id join public.store_items i on i.id = l.item_id
  where l.branch_id = _branch and l.reason in ('issue','return') and (l.at at time zone 'Asia/Kolkata')::date between _from and _to
    and public.has_permission(l.org_id, _branch, 'inventory', 'view')
  group by d.id, d.name, i.id, i.name, i.unit, i.rate_paise order by d.name, i.name;
$$;
grant execute on function public.dept_consumption(uuid, date, date) to authenticated;

-- ---------- biomedical assets ----------
create table public.assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  tag text not null, name text not null,
  department_id uuid references public.departments(id),
  make text, model text, serial_no text, purchase_date date, cost_paise bigint, vendor text,
  warranty_until date, amc_until date,
  maintenance_every_days int check (maintenance_every_days is null or maintenance_every_days > 0),
  calibration_every_days int check (calibration_every_days is null or calibration_every_days > 0),
  next_maintenance_due date, next_calibration_due date,
  status text not null default 'in_use' check (status in ('in_use','under_repair','out_of_service','condemned')),
  created_at timestamptz not null default now(),
  unique (org_id, tag)
);
create table public.asset_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  asset_id uuid not null references public.assets(id),
  kind text not null check (kind in ('maintenance','calibration','breakdown','repair','condemned')),
  done_on date not null, by_vendor text, result text, certificate_no text, cost_paise bigint, note text,
  recorded_by uuid not null default auth.uid(), at timestamptz not null default now()
);
select public.apply_rls('assets', 'inventory');
alter table public.asset_events enable row level security;
create policy ae_sel on public.asset_events for select to authenticated using (public.has_permission(org_id, branch_id, 'inventory', 'view'));
grant select on public.asset_events to authenticated;
create trigger audit_ae after insert on public.asset_events for each row execute function public.tg_audit_row();

create or replace function public.record_asset_event(_asset uuid, _kind text, _on date, _vendor text, _result text, _cert text, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.assets;
begin
  select * into a from public.assets where id = _asset for update;
  if not public.has_permission(a.org_id, a.branch_id, 'inventory', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if _on is null or _on > public.ist_today() then raise exception 'Enter the date it was done (not in the future)'; end if;
  if _kind = 'calibration' and coalesce(trim(_cert), '') = '' then raise exception 'Enter the calibration certificate number'; end if;
  insert into public.asset_events(org_id, branch_id, asset_id, kind, done_on, by_vendor, result, certificate_no, note) values (a.org_id, a.branch_id, _asset, _kind, _on, nullif(trim(_vendor), ''), nullif(trim(_result), ''), nullif(trim(_cert), ''), nullif(trim(_note), ''));
  update public.assets set
    next_maintenance_due = case when _kind = 'maintenance' and maintenance_every_days is not null then _on + maintenance_every_days else next_maintenance_due end,
    next_calibration_due = case when _kind = 'calibration' and calibration_every_days is not null then _on + calibration_every_days else next_calibration_due end,
    status = case _kind when 'breakdown' then 'under_repair' when 'repair' then 'in_use' when 'condemned' then 'condemned' else status end
  where id = _asset;
end; $$;
grant execute on function public.record_asset_event(uuid, text, date, text, text, text, text) to authenticated;

-- ---------- CSSD ----------
create table public.cssd_cycles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  cycle_no text not null, sterilizer text not null,
  method text not null check (method in ('steam','eto','plasma','dry_heat')),
  load_items text not null,
  started_at timestamptz not null default now(), ended_at timestamptz,
  temperature_c numeric, pressure text, exposure_min int,
  chemical_indicator text check (chemical_indicator in ('pass','fail')),
  biological_indicator text check (biological_indicator in ('pass','fail','pending','not_done')),
  status text not null default 'running' check (status in ('running','released','failed')),
  released_by uuid, released_at timestamptz, note text,
  started_by uuid not null default auth.uid(),
  unique (org_id, cycle_no)
);
alter table public.cssd_cycles enable row level security;
create policy cssd_sel on public.cssd_cycles for select to authenticated using (public.has_permission(org_id, branch_id, 'support', 'view'));
grant select on public.cssd_cycles to authenticated;
create trigger audit_cssd after insert or update on public.cssd_cycles for each row execute function public.tg_audit_row();
create or replace function public.cssd_start(_branch uuid, _sterilizer text, _method text, _load text) returns uuid
language plpgsql security definer set search_path = public as $$
declare org uuid; cid uuid;
begin
  select org_id into org from public.branches where id = _branch;
  if not public.has_permission(org, _branch, 'support', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(trim(_load), '') = '' or coalesce(trim(_sterilizer), '') = '' then raise exception 'Enter the sterilizer and the load'; end if;
  insert into public.cssd_cycles(org_id, branch_id, cycle_no, sterilizer, method, load_items) values (org, _branch, public.next_number(org, _branch, 'cssd'), trim(_sterilizer), _method, trim(_load)) returning id into cid;
  return cid;
end; $$;
grant execute on function public.cssd_start(uuid, text, text, text) to authenticated;
create or replace function public.cssd_finish(_cycle uuid, _temp numeric, _pressure text, _minutes int, _ci text, _bi text, _note text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.cssd_cycles; ok boolean;
begin
  select * into c from public.cssd_cycles where id = _cycle for update;
  if not public.has_permission(c.org_id, c.branch_id, 'support', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if c.status <> 'running' then raise exception 'This cycle is already finished'; end if;
  if _ci is null then raise exception 'Record the chemical indicator result'; end if;
  ok := _ci = 'pass' and coalesce(_bi, 'not_done') <> 'fail';
  update public.cssd_cycles set ended_at = now(), temperature_c = _temp, pressure = nullif(trim(_pressure), ''), exposure_min = _minutes,
    chemical_indicator = _ci, biological_indicator = coalesce(_bi, 'not_done'), note = nullif(trim(_note), ''),
    status = case when ok then 'released' else 'failed' end, released_by = case when ok then auth.uid() end, released_at = case when ok then now() end
  where id = _cycle;
end; $$;
grant execute on function public.cssd_finish(uuid, numeric, text, int, text, text, text) to authenticated;

-- ---------- linen, housekeeping, waste ----------
create table public.linen_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  ward_id uuid references public.wards(id),
  item text not null, qty int not null check (qty > 0),
  movement text not null check (movement in ('to_laundry','from_laundry','condemned','new_issue')),
  soiled boolean not null default false, note text,
  logged_by uuid not null default auth.uid(), at timestamptz not null default now()
);
create table public.housekeeping_tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  area text not null, bed_id uuid references public.beds(id),
  task text not null, priority text not null default 'routine' check (priority in ('routine','urgent')),
  status text not null default 'open' check (status in ('open','done')),
  created_by uuid not null default auth.uid(), created_at timestamptz not null default now(),
  done_by uuid, done_at timestamptz
);
create table public.bmw_logs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  log_date date not null default public.ist_today(),
  department_id uuid references public.departments(id),
  category text not null check (category in ('yellow','red','white','blue')),
  bags int not null default 1 check (bags > 0),
  weight_kg numeric not null check (weight_kg > 0),
  handed_to text, manifest_no text, note text,
  logged_by uuid not null default auth.uid(), at timestamptz not null default now()
);
alter table public.linen_log enable row level security; alter table public.housekeeping_tasks enable row level security; alter table public.bmw_logs enable row level security;
create policy linen_sel on public.linen_log for select to authenticated using (public.has_permission(org_id, branch_id, 'support', 'view'));
create policy linen_ins on public.linen_log for insert to authenticated with check (public.has_permission(org_id, branch_id, 'support', 'create') and public.branch_in_org(branch_id, org_id) and logged_by = auth.uid());
create policy hk_sel on public.housekeeping_tasks for select to authenticated using (public.has_permission(org_id, branch_id, 'support', 'view'));
create policy hk_ins on public.housekeeping_tasks for insert to authenticated with check (public.has_permission(org_id, branch_id, 'support', 'create') and public.branch_in_org(branch_id, org_id) and status = 'open');
create policy bmw_sel on public.bmw_logs for select to authenticated using (public.has_permission(org_id, branch_id, 'support', 'view'));
create policy bmw_ins on public.bmw_logs for insert to authenticated with check (public.has_permission(org_id, branch_id, 'support', 'create') and public.branch_in_org(branch_id, org_id) and logged_by = auth.uid());
grant select, insert on public.linen_log, public.housekeeping_tasks, public.bmw_logs to authenticated;
create trigger audit_linen after insert on public.linen_log for each row execute function public.tg_audit_row();
create trigger audit_hk after insert or update on public.housekeeping_tasks for each row execute function public.tg_audit_row();
create trigger audit_bmw after insert on public.bmw_logs for each row execute function public.tg_audit_row();

-- bed cleaning becomes a housekeeping task automatically; finishing it frees the bed
create or replace function public.tg_bed_cleaning_task() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cleaning' and old.status is distinct from 'cleaning' and not exists (select 1 from public.housekeeping_tasks where bed_id = new.id and status = 'open') then
    insert into public.housekeeping_tasks(org_id, branch_id, area, bed_id, task, priority, created_by)
    values (new.org_id, new.branch_id, 'Bed ' || new.code, new.id, 'Terminal cleaning after discharge / transfer', 'urgent', coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid));
  end if;
  return new;
end; $$;
create trigger bed_cleaning_task after update of status on public.beds for each row execute function public.tg_bed_cleaning_task();
alter table public.housekeeping_tasks alter column created_by drop not null;

create or replace function public.complete_housekeeping(_task uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t public.housekeeping_tasks;
begin
  select * into t from public.housekeeping_tasks where id = _task for update;
  if not public.has_permission(t.org_id, t.branch_id, 'support', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  if t.status = 'done' then raise exception 'Already done'; end if;
  update public.housekeeping_tasks set status = 'done', done_by = auth.uid(), done_at = now() where id = _task;
  if t.bed_id is not null then update public.beds set status = 'vacant' where id = t.bed_id and status = 'cleaning'; end if;
end; $$;
grant execute on function public.complete_housekeeping(uuid) to authenticated;

-- ---------- diet orders, linked to admissions ----------
create table public.diet_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id),
  branch_id uuid not null references public.branches(id),
  admission_id uuid not null references public.admissions(id),
  diet text not null check (diet in ('normal','soft','liquid','clear_liquid','diabetic','renal','low_salt','high_protein','nil_by_mouth','ryles_tube')),
  instructions text,
  status text not null default 'active' check (status in ('active','stopped')),
  ordered_by uuid not null default auth.uid(), ordered_at timestamptz not null default now(),
  stopped_by uuid, stopped_at timestamptz
);
create unique index one_active_diet on public.diet_orders(admission_id) where status = 'active';
alter table public.diet_orders enable row level security;
create policy diet_sel on public.diet_orders for select to authenticated using (public.has_permission(org_id, branch_id, 'support', 'view') or public.has_permission(org_id, branch_id, 'ipd', 'view'));
grant select on public.diet_orders to authenticated;
create trigger audit_diet after insert or update on public.diet_orders for each row execute function public.tg_audit_row();
create or replace function public.order_diet(_adm uuid, _diet text, _instructions text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.admissions;
begin
  select * into a from public.admissions where id = _adm;
  if not (public.has_permission(a.org_id, a.branch_id, 'ipd', 'edit') or public.has_permission(a.org_id, a.branch_id, 'nursing', 'edit')) then raise exception 'not allowed' using errcode = '42501'; end if;
  if a.status not in ('admitted','discharge_ordered') then raise exception 'Patient is not admitted'; end if;
  update public.diet_orders set status = 'stopped', stopped_by = auth.uid(), stopped_at = now() where admission_id = _adm and status = 'active';
  insert into public.diet_orders(org_id, branch_id, admission_id, diet, instructions) values (a.org_id, a.branch_id, _adm, _diet, nullif(trim(_instructions), ''));
end; $$;
grant execute on function public.order_diet(uuid, text, text) to authenticated;
-- diets stop when the patient leaves
create or replace function public.tg_stop_diet() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('discharged','cancelled') and old.status not in ('discharged','cancelled') then
    update public.diet_orders set status = 'stopped', stopped_at = now() where admission_id = new.id and status = 'active';
  end if; return new;
end; $$;
create trigger adm_stop_diet after update of status on public.admissions for each row execute function public.tg_stop_diet();

-- ---------- invented demo data ----------
insert into public.store_items(org_id, code, name, category, unit, reorder_level, rate_paise) select o.id, x.code, x.name, x.cat, x.unit, x.rl, x.rate from public.organisations o,
 (values ('ST-GLV-M','Examination gloves (M), box of 100','consumable','box',20,32000::bigint),('ST-SYR-5','Syringe 5 ml','consumable','nos',500,600::bigint),
         ('ST-GAU-10','Gauze swab 10x10 cm, pack','surgical','pack',100,2500::bigint),('ST-BED-SH','Bed sheet','linen','nos',50,25000::bigint),
         ('ST-HYPO-1','Sodium hypochlorite 1%, 5 L','housekeeping','can',10,45000::bigint),('ST-A4','A4 paper ream','stationery','ream',10,28000::bigint)) x(code, name, cat, unit, rl, rate)
on conflict (org_id, code) do nothing;
insert into public.store_ledger(org_id, branch_id, item_id, qty_change, reason, note)
select b.org_id, b.id, i.id, (i.reorder_level * 3), 'adjustment', 'Opening stock (demo)'
from public.branches b join public.store_items i on i.org_id = b.org_id
where not exists (select 1 from public.store_ledger l where l.branch_id = b.id and l.item_id = i.id);
insert into public.assets(org_id, branch_id, tag, name, make, model, serial_no, maintenance_every_days, calibration_every_days, next_maintenance_due, next_calibration_due)
select b.org_id, b.id, b.code || x.tag, x.name, x.make, x.model, 'DEMO-' || b.code || x.tag, x.me, x.ce, public.ist_today() + x.md, public.ist_today() + x.cd
from public.branches b, (values ('-MON-01','Multipara patient monitor','DemoMed','PM-12',90,365,20,5),('-DEF-01','Defibrillator','DemoMed','DF-3',30,180,-2,40),('-VEN-01','ICU ventilator','DemoAir','V-500',90,365,60,-10)) x(tag, name, make, model, me, ce, md, cd)
on conflict (org_id, tag) do nothing;
