import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDateTime, friendlyError } from "../../lib/format";
import { Alert, Field, Loadable, Modal, PageHeader, StatusBadge } from "../../components/ui";
import PatientBanner from "../../components/PatientBanner";
import { InvOrders } from "../rounds/Rounds";
import { TRIAGE, Triage } from "./Emergency";

const OPEN = ["waiting", "in_treatment", "observation"];

export default function ErCase() {
  const { id } = useParams(); const a = useAuth(); const nav = useNavigate();
  const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null);
  const [modal, setModal] = useState<"" | "triage" | "dispose" | "admit" | "mlc">("");
  const d = useLoad(async () => {
    const r = await supabase.from("er_cases").select("*").eq("id", id!).single(); if (r.error) throw r.error;
    const [t, amb] = await Promise.all([
      supabase.from("er_treatments").select("*").eq("case_id", id!).order("at"),
      supabase.from("ambulance_log").select("*").eq("case_id", id!)]);
    return { c: r.data as any, tx: (t.data ?? []) as any[], amb: (amb.data ?? []) as any[] };
  }, [id]);
  useEffect(() => { if (d.data) supabase.rpc("log_event", { _org: d.data.c.org_id, _branch: d.data.c.branch_id, _action: "view", _entity: "er_cases", _entity_id: id, _summary: "Opened emergency case" }); }, [d.data?.c.id]);
  const c = d.data?.c; const open = c && OPEN.includes(c.status);
  async function act(action: string, data: any = {}, ok = "Updated") { setMsg(null); const { error } = await supabase.rpc("er_action", { _case: id, _action: action, _data: data }); setMsg(error ? { k: "error", t: friendlyError(error) } : { k: "success", t: ok }); d.reload(); }
  const done = (t: string) => { setModal(""); setMsg({ k: "success", t }); d.reload(); };
  return <Loadable loading={d.loading} error={d.error} onRetry={d.reload}>
    {c && <div>
      <PageHeader title={`Emergency · ${c.case_no}`} subtitle={c.complaint}
        actions={<div className="flex flex-wrap gap-2">
          {open && a.can("emergency", "edit") && <button className="btn-secondary" onClick={() => setModal("triage")}>{c.triage_level ? "Re-triage" : "Triage"}</button>}
          {c.status === "waiting" && a.can("emergency", "edit") && <button className="btn-primary" onClick={() => act("seen", {}, "Marked as seen")}>Seen by doctor</button>}
          {c.status === "in_treatment" && a.can("emergency", "edit") && <button className="btn-secondary" onClick={() => { const bay = window.prompt("Observation bay?") ?? ""; act("observe", { bay }, "Moved to observation"); }}>To observation</button>}
          {open && a.can("ipd", "create") && <button className="btn-secondary" onClick={() => setModal("admit")}>Admit</button>}
          {open && a.can("emergency", "edit") && <button className="btn-secondary" onClick={() => setModal("dispose")}>Close case</button>}
          {!c.is_mlc && a.can("mlc", "create") && <button className="btn-ghost" onClick={() => setModal("mlc")}>Register MLC</button>}
          {c.admission_id && <Link className="btn-secondary" to={`/ipd/${c.admission_id}`}>Open admission</Link>}
        </div>} />
      {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
      <PatientBanner patientId={c.patient_id} />
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <section className="card p-4"><h2 className="mb-2 font-semibold">Timeline</h2>
          <div className="mb-2 flex items-center gap-2"><Triage l={c.triage_level} /><StatusBadge s={c.status} />{c.is_mlc && <span className="rounded bg-slate-800 px-1 text-xs text-white">MLC</span>}</div>
          <ul className="space-y-1 text-sm">
            <li>Arrived {fmtDateTime(c.arrival_at)} · {c.arrival_mode.replace("_", " ")}</li>
            {c.triage_at && <li>Triaged {fmtDateTime(c.triage_at)}{c.triage_notes ? ` · ${c.triage_notes}` : ""}</li>}
            {c.seen_at && <li>Seen {fmtDateTime(c.seen_at)} ({Math.round((new Date(c.seen_at).getTime() - new Date(c.arrival_at).getTime()) / 60000)} min after arrival)</li>}
            {c.bay && <li>Bay {c.bay}</li>}
            {c.disposition_at && <li>Closed {fmtDateTime(c.disposition_at)} · {c.disposition_note}</li>}
          </ul>
          {d.data!.amb.map((x) => <p key={x.id} className="mt-2 text-xs text-slate-600">Ambulance {x.vehicle_no}{x.service ? ` (${x.service})` : ""}{x.pickup_location ? ` from ${x.pickup_location}` : ""}</p>)}
          {a.can("registration", "edit") && <Link className="mt-3 block text-sm text-blue-700 underline" to={`/patients/${c.patient_id}`}>Complete registration details</Link>}
        </section>
        <Treatments c={c} tx={d.data!.tx} open={!!open} onDone={d.reload} />
        <div className="lg:col-span-3"><InvOrders adm={c} active={!!open} /></div>
        {c.is_mlc && a.can("mlc", "view") && <div className="lg:col-span-3"><Mlc caseId={c.id} /></div>}
      </div>
      {modal === "triage" && <TriageForm c={c} onClose={() => setModal("")} onDone={() => done("Triage recorded")} />}
      {modal === "dispose" && <Dispose c={c} onClose={() => setModal("")} onDone={() => done("Case closed")} />}
      {modal === "admit" && <AdmitForm c={c} onClose={() => setModal("")} onDone={(aid) => nav(`/ipd/${aid}`)} />}
      {modal === "mlc" && <MlcForm c={c} onClose={() => setModal("")} onDone={() => done("Registered as a medico-legal case")} />}
    </div>}
  </Loadable>;
}

function Treatments({ c, tx, open, onDone }: { c: any; tx: any[]; open: boolean; onDone: () => void }) {
  const a = useAuth(); const [kind, setKind] = useState("medicine"); const [detail, setDetail] = useState(""); const [err, setErr] = useState("");
  async function add() { setErr(""); const { error } = await supabase.from("er_treatments").insert({ org_id: c.org_id, branch_id: c.branch_id, case_id: c.id, kind, detail: detail.trim() }); if (error) setErr(friendlyError(error)); else { setDetail(""); onDone(); } }
  return <section className="card p-4 lg:col-span-2"><h2 className="mb-2 font-semibold">Treatment given</h2>
    {err && <Alert kind="error">{err}</Alert>}
    {tx.length === 0 ? <p className="text-sm text-slate-500">Nothing recorded yet.</p> : <ul className="divide-y text-sm">{tx.map((t) => <li key={t.id} className="py-1"><span className="text-xs text-slate-500">{fmtDateTime(t.at)} · {t.kind}</span><br />{t.detail}</li>)}</ul>}
    {open && a.can("emergency", "edit") && <div className="mt-3 flex gap-2">
      <select className="input w-auto" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="medicine">Medicine</option><option value="fluid">Fluids</option><option value="oxygen">Oxygen</option><option value="procedure">Procedure</option><option value="note">Note</option></select>
      <input className="input" aria-label="Details" placeholder="e.g. Inj. Ondansetron 4 mg IV" value={detail} onChange={(e) => setDetail(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && detail.trim()) add(); }} />
      <button className="btn-primary" disabled={!detail.trim()} onClick={add}>Add</button></div>}
    <p className="mt-2 text-xs text-slate-500">Entries cannot be edited once saved. Add a correcting note if needed.</p>
  </section>;
}

function TriageForm({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [level, setLevel] = useState<number>(c.triage_level ?? 0); const [notes, setNotes] = useState(""); const [bay, setBay] = useState(c.bay ?? ""); const [err, setErr] = useState("");
  async function save() { const { error } = await supabase.rpc("er_action", { _case: c.id, _action: "triage", _data: { level, notes, bay } }); if (error) setErr(friendlyError(error)); else onDone(); }
  return <Modal title="Triage" onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <div className="grid gap-2">{[1, 2, 3, 4, 5].map((l) => <button key={l} className={`rounded p-2 text-left text-sm ${TRIAGE[l].cls} ${level === l ? "ring-4 ring-slate-800" : "opacity-80"}`} onClick={() => setLevel(l)}>{TRIAGE[l].label}</button>)}</div>
    <Field label="Bay" htmlFor="bay"><input id="bay" className="input" value={bay} onChange={(e) => setBay(e.target.value)} /></Field>
    <Field label="Notes" htmlFor="tn"><input id="tn" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!level} onClick={save}>Save</button></div></Modal>;
}

function Dispose({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [status, setStatus] = useState("discharged"); const [note, setNote] = useState(""); const [err, setErr] = useState("");
  async function save() { const { error } = await supabase.rpc("er_action", { _case: c.id, _action: "dispose", _data: { status, note } }); if (error) setErr(friendlyError(error)); else onDone(); }
  return <Modal title="Close emergency case" onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <Field label="Outcome" htmlFor="o"><select id="o" className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="discharged">Discharged home</option><option value="referred">Referred to another hospital</option><option value="lama">Left against medical advice</option><option value="died">Died</option><option value="left_unseen">Left before being seen</option></select></Field>
    <Field label="Note" htmlFor="dn" hint="Advice given, referral hospital, or time and cause of death"><textarea id="dn" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!note.trim()} onClick={save}>Close case</button></div></Modal>;
}

function AdmitForm({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: (id: string) => void }) {
  const [bed, setBed] = useState(""); const [doc, setDoc] = useState(""); const [dept, setDept] = useState(""); const [reason, setReason] = useState(c.complaint); const [err, setErr] = useState("");
  const l = useLoad(async () => { const [b, dr, dp] = await Promise.all([
    supabase.from("beds").select("id, code, wards(name)").eq("branch_id", c.branch_id).eq("is_active", true).eq("status", "vacant").order("code"),
    supabase.from("doctors").select("id, name").eq("org_id", c.org_id).eq("is_active", true).order("name"),
    supabase.from("departments").select("id, name").eq("branch_id", c.branch_id).eq("is_active", true).order("name")]);
    return { beds: b.data ?? [], docs: dr.data ?? [], depts: dp.data ?? [] } as any; }, [c.id]);
  async function save() { const { data, error } = await supabase.rpc("er_admit", { _case: c.id, _bed: bed, _doctor: doc || null, _dept: dept || null, _reason: reason }); if (error) setErr(friendlyError(error)); else onDone(data as string); }
  return <Modal title="Admit from emergency" onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <Loadable loading={l.loading} error={l.error}>{l.data && <>
      <Field label="Bed" htmlFor="b"><select id="b" className="input" value={bed} onChange={(e) => setBed(e.target.value)}><option value="">Choose…</option>{l.data.beds.map((b: any) => <option key={b.id} value={b.id}>{b.code} · {b.wards?.name}</option>)}</select></Field>
      <Field label="Doctor" htmlFor="d"><select id="d" className="input" value={doc} onChange={(e) => setDoc(e.target.value)}><option value="">Choose…</option>{l.data.docs.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Department" htmlFor="dp"><select id="dp" className="input" value={dept} onChange={(e) => setDept(e.target.value)}><option value="">Choose…</option>{l.data.depts.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Reason" htmlFor="r"><input id="r" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field></>}</Loadable>
    <p className="mt-2 text-xs text-slate-500">No deposit is needed to admit from emergency.</p>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!bed} onClick={save}>Admit</button></div></Modal>;
}

function MlcForm({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ brought_by: "", police_station: "", informed_at: "", informed_officer: "", history: "", injuries: "" }); const [err, setErr] = useState("");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save() { const { error } = await supabase.rpc("mlc_register", { _case: c.id, _data: { ...f, informed_at: f.informed_at ? new Date(f.informed_at).toISOString() : "" } }); if (error) setErr(friendlyError(error)); else onDone(); }
  return <Modal title="Register medico-legal case" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <Alert kind="warn">Once saved, an MLC entry cannot be edited or deleted. Corrections are added as new entries.</Alert>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Brought by" htmlFor="bb"><input id="bb" className="input" value={f.brought_by} onChange={set("brought_by")} /></Field>
      <Field label="Police station" htmlFor="ps"><input id="ps" className="input" value={f.police_station} onChange={set("police_station")} /></Field>
      <Field label="Police informed at" htmlFor="ia"><input id="ia" type="datetime-local" className="input" value={f.informed_at} onChange={set("informed_at")} /></Field>
      <Field label="Officer informed" htmlFor="io"><input id="io" className="input" value={f.informed_officer} onChange={set("informed_officer")} /></Field></div>
    <Field label="History as given" htmlFor="h"><textarea id="h" className="input" value={f.history} onChange={set("history")} /></Field>
    <Field label="Injuries noted" htmlFor="inj"><textarea id="inj" className="input" value={f.injuries} onChange={set("injuries")} /></Field>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.history.trim()} onClick={save}>Register</button></div></Modal>;
}

function Mlc({ caseId }: { caseId: string }) {
  const a = useAuth(); const [kind, setKind] = useState("note"); const [text, setText] = useState(""); const [err, setErr] = useState("");
  const l = useLoad(async () => {
    const m = await supabase.from("mlc_cases").select("*").eq("case_id", caseId).maybeSingle(); if (!m.data) return null;
    const e = await supabase.from("mlc_entries").select("*").eq("mlc_id", m.data.id).order("created_at");
    supabase.rpc("log_event", { _org: m.data.org_id, _branch: m.data.branch_id, _action: "view", _entity: "mlc_cases", _entity_id: m.data.id, _summary: `Viewed MLC ${m.data.mlc_no}` });
    return { m: m.data as any, e: (e.data ?? []) as any[] };
  }, [caseId]);
  async function add() { const m = l.data!.m; setErr(""); const { error } = await supabase.from("mlc_entries").insert({ org_id: m.org_id, branch_id: m.branch_id, mlc_id: m.id, kind, text: text.trim(), created_by: a.profile?.id }); if (error) setErr(friendlyError(error)); else { setText(""); l.reload(); } }
  return <section className="card border-slate-800 p-4"><Loadable loading={l.loading} error={l.error}>{l.data && <>
    <h2 className="mb-1 font-semibold">Medico-legal case {l.data.m.mlc_no}</h2>
    <p className="text-xs text-slate-500">Restricted. Every view is recorded in the audit log.</p>
    <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
      <div><dt className="text-xs text-slate-500">Registered</dt><dd>{fmtDateTime(l.data.m.created_at)}</dd></div>
      <div><dt className="text-xs text-slate-500">Brought by</dt><dd>{l.data.m.brought_by ?? "—"}</dd></div>
      <div><dt className="text-xs text-slate-500">Police station</dt><dd>{l.data.m.police_station ?? "—"}</dd></div>
      <div><dt className="text-xs text-slate-500">Police informed</dt><dd>{l.data.m.informed_at ? `${fmtDateTime(l.data.m.informed_at)} · ${l.data.m.informed_officer ?? ""}` : "Not yet"}</dd></div>
      <div className="sm:col-span-2"><dt className="text-xs text-slate-500">History as given</dt><dd className="whitespace-pre-wrap">{l.data.m.history}</dd></div>
      {l.data.m.injuries && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Injuries</dt><dd className="whitespace-pre-wrap">{l.data.m.injuries}</dd></div>}
    </dl>
    <ul className="mt-3 divide-y text-sm">{l.data.e.map((x) => <li key={x.id} className="py-1"><span className="text-xs text-slate-500">{fmtDateTime(x.created_at)} · {x.kind.replace("_", " ")}</span><br />{x.text}</li>)}</ul>
    {err && <Alert kind="error">{err}</Alert>}
    {a.can("mlc", "create") && <div className="mt-2 flex gap-2"><select className="input w-auto" aria-label="Entry type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="note">Note</option><option value="examination">Examination</option><option value="police_intimation">Police intimation</option><option value="document">Document</option><option value="correction">Correction</option></select>
      <input className="input" aria-label="Entry" value={text} onChange={(e) => setText(e.target.value)} /><button className="btn-primary" disabled={!text.trim()} onClick={add}>Add entry</button></div>}
  </>}</Loadable></section>;
}
