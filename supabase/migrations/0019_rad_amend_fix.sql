-- Allow saving an amendment draft on a signed radiology study.
create or replace function public.rad_save_report(_req uuid, _sections jsonb, _impression text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.radiology_requests; rep public.radiology_reports;
begin
  select * into r from public.radiology_requests where id = _req for update;
  if not public.has_permission(r.org_id, r.branch_id, 'radiology', 'approve') then raise exception 'Only a radiologist can report' using errcode = '42501'; end if;
  if r.status not in ('performed','reported','signed') then raise exception 'The study has not been performed yet'; end if;
  if r.status = 'signed' and not exists (select 1 from public.radiology_reports where request_id = _req and status = 'draft') then raise exception 'Report is signed. Use Amend to change it.'; end if;
  select * into rep from public.radiology_reports where request_id = _req and status = 'draft';
  if rep.id is null then
    insert into public.radiology_reports(org_id, branch_id, request_id, version, sections, impression)
    values (r.org_id, r.branch_id, _req, coalesce((select max(version) from public.radiology_reports where request_id = _req), 0) + 1, _sections, _impression)
    returning * into rep;
  else
    update public.radiology_reports set sections = _sections, impression = _impression where id = rep.id;
  end if;
  perform set_config('cureos.rad', 'on', true);
  update public.radiology_requests set status = 'reported' where id = _req and status = 'performed';
  perform set_config('cureos.rad', 'off', true);
  return rep.id;
end; $$;
