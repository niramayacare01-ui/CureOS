import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { addDays, fmtDateTime, fmtDay, friendlyError, todayIST } from "../../lib/format";
import { Alert, Badge, Field, Loadable, Modal, PageHeader, Tabs } from "../../components/ui";
import DrillModal, { DrillRow } from "../../components/Drill";
import PatientPicker from "../../components/PatientPicker";

export const INC_KINDS: Record<string, string> = { incident: "Incident", near_miss: "Near miss", fall: "Patient fall", medication_error: "Medication error", pressure_injury: "Pressure injury", needle_stick: "Needle-stick injury", equipment: "Equipment failure", other: "Other" };
const SEV: Record<string, [string, "slate" | "green" | "amber" | "red"]> = { no_harm: ["No harm", "green"], mild: ["Mild", "slate"], moderate: ["Moderate", "amber"], severe: ["Severe", "red"], death: ["Death", "red"] };
const HAI: Record<string, string> = { cauti: "CAUTI", clabsi: "CLABSI", vap: "VAP", ssi: "Surgical site infection", other_hai: "Other HAI" };

export default function Quality() {
  const a = useAuth(); const [tab, setTab] = useState("indicators");
  return <div><PageHeader title="Quality & patient safety" subtitle={a.currentBranch?.name} />
    <Tabs value={tab} onChange={setTab} tabs={[{ key: "indicators", label: "NABH indicators" }, { key: "incidents", label: "Incidents" }, { key: "hai", label: "Infection surveillance" }]} />
    {tab === "indicators" && <Indicators />}{tab === "incidents" && <Incidents />}{tab === "hai" && <Hai />}</div>;
}

function Indicators() {
  const a = useAuth(); const [from, setFrom] = useState(addDays(todayIST(), -29)); const [to, setTo] = useState(todayIST()); const [drill, setDrill] = useState<{ code: string; part: string; title: string } | null>(null);
  const d = useLoad(async () => { const r = await supabase.rpc("quality_indicators", { _branch: a.branchId, _from: from, _to: to }); if (r.error) throw r.error; return r.data as any[]; }, [a.branchId, from, to]);
  return <div><div className="mb-3 flex flex-wrap items-end gap-3"><Field label="From" htmlFor="qf"><input id="qf" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To" htmlFor="qt"><input id="qt" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>
    <Loadable loading={d.loading} error={d.error} onRetry={d.reload}><div className="card overflow-x-auto"><table className="table"><thead><tr><th>Indicator</th><th>Formula</th><th className="text-right">Numerator</th><th className="text-right">Denominator</th><th className="text-right">Value</th></tr></thead>
      <tbody>{(d.data ?? []).map((q) => <tr key={q.code}><td className="font-medium">{q.name}</td><td className="text-sm text-slate-600">{q.formula}</td>
        <td className="text-right"><button className="text-blue-700 underline tabular-nums" onClick={() => setDrill({ code: q.code, part: "num", title: `${q.name} · numerator` })}>{Number(q.numerator)}</button></td>
        <td className="text-right"><button className="text-blue-700 underline tabular-nums" onClick={() => setDrill({ code: q.code, part: "den", title: `${q.name} · denominator` })}>{Number(q.denominator)}</button></td>
        <td className="text-right font-semibold tabular-nums">{q.value == null ? <span className="text-slate-400" title="No denominator in this period">—</span> : `${Number(q.value)} ${q.unit}`}</td></tr>)}</tbody></table>
      <p className="p-3 text-xs text-slate-500">Click a numerator or denominator to see the records that make it up. Indicators with no denominator in the period show a dash rather than zero.</p></div></Loadable>
    {drill && <DrillModal title={drill.title} onClose={() => setDrill(null)} load={async () => { const r = await supabase.rpc("quality_drill", { _branch: a.branchId, _code: drill.code, _part: drill.part, _from: from, _to: to }); if (r.error) throw r.error; return r.data as DrillRow[]; }} />}
  </div>;
}

function Incidents() {
  const a = useAuth(); const [sp, setSp] = useSearchParams(); const [n, setN] = useState(0); const [rep, setRep] = useState(false); const [open, setOpen] = useState<any>(null); const [status, setStatus] = useState("active");
  const d = useLoad(async () => { let q = supabase.from("incidents").select("*, patients(full_name, uhid)").eq("branch_id", a.branchId!).order("occurred_at", { ascending: false }).limit(200); if (status === "active") q = q.neq("status", "closed"); const r = await q; if (r.error) throw r.error; return r.data as any[]; }, [a.branchId, n, status]);
  useEffect(() => { const id = sp.get("incident"); if (id && d.data) { const x = d.data.find((i) => i.id === id); if (x) setOpen(x); else if (status === "active") setStatus("all"); } }, [sp, d.data]);
  return <div><div className="mb-3 flex flex-wrap gap-2"><button className="btn-primary" onClick={() => setRep(true)}>Report an incident</button>{[["active", "Open"], ["all", "All"]].map(([k, l]) => <button key={k} className={status === k ? "btn-secondary border-brand-500" : "btn-secondary"} onClick={() => setStatus(k)}>{l}</button>)}</div>
    <Loadable loading={d.loading} error={d.error} onRetry={d.reload} empty={(d.data ?? []).length === 0} emptyTitle="No incidents reported">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>No.</th><th>Type</th><th>Severity</th><th>When</th><th>What happened</th><th>Status</th><th /></tr></thead>
        <tbody>{(d.data ?? []).map((i) => <tr key={i.id}><td>{i.incident_no}</td><td>{INC_KINDS[i.kind]}</td><td><Badge kind={SEV[i.severity][1]}>{SEV[i.severity][0]}</Badge></td><td>{fmtDateTime(i.occurred_at)}</td><td className="max-w-md truncate text-sm">{i.description}</td><td>{i.status}</td><td><button className="btn-secondary py-1 text-xs" onClick={() => setOpen(i)}>Open</button></td></tr>)}</tbody></table></div></Loadable>
    {rep && <ReportIncident onClose={() => { setRep(false); setN(n + 1); }} />}
    {open && <IncidentDetail inc={open} canEdit={a.can("quality", "edit")} onClose={() => { setOpen(null); setN(n + 1); if (sp.get("incident")) { sp.delete("incident"); setSp(sp); } }} />}
  </div>;
}

export function ReportIncident({ onClose }: { onClose: () => void }) {
  const a = useAuth(); const [f, setF] = useState({ kind: "incident", severity: "no_harm", when: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16), loc: "", desc: "", action: "" }); const [pt, setPt] = useState<any>(null); const [err, setErr] = useState(""); const [done, setDone] = useState("");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save() { setErr(""); const { data, error } = await supabase.rpc("report_incident", { _branch: a.branchId, _kind: f.kind, _severity: f.severity, _occurred: new Date(f.when).toISOString(), _location: f.loc, _patient: pt?.id ?? null, _description: f.desc, _action: f.action }); if (error) setErr(friendlyError(error)); else setDone(typeof data === "string" ? data : "Reported"); }
  if (done) return <Modal title="Incident reported" onClose={onClose}><Alert kind="success">Thank you. The quality team has been notified{done.length < 30 ? ` (${done})` : ""}. Reporting is non-punitive.</Alert><div className="mt-4 flex justify-end"><button className="btn-primary" onClick={onClose}>Done</button></div></Modal>;
  return <Modal title="Report an incident" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <p className="mb-3 text-sm text-slate-600">Anyone working in this branch can report. Near misses matter too.</p>
    <div className="grid gap-3 sm:grid-cols-3"><Field label="Type" htmlFor="k"><select id="k" className="input" value={f.kind} onChange={set("kind")}>{Object.entries(INC_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Harm to patient / staff" htmlFor="s"><select id="s" className="input" value={f.severity} onChange={set("severity")}>{Object.entries(SEV).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="When it happened" htmlFor="w"><input id="w" type="datetime-local" className="input" value={f.when} onChange={set("when")} /></Field>
      <Field label="Where" htmlFor="l"><input id="l" className="input" value={f.loc} onChange={set("loc")} /></Field>
      <div className="sm:col-span-2"><Field label="Patient involved (optional)">{pt ? <div className="flex items-center gap-2 text-sm">{pt.full_name} ({pt.uhid}) <button className="btn-ghost py-0.5 text-xs" onClick={() => setPt(null)}>Change</button></div> : <PatientPicker onSelect={setPt} />}</Field></div>
      <div className="sm:col-span-3"><Field label="What happened" htmlFor="d"><textarea id="d" className="input" rows={3} value={f.desc} onChange={set("desc")} /></Field></div>
      <div className="sm:col-span-3"><Field label="Immediate action taken" htmlFor="a"><textarea id="a" className="input" rows={2} value={f.action} onChange={set("action")} /></Field></div></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.desc.trim()} onClick={save}>Submit report</button></div></Modal>;
}

function IncidentDetail({ inc, canEdit, onClose }: { inc: any; canEdit: boolean; onClose: () => void }) {
  const [root, setRoot] = useState(inc.root_cause ?? ""); const [capa, setCapa] = useState(inc.corrective_action ?? ""); const [err, setErr] = useState("");
  async function save(status: string) { setErr(""); const { error } = await supabase.rpc("update_incident", { _id: inc.id, _status: status, _root: root, _capa: capa }); if (error) setErr(friendlyError(error)); else onClose(); }
  const locked = inc.status === "closed" || !canEdit;
  return <Modal title={`${inc.incident_no} · ${INC_KINDS[inc.kind]}`} onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <dl className="grid gap-2 text-sm sm:grid-cols-3"><div><dt className="text-slate-500">Severity</dt><dd><Badge kind={SEV[inc.severity][1]}>{SEV[inc.severity][0]}</Badge></dd></div><div><dt className="text-slate-500">When</dt><dd>{fmtDateTime(inc.occurred_at)}</dd></div><div><dt className="text-slate-500">Where</dt><dd>{inc.location ?? "—"}</dd></div>
      {inc.patients && <div><dt className="text-slate-500">Patient</dt><dd>{inc.patients.full_name} ({inc.patients.uhid})</dd></div>}<div><dt className="text-slate-500">Status</dt><dd>{inc.status}</dd></div><div><dt className="text-slate-500">Reported</dt><dd>{fmtDateTime(inc.reported_at)}</dd></div></dl>
    <h3 className="mt-3 font-medium">What happened</h3><p className="whitespace-pre-wrap text-sm">{inc.description}</p>
    {inc.immediate_action && <><h3 className="mt-3 font-medium">Immediate action</h3><p className="whitespace-pre-wrap text-sm">{inc.immediate_action}</p></>}
    <div className="mt-3 grid gap-3"><Field label="Root cause analysis" htmlFor="rc"><textarea id="rc" className="input" rows={3} disabled={locked} value={root} onChange={(e) => setRoot(e.target.value)} /></Field>
      <Field label="Corrective and preventive action (CAPA)" htmlFor="ca"><textarea id="ca" className="input" rows={3} disabled={locked} value={capa} onChange={(e) => setCapa(e.target.value)} /></Field></div>
    {!locked && <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={() => save("investigating")}>Save as investigating</button><button className="btn-primary" onClick={() => save("closed")}>Close incident</button></div>}
    {!locked && <p className="mt-2 text-right text-xs text-slate-500">An incident can only be closed once the root cause and CAPA are recorded.</p>}
  </Modal>;
}

function Hai() {
  const a = useAuth(); const [n, setN] = useState(0); const [add, setAdd] = useState(false);
  const d = useLoad(async () => ((await supabase.from("infection_events").select("*, admissions(admission_no, patients(full_name, uhid))").eq("branch_id", a.branchId!).order("detected_on", { ascending: false }).limit(200)).data ?? []) as any[], [a.branchId, n]);
  return <div>{a.can("quality", "edit") && <button className="btn-primary mb-3" onClick={() => setAdd(true)}>Record HAI event</button>}
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No hospital-acquired infections recorded">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Detected</th><th>Type</th><th>Patient</th><th>Organism</th><th>Note</th></tr></thead>
        <tbody>{(d.data ?? []).map((e) => <tr key={e.id}><td>{fmtDay(e.detected_on)}</td><td>{HAI[e.kind]}</td><td>{e.admissions.patients.full_name}<p className="text-xs text-slate-500">{e.admissions.admission_no}</p></td><td>{e.organism ?? "—"}</td><td className="text-sm">{e.note}</td></tr>)}</tbody></table></div></Loadable>
    {add && <AddHai onClose={() => { setAdd(false); setN(n + 1); }} />}</div>;
}

function AddHai({ onClose }: { onClose: () => void }) {
  const a = useAuth(); const [f, setF] = useState({ adm: "", kind: "cauti", on: todayIST(), org: "", ot: "", note: "" }); const [err, setErr] = useState("");
  const adms = useLoad(async () => ((await supabase.from("admissions").select("id, admission_no, patients(full_name)").eq("branch_id", a.branchId!).neq("status", "cancelled").order("admitted_at", { ascending: false }).limit(200)).data ?? []) as any[], [a.branchId]);
  const ots = useLoad(async () => f.adm ? ((await supabase.from("ot_cases").select("id, case_no, procedure_name").eq("admission_id", f.adm)).data ?? []) as any[] : [], [f.adm]);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save() { const { error } = await supabase.rpc("record_infection", { _adm: f.adm, _kind: f.kind, _on: f.on, _organism: f.org, _ot: f.ot || null, _note: f.note }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title="Record hospital-acquired infection" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Admission" htmlFor="ad"><select id="ad" className="input" value={f.adm} onChange={set("adm")}><option value="">Choose…</option>{(adms.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.admission_no} · {x.patients.full_name}</option>)}</select></Field>
      <Field label="Type" htmlFor="k"><select id="k" className="input" value={f.kind} onChange={set("kind")}>{Object.entries(HAI).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Detected on" htmlFor="o"><input id="o" type="date" className="input" value={f.on} onChange={set("on")} /></Field><Field label="Organism" htmlFor="g"><input id="g" className="input" value={f.org} onChange={set("org")} /></Field>
      {f.kind === "ssi" && <Field label="Surgery" htmlFor="ot"><select id="ot" className="input" value={f.ot} onChange={set("ot")}><option value="">Choose…</option>{(ots.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.case_no} · {x.procedure_name}</option>)}</select></Field>}
      <Field label="Note" htmlFor="n"><input id="n" className="input" value={f.note} onChange={set("note")} /></Field></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.adm} onClick={save}>Save</button></div></Modal>;
}
