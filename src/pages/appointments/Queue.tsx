import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useInterval, useLoad, must } from "../../lib/hooks";
import { ageOf, friendlyError, todayIST, fmtDateTime } from "../../lib/format";
import { Alert, Loadable, Modal, PageHeader, StatusBadge } from "../../components/ui";

// Live queue for front desk, nurse and doctor (refreshes every 10 seconds)
export default function Queue() {
  const a = useAuth();
  const nav = useNavigate();
  const [doc, setDoc] = useState(localStorage.getItem("cureos.queueDoc") ?? "");
  const [vitalsFor, setVitalsFor] = useState<any>(null);
  const [err, setErr] = useState("");
  const docs = useLoad(async () => must(await supabase.from("doctors").select("id, name, user_id").eq("org_id", a.orgId!).or(`branch_id.is.null,branch_id.eq.${a.branchId}`).eq("is_active", true).order("name")), [a.branchId]);
  const q = useLoad(async () => {
    let qy = supabase.from("appointments").select("id, token_no, status, kind, visit_id, checked_in_at, doctor_id, doctors(name), patients(id, uhid, full_name, sex, dob)")
      .eq("branch_id", a.branchId!).eq("appt_date", todayIST()).in("status", ["checked_in", "in_consult", "completed"]);
    if (doc) qy = qy.eq("doctor_id", doc);
    const r = await qy.order("token_no");
    if (r.error) throw r.error;
    const visitIds = (r.data ?? []).map((x: any) => x.visit_id).filter(Boolean);
    const v = visitIds.length ? await supabase.from("vitals").select("visit_id").in("visit_id", visitIds) : { data: [] };
    const withVitals = new Set((v.data ?? []).map((x: any) => x.visit_id));
    return (r.data as any[]).map((x) => ({ ...x, hasVitals: withVitals.has(x.visit_id) }));
  }, [a.branchId, doc]);
  useInterval(() => q.reload(), 10_000);
  const mine = (docs.data as any[] ?? []).find((d) => d.user_id === a.session?.user.id);
  const rows = (q.data ?? []) as any[];
  const waiting = rows.filter((r) => r.status === "checked_in"); const serving = rows.filter((r) => r.status === "in_consult"); const done = rows.filter((r) => r.status === "completed");
  const canVitals = a.can("nursing", "create") || a.can("opd_emr", "create");
  async function start(r: any) {
    setErr("");
    const { error } = await supabase.rpc("start_consult", { _visit: r.visit_id });
    if (error) return setErr(friendlyError(error));
    nav(`/opd/${r.visit_id}`);
  }
  const Card = ({ r }: { r: any }) => (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <div className="flex items-center gap-4">
        <span className="w-10 text-2xl font-bold text-brand-800">{r.token_no}</span>
        <div><Link to={`/patients/${r.patients?.id}`} className="font-medium hover:underline">{r.patients?.full_name}</Link>
          <p className="text-xs text-slate-500">{r.patients?.uhid} · {r.patients?.sex?.[0]?.toUpperCase()}/{ageOf(r.patients?.dob)} · {r.doctors?.name} · in {fmtDateTime(r.checked_in_at).split(" ").slice(1).join(" ")}</p></div>
      </div>
      <div className="flex items-center gap-2">
        {r.hasVitals ? <span className="text-xs text-green-700">Vitals ✓</span> : <span className="text-xs text-amber-700">No vitals</span>}
        {canVitals && r.status !== "completed" && <button className="btn-secondary px-2 py-1 text-xs" onClick={() => setVitalsFor(r)}>Vitals</button>}
        {a.can("opd_emr", "create") && r.status !== "completed" && <button className="btn-primary px-2 py-1 text-xs" onClick={() => start(r)}>{r.status === "in_consult" ? "Continue" : "Start consult"}</button>}
        {r.status === "completed" && a.can("opd_emr", "view") && <Link className="btn-ghost px-2 py-1 text-xs" to={`/opd/${r.visit_id}`}>View</Link>}
        <StatusBadge s={r.status} />
      </div>
    </li>);
  return (
    <div>
      <PageHeader title="Live queue" subtitle={`Today · ${a.currentBranch?.name} · refreshes every 10 s`} actions={
        <select className="input w-auto" value={doc} onChange={(e) => { setDoc(e.target.value); localStorage.setItem("cureos.queueDoc", e.target.value); }} aria-label="Doctor">
          <option value="">All doctors</option>{mine && <option value={mine.id}>My queue ({mine.name})</option>}{(docs.data as any[] ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>} />
      {err && <div className="mb-4"><Alert kind="error">{err}</Alert></div>}
      <Loadable loading={q.loading && !q.data} error={q.error} onRetry={q.reload}>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="card"><h2 className="border-b border-slate-200 px-4 py-3 font-semibold">Waiting ({waiting.length})</h2>{waiting.length === 0 ? <p className="p-4 text-sm text-slate-500">No one waiting.</p> : <ul className="divide-y divide-slate-100">{waiting.map((r) => <Card key={r.id} r={r} />)}</ul>}</section>
          <section className="space-y-6">
            <div className="card"><h2 className="border-b border-slate-200 px-4 py-3 font-semibold">With doctor ({serving.length})</h2>{serving.length === 0 ? <p className="p-4 text-sm text-slate-500">Nobody in consultation.</p> : <ul className="divide-y divide-slate-100">{serving.map((r) => <Card key={r.id} r={r} />)}</ul>}</div>
            <div className="card"><h2 className="border-b border-slate-200 px-4 py-3 font-semibold">Done today ({done.length})</h2>{done.length === 0 ? <p className="p-4 text-sm text-slate-500">None yet.</p> : <ul className="divide-y divide-slate-100">{done.map((r) => <Card key={r.id} r={r} />)}</ul>}</div>
          </section>
        </div>
      </Loadable>
      {vitalsFor && <VitalsModal appt={vitalsFor} onClose={() => setVitalsFor(null)} onDone={() => { setVitalsFor(null); q.reload(); }} />}
    </div>
  );
}

export function VitalsModal({ appt, onClose, onDone }: { appt: { visit_id: string; patients?: any; patient_id?: string }; onClose: () => void; onDone: () => void }) {
  const a = useAuth();
  const [f, setF] = useState({ temp_c: "", pulse: "", bp_sys: "", bp_dia: "", resp_rate: "", spo2: "", weight_kg: "", height_cm: "", notes: "" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    const row: any = { org_id: a.orgId, branch_id: a.branchId, patient_id: appt.patients?.id ?? appt.patient_id, visit_id: appt.visit_id };
    for (const [k, v] of Object.entries(f)) row[k] = v === "" ? null : k === "notes" ? v : Number(v);
    if (Object.entries(row).filter(([k, v]) => !["org_id", "branch_id", "patient_id", "visit_id", "notes"].includes(k) && v !== null).length === 0) return setErr("Enter at least one reading.");
    setBusy(true);
    const { error } = await supabase.from("vitals").insert(row);
    setBusy(false);
    if (error) setErr(/check constraint/.test(error.message) ? "A value is outside the possible range. Please re-check." : friendlyError(error)); else onDone();
  }
  const fld = (k: keyof typeof f, label: string) => <div><label className="label" htmlFor={`v-${k}`}>{label}</label><input id={`v-${k}`} className="input" inputMode="decimal" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>;
  return (
    <Modal title={`Vitals · ${appt.patients?.full_name ?? ""}`} onClose={onClose}>
      <form onSubmit={save} className="grid grid-cols-2 gap-3">
        {fld("temp_c", "Temp (°C)")}{fld("pulse", "Pulse (/min)")}{fld("bp_sys", "BP systolic")}{fld("bp_dia", "BP diastolic")}{fld("resp_rate", "Resp. rate")}{fld("spo2", "SpO₂ (%)")}{fld("weight_kg", "Weight (kg)")}{fld("height_cm", "Height (cm)")}
        <div className="col-span-2">{fld("notes", "Notes")}</div>
        {err && <div className="col-span-2"><Alert kind="error">{err}</Alert></div>}
        <div className="col-span-2 flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save vitals</button></div>
      </form>
    </Modal>
  );
}
