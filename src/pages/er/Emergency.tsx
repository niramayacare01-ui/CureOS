import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useInterval, useLoad } from "../../lib/hooks";
import { ageOf, fmtDateTime, friendlyError } from "../../lib/format";
import { Alert, Field, Loadable, Modal, PageHeader, StatusBadge, Tabs } from "../../components/ui";
import PatientPicker, { type PatientLite } from "../../components/PatientPicker";

export const TRIAGE: Record<number, { label: string; cls: string }> = {
  1: { label: "1 · Resuscitation", cls: "bg-red-600 text-white" }, 2: { label: "2 · Emergent", cls: "bg-orange-500 text-white" },
  3: { label: "3 · Urgent", cls: "bg-yellow-300" }, 4: { label: "4 · Less urgent", cls: "bg-green-500 text-white" }, 5: { label: "5 · Non-urgent", cls: "bg-blue-500 text-white" },
};
export const Triage = ({ l }: { l?: number | null }) => l ? <span className={`rounded px-2 py-0.5 text-xs font-semibold ${TRIAGE[l].cls}`}>{TRIAGE[l].label}</span> : <span className="rounded bg-slate-200 px-2 py-0.5 text-xs">Not triaged</span>;
const mins = (from: string) => Math.max(0, Math.round((Date.now() - new Date(from).getTime()) / 60000));

export default function Emergency() {
  const a = useAuth(); const [tab, setTab] = useState("board"); const [arrive, setArrive] = useState(false); const nav = useNavigate();
  return <div>
    <PageHeader title="Emergency" subtitle={a.currentBranch?.name} actions={a.can("emergency", "create") && <button className="btn-primary" onClick={() => setArrive(true)}>New arrival</button>} />
    <Tabs value={tab} onChange={setTab} tabs={[{ key: "board", label: "Tracking board" }, { key: "closed", label: "Last 48 hours" }, { key: "amb", label: "Ambulance log" }, ...(a.can("mlc", "view") ? [{ key: "mlc", label: "Medico-legal register" }] : [])]} />
    {tab === "board" && <Board />}{tab === "closed" && <Closed />}{tab === "amb" && <Ambulance />}{tab === "mlc" && <MlcRegister />}
    {arrive && <Arrive onClose={() => setArrive(false)} onDone={(id) => nav(`/emergency/${id}`)} />}
  </div>;
}

function Board() {
  const a = useAuth();
  const d = useLoad(async () => {
    const r = await supabase.from("er_cases").select("id, case_no, arrival_at, arrival_mode, complaint, triage_level, bay, status, is_mlc, seen_at, patients(full_name, uhid, sex, dob, is_unknown)").eq("branch_id", a.branchId!).in("status", ["waiting", "in_treatment", "observation"]).order("arrival_at");
    if (r.error) throw r.error; return (r.data as any[]).sort((x, y) => (x.triage_level ?? 9) - (y.triage_level ?? 9) || x.arrival_at.localeCompare(y.arrival_at));
  }, [a.branchId]);
  useInterval(() => d.reload(), 20_000);
  return <Loadable loading={d.loading} error={d.error} onRetry={d.reload} empty={!d.data?.length} emptyTitle="No patients in emergency">
    <div className="card mt-4 overflow-x-auto"><table className="table"><thead><tr><th>Triage</th><th>Patient</th><th>Complaint</th><th>Arrived</th><th>Waiting</th><th>Bay</th><th>Status</th></tr></thead>
      <tbody>{(d.data ?? []).map((c) => <tr key={c.id} className={c.triage_level === 1 ? "bg-red-50" : ""}>
        <td><Triage l={c.triage_level} /></td>
        <td><Link className="text-blue-700 underline" to={`/emergency/${c.id}`}>{c.patients.full_name}</Link>{c.is_mlc && <span className="ml-1 rounded bg-slate-800 px-1 text-xs text-white">MLC</span>}<p className="text-xs text-slate-500">{c.case_no} · {c.patients.sex}{c.patients.dob ? ` · ${ageOf(c.patients.dob)}` : ""}</p></td>
        <td className="text-sm">{c.complaint}<p className="text-xs text-slate-500">{c.arrival_mode.replace("_", " ")}</p></td>
        <td className="text-sm">{fmtDateTime(c.arrival_at)}</td>
        <td className={`text-sm ${!c.seen_at && mins(c.arrival_at) > 15 ? "font-semibold text-red-700" : ""}`}>{c.seen_at ? `seen after ${Math.round((new Date(c.seen_at).getTime() - new Date(c.arrival_at).getTime()) / 60000)} min` : `${mins(c.arrival_at)} min`}</td>
        <td>{c.bay ?? "—"}</td><td><StatusBadge s={c.status} /></td></tr>)}</tbody></table></div>
  </Loadable>;
}

function Closed() {
  const a = useAuth();
  const d = useLoad(async () => (await supabase.from("er_cases").select("id, case_no, arrival_at, disposition_at, status, triage_level, patients(full_name, uhid)").eq("branch_id", a.branchId!).not("status", "in", "(waiting,in_treatment,observation)").gte("arrival_at", new Date(Date.now() - 48 * 3600e3).toISOString()).order("arrival_at", { ascending: false })).data ?? [], [a.branchId]);
  return <Loadable loading={d.loading} error={d.error} empty={!(d.data as any[])?.length} emptyTitle="No closed cases in the last 48 hours">
    <div className="card mt-4"><table className="table"><thead><tr><th>Case</th><th>Patient</th><th>Triage</th><th>Arrived</th><th>Left</th><th>Outcome</th></tr></thead>
      <tbody>{(d.data as any[] ?? []).map((c) => <tr key={c.id}><td><Link className="text-blue-700 underline" to={`/emergency/${c.id}`}>{c.case_no}</Link></td><td>{c.patients.full_name}<p className="text-xs text-slate-500">{c.patients.uhid}</p></td><td><Triage l={c.triage_level} /></td><td className="text-sm">{fmtDateTime(c.arrival_at)}</td><td className="text-sm">{fmtDateTime(c.disposition_at)}</td><td><StatusBadge s={c.status} /></td></tr>)}</tbody></table></div>
  </Loadable>;
}

function Ambulance() {
  const a = useAuth();
  const d = useLoad(async () => (await supabase.from("ambulance_log").select("*, er_cases(id, case_no)").eq("branch_id", a.branchId!).order("arrived_at", { ascending: false }).limit(100)).data ?? [], [a.branchId]);
  return <Loadable loading={d.loading} error={d.error} empty={!(d.data as any[])?.length} emptyTitle="No ambulance arrivals logged">
    <div className="card mt-4"><table className="table"><thead><tr><th>Arrived</th><th>Vehicle</th><th>Service / crew</th><th>From</th><th>Case</th></tr></thead>
      <tbody>{(d.data as any[] ?? []).map((x) => <tr key={x.id}><td className="text-sm">{fmtDateTime(x.arrived_at)}</td><td>{x.vehicle_no}</td><td className="text-sm">{[x.service, x.crew].filter(Boolean).join(" · ") || "—"}</td><td className="text-sm">{x.pickup_location ?? "—"}</td><td>{x.er_cases ? <Link className="text-blue-700 underline" to={`/emergency/${x.er_cases.id}`}>{x.er_cases.case_no}</Link> : "—"}</td></tr>)}</tbody></table></div>
  </Loadable>;
}

function MlcRegister() {
  const a = useAuth();
  const d = useLoad(async () => {
    const r = await supabase.from("mlc_cases").select("id, mlc_no, created_at, police_station, informed_at, er_cases(id, case_no, patients(full_name, uhid))").eq("branch_id", a.branchId!).order("created_at", { ascending: false }).limit(200);
    supabase.rpc("log_event", { _org: a.orgId, _branch: a.branchId, _action: "view", _entity: "mlc_cases", _entity_id: null, _summary: "Opened medico-legal register" });
    return r.data ?? [];
  }, [a.branchId]);
  return <Loadable loading={d.loading} error={d.error} empty={!(d.data as any[])?.length} emptyTitle="No medico-legal cases">
    <Alert kind="warn">Restricted register. Entries cannot be edited or deleted, and every view is recorded in the audit log.</Alert>
    <div className="card mt-2"><table className="table"><thead><tr><th>MLC no.</th><th>Registered</th><th>Patient</th><th>Police station</th><th>Police informed</th></tr></thead>
      <tbody>{(d.data as any[] ?? []).map((m) => <tr key={m.id}><td><Link className="text-blue-700 underline" to={`/emergency/${m.er_cases.id}`}>{m.mlc_no}</Link></td><td className="text-sm">{fmtDateTime(m.created_at)}</td><td>{m.er_cases.patients.full_name}<p className="text-xs text-slate-500">{m.er_cases.patients.uhid}</p></td><td>{m.police_station ?? "—"}</td><td className="text-sm">{m.informed_at ? fmtDateTime(m.informed_at) : <span className="text-amber-700">Not yet</span>}</td></tr>)}</tbody></table></div>
  </Loadable>;
}

function Arrive({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const a = useAuth();
  const [known, setKnown] = useState(false); const [pt, setPt] = useState<PatientLite | null>(null);
  const [f, setF] = useState({ name: "", sex: "unknown", age: "", mode: "walk_in", complaint: "", vehicle_no: "", service: "", crew: "", pickup: "" }); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save() {
    setErr(""); setBusy(true);
    const { data, error } = await supabase.rpc("er_arrive", { _branch: a.branchId, _patient: known ? pt?.id ?? null : null, _name: f.name, _sex: f.sex, _age: f.age ? Number(f.age) : null, _mode: f.mode, _complaint: f.complaint, _ambulance: f.mode === "ambulance" ? { vehicle_no: f.vehicle_no, service: f.service, crew: f.crew, pickup: f.pickup } : null });
    setBusy(false); if (error) setErr(friendlyError(error)); else onDone(data as string);
  }
  return <Modal title="New emergency arrival" onClose={onClose} wide>
    {err && <Alert kind="error">{err}</Alert>}
    <p className="mb-2 text-sm text-slate-600">Only the complaint is required. Treatment starts now; registration details and payment can follow.</p>
    <label className="mb-2 block text-sm"><input type="checkbox" checked={known} onChange={(e) => setKnown(e.target.checked)} /> Already registered patient</label>
    {known ? (pt ? <p className="text-sm">{pt.full_name} · {pt.uhid} <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setPt(null)}>Change</button></p> : <PatientPicker onSelect={setPt} autoFocus />) : <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Name (leave blank if unknown)" htmlFor="n"><input id="n" className="input" value={f.name} onChange={set("name")} /></Field>
      <Field label="Sex" htmlFor="s"><select id="s" className="input" value={f.sex} onChange={set("sex")}><option value="unknown">Unknown</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></Field>
      <Field label="Approx. age" htmlFor="ag"><input id="ag" type="number" min={0} max={120} className="input" value={f.age} onChange={set("age")} /></Field></div>}
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      <Field label="Arrived by" htmlFor="m"><select id="m" className="input" value={f.mode} onChange={set("mode")}><option value="walk_in">Walk-in</option><option value="ambulance">Ambulance</option><option value="police">Police</option><option value="referred">Referred</option><option value="other">Other</option></select></Field>
      <div className="sm:col-span-2"><Field label="Presenting complaint" htmlFor="c"><input id="c" className="input" value={f.complaint} onChange={set("complaint")} /></Field></div></div>
    {f.mode === "ambulance" && <div className="mt-3 grid gap-3 sm:grid-cols-4">
      <Field label="Vehicle no." htmlFor="v"><input id="v" className="input" value={f.vehicle_no} onChange={set("vehicle_no")} /></Field>
      <Field label="Service" htmlFor="sv"><input id="sv" className="input" placeholder="108, private…" value={f.service} onChange={set("service")} /></Field>
      <Field label="Crew" htmlFor="cr"><input id="cr" className="input" value={f.crew} onChange={set("crew")} /></Field>
      <Field label="Picked up from" htmlFor="pu"><input id="pu" className="input" value={f.pickup} onChange={set("pickup")} /></Field></div>}
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f.complaint.trim() || (known && !pt)} onClick={save}>Start case</button></div>
  </Modal>;
}
