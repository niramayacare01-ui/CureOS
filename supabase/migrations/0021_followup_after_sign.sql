-- a follow-up can be booked after the summary is signed; nothing else changes
create or replace function public.link_follow_up(_id uuid, _appt uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d public.discharge_summaries; ap public.appointments;
begin
  select * into d from public.discharge_summaries where id = _id for update;
  select * into ap from public.appointments where id = _appt;
  if ap.patient_id is distinct from (select patient_id from public.admissions where id = d.admission_id) then raise exception 'Appointment is for another patient'; end if;
  if not (public.has_permission(d.org_id, d.branch_id, 'appointments', 'create') or public.has_permission(d.org_id, d.branch_id, 'ipd', 'approve')) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.discharge_summaries set follow_up_appt_id = _appt, follow_up_date = ap.appt_date, follow_up_doctor_id = ap.doctor_id where id = _id;
end; $$;
grant execute on function public.link_follow_up(uuid, uuid) to authenticated;
