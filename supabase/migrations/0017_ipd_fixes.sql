-- Clean-up of P12 bed-charge accrual: drop dead code, never charge cancelled admissions.
create or replace function public.accrue_bed_charges(_adm uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.admissions; s record; st public.ipd_settings; b uuid; days int; first_stay uuid; cur record;
  svc uuid; t record; g int; rc_name text;
begin
  select * into a from public.admissions where id = _adm;
  if a.id is null or a.status = 'cancelled' then return; end if;
  select * into st from public.ipd_settings where branch_id = a.branch_id;
  b := public.open_bill_for(a.org_id, a.branch_id, a.patient_id, a.visit_id, 'ipd');
  perform set_config('cureos.billing', 'on', true);
  for s in select * from public.bed_stays where admission_id = _adm order by from_at loop
    if first_stay is null then first_stay := s.id; end if;
    days := public.stay_days(s.from_at, coalesce(s.to_at, now()), coalesce(st.day_rule, 'midnight'), coalesce(st.grace_hours, 2));
    select room_service_id, name into svc, rc_name from public.room_classes where id = s.room_class_id;
    select * into cur from public.bill_items where source = 'room' and source_ref = s.id and not is_void;
    if svc is null then continue; end if;
    -- minimum one day per admission, charged to the first bed
    if s.id = first_stay and not exists (select 1 from public.bed_stays x where x.admission_id = _adm and x.id <> s.id and public.stay_days(x.from_at, coalesce(x.to_at, now()), coalesce(st.day_rule,'midnight'), coalesce(st.grace_hours,2)) > 0)
       and days = 0 then days := 1; end if;
    if cur.id is not null and cur.qty = days then continue; end if;
    if cur.id is not null then
      if (select status from public.bills where id = cur.bill_id) <> 'open' then continue; end if;
      update public.bill_items set is_void = true, void_reason = 'Bed days recalculated' where id = cur.id;
    end if;
    if days > 0 then
      select * into t from public.tariff_lookup(svc, a.branch_id, (select patient_category from public.bills where id = b), s.room_class_id, public.ist_today());
      select coalesce(rate_bp, 0) into g from public.gst_rates where id = (select gst_rate_id from public.services where id = svc);
      insert into public.bill_items(org_id, branch_id, bill_id, source, source_ref, service_id, tariff_id, description, qty, unit_price_paise, gst_rate_bp)
      values (a.org_id, a.branch_id, b, 'room', s.id, svc, t.tariff_id,
              'Bed charges: ' || coalesce(rc_name, 'room') || ' (' || (select code from public.beds where id = s.bed_id) || ')' || case when t.tariff_id is null then ' (no tariff set)' else '' end,
              days, coalesce(t.price_paise, 0), coalesce(g, 0));
    end if;
  end loop;
  perform set_config('cureos.billing', 'off', true);
end; $$;
