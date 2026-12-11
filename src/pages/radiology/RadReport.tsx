import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useLoad } from "../../lib/hooks";
import { ageOf, fmtDateTime } from "../../lib/format";
import { Loadable } from "../../components/ui";

export default function RadReport() {
  const { id } = useParams(); const nav = useNavigate();
  const d = useLoad(async () => {
    const r = await supabase.from("radiology_requests").select("id, org_id, branch_id, accession_no, performed_at, radiology_exams(name, template), patients(uhid, full_name, sex, dob)").eq("id", id!).single();
    if (r.error) throw r.error;
    const [rep, ps] = await Promise.all([
      supabase.from("radiology_reports").select("version, sections, impression, signed_at, signed_by, amend_reason").eq("request_id", id!).eq("status", "signed").maybeSingle(),
      supabase.from("print_settings").select("title, address, phone, footer").eq("branch_id", r.data.branch_id).maybeSingle(),
    ]);
    let signer = "";
    if (rep.data?.signed_by) signer = (await supabase.from("profiles").select("full_name").eq("id", rep.data.signed_by).maybeSingle()).data?.full_name ?? "";
    return { r: r.data as any, rep: rep.data as any, ps: ps.data as any, signer };
  }, [id]);
  useEffect(() => { if (d.data?.rep) supabase.rpc("log_event", { _org: d.data.r.org_id, _branch: d.data.r.branch_id, _action: "view", _entity: "radiology_reports", _entity_id: id, _summary: "Opened radiology report" }); }, [d.data, id]);
  async function print() { await supabase.rpc("log_event", { _org: d.data!.r.org_id, _branch: d.data!.r.branch_id, _action: "print", _entity: "radiology_reports", _entity_id: id, _summary: "Printed radiology report" }); window.print(); }
  return (
    <Loadable loading={d.loading} error={d.error}>
      {d.data && (!d.data.rep ? <p>This report is not signed yet.</p> : (
        <div>
          <div className="mb-4 flex gap-2 print:hidden"><button className="btn-secondary" onClick={() => nav(-1)}>Back</button><button className="btn-primary" onClick={print}>Print</button></div>
          <div className="mx-auto max-w-3xl bg-white p-8 shadow print:shadow-none">
            <div className="border-b-2 border-slate-800 pb-2 text-center"><h1 className="text-xl font-bold">{d.data.ps?.title}</h1><p className="text-xs">{d.data.ps?.address} {d.data.ps?.phone && `· ${d.data.ps.phone}`}</p><p className="mt-1 font-semibold">RADIOLOGY REPORT</p></div>
            <div className="my-3 flex justify-between text-sm"><div><b>{d.data.r.patients.full_name}</b> · {d.data.r.patients.sex}/{ageOf(d.data.r.patients.dob)}<br />UHID {d.data.r.patients.uhid}</div><div className="text-right">{d.data.r.accession_no}<br />Performed {fmtDateTime(d.data.r.performed_at)}</div></div>
            <h2 className="mb-2 font-semibold">{d.data.r.radiology_exams.name}</h2>
            {(d.data.r.radiology_exams.template as string[]).map((h) => d.data!.rep.sections?.[h] ? <p key={h} className="mb-2 text-sm"><b>{h}:</b> {d.data!.rep.sections[h]}</p> : null)}
            <p className="mt-3 text-sm"><b>Impression:</b> {d.data.rep.impression}</p>
            {d.data.rep.version > 1 && <p className="mt-2 text-xs text-slate-500">Amended report (version {d.data.rep.version}): {d.data.rep.amend_reason}</p>}
            <div className="mt-10 text-right text-sm"><b>{d.data.signer}</b><br />Electronically signed {fmtDateTime(d.data.rep.signed_at)}</div>
            {d.data.r.radiology_exams.name.toLowerCase().includes("obstetric") && <p className="mt-4 border-t pt-2 text-center text-xs">Disclosure of the sex of the foetus is prohibited under the PC-PNDT Act, 1994.</p>}
          </div>
        </div>))}
    </Loadable>
  );
}
