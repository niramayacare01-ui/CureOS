import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import QRCode from "qrcode";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { ageOf, fmtDay, fmtDateTime } from "../../lib/format";
import { Spinner, Alert } from "../../components/ui";

export default function RxPrint() {
  const { visitId = "" } = useParams();
  const a = useAuth();
  const [d, setD] = useState<any>(null); const [err, setErr] = useState(""); const [qr, setQr] = useState("");
  useEffect(() => { (async () => {
    const v = await supabase.from("visits").select("*, doctors(name, qualification, registration_no, specialty), patients(uhid, full_name, sex, dob, mobile)").eq("id", visitId).single();
    if (v.error) return setErr(v.error.message);
    const [n, rx, h] = await Promise.all([
      supabase.from("encounter_notes").select("*").eq("visit_id", visitId).maybeSingle(),
      supabase.from("prescriptions").select("*, prescription_items(*)").eq("visit_id", visitId).maybeSingle(),
      supabase.from("print_settings").select("*").eq("branch_id", v.data.branch_id).maybeSingle(),
    ]);
    const vit = await supabase.from("vitals").select("*").eq("visit_id", visitId).order("recorded_at", { ascending: false }).limit(1).maybeSingle();
    if (rx.data?.rx_no) setQr(await QRCode.toDataURL(`${rx.data.rx_no}|${v.data.patients.uhid}`, { margin: 0, width: 96 }));
    setD({ v: v.data, n: n.data, rx: rx.data, h: h.data, vit: vit.data });
  })(); }, [visitId]);
  async function print() { await supabase.rpc("log_event", { _org: d.v.org_id, _branch: d.v.branch_id, _action: "print", _entity: "prescriptions", _entity_id: d.rx?.id ?? visitId, _summary: "Printed prescription" }); window.print(); }
  if (err) return <Alert kind="error">{err}</Alert>;
  if (!d) return <Spinner />;
  const { v, n, rx, h, vit } = d; const items = (rx?.prescription_items ?? []).filter((i: any) => i.is_active);
  return (
    <div>
      <div className="no-print mb-4 flex gap-2"><Link className="btn-secondary" to={`/opd/${visitId}`}>Back</Link><button className="btn-primary" onClick={print} disabled={rx?.status !== "signed"}>Print</button>{rx?.status !== "signed" && <span className="text-sm text-amber-700">Sign the prescription before printing.</span>}</div>
      <div className="print-area mx-auto max-w-[190mm] bg-white p-8 text-sm text-slate-900 shadow print:shadow-none">
        <div className="flex justify-between border-b-2 border-slate-800 pb-2"><div><p className="text-lg font-bold">{h?.title ?? a.currentOrg?.name}</p><p className="text-xs">{h?.address}</p><p className="text-xs">{h?.phone} {h?.registration ? `· Reg. ${h.registration}` : ""}</p></div>
          <div className="text-right"><p className="font-semibold">{v.doctors?.name}</p><p className="text-xs">{v.doctors?.qualification}</p><p className="text-xs">{v.doctors?.specialty}</p>{v.doctors?.registration_no && <p className="text-xs">Reg. No. {v.doctors.registration_no}</p>}</div></div>
        <div className="my-3 flex justify-between text-xs"><p><strong>{v.patients.full_name}</strong> · {v.patients.sex}/{ageOf(v.patients.dob)} · UHID {v.patients.uhid}</p><p>{fmtDay(v.visit_date)} · {rx?.rx_no ?? ""}</p></div>
        {vit && <p className="text-xs">Vitals: {[vit.temp_c && `T ${vit.temp_c}°C`, vit.pulse && `P ${vit.pulse}`, vit.bp_sys && `BP ${vit.bp_sys}/${vit.bp_dia}`, vit.spo2 && `SpO₂ ${vit.spo2}%`, vit.weight_kg && `Wt ${vit.weight_kg} kg`].filter(Boolean).join(" · ")}</p>}
        {n?.complaints && <p className="mt-2"><strong>Complaints:</strong> {n.complaints}</p>}
        {(n?.diagnoses ?? []).length > 0 && <p className="mt-1"><strong>Diagnosis:</strong> {n.diagnoses.map((x: any) => `${x.title} (${x.code})`).join(", ")}</p>}
        <p className="mt-4 text-2xl font-serif">℞</p>
        <ol className="ml-6 list-decimal space-y-2">{items.map((i: any) => <li key={i.id}><p className="font-semibold">{i.generic_name} <span className="font-normal">— {i.dose} × {i.frequency} × {i.duration_days} days{i.qty ? ` (Qty ${i.qty})` : ""} · {i.route}</span></p>{i.instructions && <p className="text-xs">{i.instructions}</p>}{i.instructions_regional && <p className="text-xs">{i.instructions_regional}</p>}</li>)}</ol>
        {n?.advice && <p className="mt-4"><strong>Advice:</strong> {n.advice}</p>}
        {n?.follow_up_date && <p className="mt-1"><strong>Follow-up:</strong> {fmtDay(n.follow_up_date)}</p>}
        <div className="mt-10 flex items-end justify-between"><div>{qr && <img src={qr} alt="Prescription QR" className="h-16 w-16" />}</div><div className="text-right text-xs"><p>Digitally signed {fmtDateTime(rx?.signed_at)}</p><p className="font-semibold">{v.doctors?.name}</p></div></div>
        {h?.footer && <p className="mt-6 border-t pt-2 text-center text-[10px] text-slate-500">{h.footer}</p>}
      </div>
    </div>
  );
}
