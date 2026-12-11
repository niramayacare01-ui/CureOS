-- Fix IPD medication safety check (rx_check returns jsonb) and add duplicate-order check.
create or replace function public.med_order_create(_adm uuid, _drug uuid, _dose numeric, _unit text, _route text, _freq text, _instructions text,
  _days int, _override text, _verbal_doctor text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.admissions; dr public.drugs; w jsonb; verbal boolean; st public.ipd_settings; oid uuid;
begin
  select * into a from public.admissions where id = _adm;
  if a.status not in ('admitted','discharge_ordered') then raise exception 'Patient is not admitted'; end if;
  verbal := not public.has_permission(a.org_id, a.branch_id, 'ipd', 'approve');
  if verbal then
    if not public.has_permission(a.org_id, a.branch_id, 'nursing', 'create') then raise exception 'not allowed' using errcode = '42501'; end if;
    if coalesce(trim(_verbal_doctor), '') = '' then raise exception 'Name the doctor who gave the verbal order'; end if;
  end if;
  select * into dr from public.drugs where id = _drug and org_id = a.org_id and is_active;
  if dr.id is null then raise exception 'Unknown drug'; end if;
  w := coalesce(public.rx_check(a.patient_id, _drug, _dose, _freq, null, null), '[]');
  select w || coalesce(jsonb_agg(jsonb_build_object('type','duplicate','level','warn','message', format('%s is already ordered for this patient', m.generic_name))), '[]') into w
    from public.ipd_med_orders m join public.drugs d2 on d2.id = m.drug_id
    where m.admission_id = _adm and m.status = 'active' and (m.drug_id = _drug or lower(m.generic_name) = lower(dr.generic_name));
  if jsonb_array_length(w) > 0 and coalesce(trim(_override), '') = '' then
    raise exception 'Safety warnings: %. Enter a reason to override.', (select string_agg(e->>'message', '; ') from jsonb_array_elements(w) e);
  end if;
  select * into st from public.ipd_settings where branch_id = a.branch_id;
  insert into public.ipd_med_orders(org_id, branch_id, admission_id, patient_id, drug_id, generic_name, dose, dose_unit, route, frequency, instructions, stop_at, warnings, override_reason, is_verbal, verbal_doctor, countersign_due_at)
  values (a.org_id, a.branch_id, _adm, a.patient_id, _drug, dr.generic_name, _dose, coalesce(_unit, 'unit'), coalesce(_route, dr.route), _freq, nullif(trim(_instructions), ''),
          case when coalesce(_days, 0) > 0 then now() + make_interval(days => _days) end, w, nullif(trim(_override), ''), verbal, nullif(trim(_verbal_doctor), ''),
          case when verbal then now() + make_interval(hours => coalesce(st.verbal_countersign_hours, 24)) end)
  returning id into oid;
  if jsonb_array_length(w) > 0 then
    insert into public.audit_log(org_id, branch_id, actor_id, action, entity, entity_id, summary, changes)
    values (a.org_id, a.branch_id, auth.uid(), 'create', 'medication_override', oid::text, 'Safety warning overridden: ' || _override, w);
  end if;
  return oid;
end; $$;
