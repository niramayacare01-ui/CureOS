import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { ageOf, fmtDateTime } from "../../lib/format";
import { Alert, Spinner } from "../../components/ui";

export default function LabReport() {
  const { id = "" } = useParams();
  const [d, setD] = useState<any>(null); const [err, setErr] = useState("");
  useEffect(() => { (async () => {
    const r = await supabase.from("lab_requests").select("*, lab_tests(name, sample_type), patients(uhid, full_name, sex, dob), visits(doctors(name))").eq("id", id).single();
    if (r.error) return setErr(r.error.message);
    const [res, h] = await Promise.all([supabase.from("lab_results").select("*").eq("request_id", id).eq("status", "signed").maybeSingle(), supabase.from("print_settings").select("*").eq("branch_id", r.data.branch_id).maybeSingle()]);
    if (!res.data) return setErr("This report is not signed yet, so it cannot be printed or shared.");
    const signer = res.data.signed_by ? (await supabase.from("profiles").select("full_name").eq("id", res.data.signed_by).maybeSingle()).data : null;
    setD({ r: r.data, res: res.data, h: h.data, signer });
  })(); }, [id]);
  async function print() { await supabase.rpc("log_event", { _org: d.r.org_id, _branch: d.r.branch_id, _action: "print", _entity: "lab_results", _entity_id: d.res.id, _summary: "Printed lab report" }); window.print(); }
  if (err) return <Alert kind="warn">{err}</Alert>; if (!d) return <Spinner />;
  const { r, res, h, signer } = d;
  return (
    <div>
      <div className="no-print mb-4 flex gap-2"><button className="btn-secondary" onClick={() => history.back()}>Back</button><button className="btn-primary" onClick={print}>Print</button></div>
      <div className="print-area mx-auto max-w-[190mm] bg-white p-8 text-sm shadow print:shadow-none">
        <div className="border-b-2 border-slate-800 pb-2 text-center"><p className="text-lg font-bold">{h?.title}</p><p className="text-xs">{h?.address} · {h?.phone}</p><p className="mt-1 font-semibold">LABORATORY REPORT</p></div>
        <div className="my-3 grid grid-cols-2 text-xs"><p><strong>{r.patients.full_name}</strong> · {r.patients.sex}/{ageOf(r.patients.dob)}<br />UHID {r.patients.uhid}<br />Referred by {r.visits?.doctors?.name ?? "—"}</p><p className="text-right">Sample {r.sample_no} ({r.lab_tests.sample_type})<br />Collected {fmtDateTime(r.collected_at)}<br />Reported {fmtDateTime(res.signed_at)}</p></div>
        <p className="mb-2 font-semibold">{r.lab_tests.name}{res.version > 1 ? ` — amended (version ${res.version})` : ""}</p>
        <table className="w-full text-xs"><thead><tr className="border-b border-slate-400 text-left"><th className="py-1">Investigation</th><th>Result</th><th>Unit</th><th>Biological reference interval</th></tr></thead>
          <tbody>{(res.vals as any[]).map((v) => <tr key={v.parameter_id} className="border-b border-slate-100"><td className="py-1">{v.name}</td><td className={v.flag && v.flag !== "N" ? "font-bold" : ""}>{v.value} {v.flag && v.flag !== "N" ? v.flag : ""}</td><td>{v.unit}</td><td>{v.low ?? ""}{v.low != null || v.high != null ? " – " : ""}{v.high ?? ""}</td></tr>)}</tbody></table>
        {res.amendment_reason && <p className="mt-2 text-xs">Amendment: {res.amendment_reason}</p>}
        <div className="mt-12 text-right text-xs"><p className="font-semibold">{signer?.full_name ?? "Pathologist"}</p><p>Electronically signed {fmtDateTime(res.signed_at)}</p></div>
        <p className="mt-6 border-t pt-2 text-center text-[10px] text-slate-500">L = low, H = high, LL/HH = critical. {h?.footer ?? ""}</p>
      </div>
    </div>
  );
}
