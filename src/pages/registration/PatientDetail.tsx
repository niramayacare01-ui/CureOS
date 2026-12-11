import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad, must } from "../../lib/hooks";
import { ageOf, fmtDate, fmtDateTime, fmtDay, fmtINR, friendlyError } from "../../lib/format";
import { Alert, Badge, EmptyState, Loadable, Modal, PageHeader, StatusBadge, Tabs } from "../../components/ui";
import PatientBanner from "../../components/PatientBanner";
import PatientPicker, { type PatientLite } from "../../components/PatientPicker";

export default function PatientDetail() {
  const { id = "" } = useParams();
  const [sp] = useSearchParams();
  const a = useAuth();
  const nav = useNavigate();
  const [tab, setTab] = useState("timeline");
  const [walkIn, setWalkIn] = useState(false);
  const [bump, setBump] = useState(0);
  const p = useLoad(async () => must(await supabase.from("patients").select("*").eq("id", id).single()), [id, bump]);
  // every opening of a patient record is audited
  useEffect(() => { if (a.orgId && a.branchId && id) supabase.rpc("log_event", { _org: a.orgId, _branch: a.branchId, _action: "view", _entity: "patients", _entity_id: id, _summary: "Opened patient record" }); }, [id, a.orgId, a.branchId]);

  const pt = p.data as any;
  return (
    <div>
      <PageHeader title="Patient" actions={<>
        <Link className="btn-secondary" to={`/patients/${id}/card`}>Print UHID card</Link>
        {a.can("appointments", "create") && <Link className="btn-secondary" to={`/appointments?patient=${id}`}>Book appointment</Link>}
        {a.can("appointments", "create") && <button className="btn-primary" onClick={() => setWalkIn(true)}>Walk-in now</button>}
      </>} />
      {sp.get("new") && pt && <div className="mb-4"><Alert kind="success">Registered. UHID <strong>{pt.uhid}</strong>.</Alert></div>}
      {pt?.status === "merged" && <div className="mb-4"><Alert kind="warn">This record was merged. <Link className="underline" to={`/patients/${pt.merged_into}`}>Open the primary record</Link>.</Alert></div>}
      <PatientBanner key={bump} patientId={id} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: "timeline", label: "Timeline" }, { key: "details", label: "Details" }, { key: "allergies", label: "Allergies" }, { key: "consents", label: "Consents" }, { key: "family", label: "Family" }, { key: "merge", label: "Duplicates & merge" }]} />
      <Loadable loading={p.loading} error={p.error} onRetry={p.reload}>
        {pt && tab === "timeline" && <Timeline patientId={id} />}
        {pt && tab === "details" && <Details pt={pt} onSaved={() => setBump((b) => b + 1)} />}
        {pt && tab === "allergies" && <Allergies pt={pt} onChange={() => setBump((b) => b + 1)} />}
        {pt && tab === "consents" && <Consents pt={pt} />}
        {pt && tab === "family" && <Family pt={pt} />}
        {pt && tab === "merge" && <Merge pt={pt} />}
      </Loadable>
      {walkIn && pt && <WalkIn patientId={id} onClose={() => setWalkIn(false)} onDone={() => nav("/queue")} />}
    </div>
  );
}

export function WalkIn({ patientId, onClose, onDone }: { patientId: string; onClose: () => void; onDone: (token: number) => void }) {
  const a = useAuth();
  const docs = useLoad(async () => must(await supabase.from("doctors").select("id, name, specialty").eq("org_id", a.orgId!).or(`branch_id.is.null,branch_id.eq.${a.branchId}`).eq("is_active", true).order("name")), [a.branchId]);
  const [doc, setDoc] = useState(""); const [err, setErr] = useState(""); const [tok, setTok] = useState<number | null>(null); const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setErr("");
    const { data, error } = await supabase.rpc("walk_in", { _patient: patientId, _doctor: doc });
    setBusy(false);
    if (error) return setErr(friendlyError(error));
    setTok(data as number);
  }
  return (
    <Modal title="Walk-in" onClose={onClose}>
      {tok ? (<div className="space-y-4 text-center"><p className="text-sm text-slate-600">Token issued</p><p className="text-5xl font-bold text-brand-800">{tok}</p>
        <button className="btn-primary w-full" onClick={() => onDone(tok)}>Go to queue</button></div>) : (
        <div className="space-y-4">
          <Loadable loading={docs.loading} error={docs.error}>
            <label className="label" htmlFor="wd">Doctor</label>
            <select id="wd" className="input" autoFocus value={doc} onChange={(e) => setDoc(e.target.value)}><option value="">Choose…</option>{(docs.data as any[] ?? []).map((d) => <option key={d.id} value={d.id}>{d.name} · {d.specialty}</option>)}</select>
          </Loadable>
          {err && <Alert kind="error">{err}</Alert>}
          <button className="btn-primary w-full" disabled={!doc || busy} onClick={go}>Issue token</button>
        </div>)}
    </Modal>
  );
}

function Timeline({ patientId }: { patientId: string }) {
  const t = useLoad(async () => {
    const ids = ((await supabase.rpc("patient_history_ids", { _patient: patientId })).data as string[] | null) ?? [patientId];
    const [v, n, rx, lab, b] = await Promise.all([
      supabase.from("visits").select("id, visit_no, visit_date, status, doctors(name), created_at").in("patient_id", ids).order("created_at", { ascending: false }).limit(50),
      supabase.from("encounter_notes").select("id, visit_id, complaints, diagnoses, status, signed_at, created_at").in("patient_id", ids),
      supabase.from("prescriptions").select("id, visit_id, rx_no, status, created_at, prescription_items(generic_name, dose, frequency, duration_days, is_active)").in("patient_id", ids),
      supabase.from("lab_requests").select("id, visit_id, status, ordered_at, lab_tests(name), lab_results(status, vals, signed_at)").in("patient_id", ids).order("ordered_at", { ascending: false }),
      supabase.from("bills").select("id, visit_id, bill_no, status, total_paise, created_at").in("patient_id", ids),
    ]);
    return { v: v.data ?? [], n: n.data ?? [], rx: rx.data ?? [], lab: lab.data ?? [], b: b.data ?? [] } as any;
  }, [patientId]);
  const d = t.data;
  return (
    <Loadable loading={t.loading} error={t.error} onRetry={t.reload} empty={!!d && d.v.length === 0 && d.lab.length === 0} emptyTitle="No visits yet">
      {d && <ol className="space-y-3">{d.v.map((v: any) => {
        const note = d.n.find((x: any) => x.visit_id === v.id); const rx = d.rx.find((x: any) => x.visit_id === v.id);
        const labs = d.lab.filter((x: any) => x.visit_id === v.id); const bills = d.b.filter((x: any) => x.visit_id === v.id);
        return (
          <li key={v.id} className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">{fmtDay(v.visit_date)} · {v.doctors?.name ?? "—"} <span className="text-xs text-slate-500">{v.visit_no}</span></p>
              <div className="flex gap-2"><StatusBadge s={v.status} />{note && <Link className="text-sm text-brand-700 underline" to={`/opd/${v.id}`}>Open note</Link>}</div>
            </div>
            {note && <p className="mt-2 text-sm"><span className="text-slate-500">Complaints:</span> {note.complaints || "—"} · <span className="text-slate-500">Diagnosis:</span> {(note.diagnoses ?? []).map((x: any) => `${x.title} (${x.code})`).join(", ") || "—"} <StatusBadge s={note.status} /></p>}
            {rx && <p className="mt-1 text-sm"><span className="text-slate-500">Rx {rx.rx_no ?? "(draft)"}:</span> {(rx.prescription_items ?? []).filter((i: any) => i.is_active).map((i: any) => `${i.generic_name} ${i.frequency} × ${i.duration_days}d`).join("; ")}</p>}
            {labs.map((l: any) => { const s = (l.lab_results ?? []).find((r: any) => r.status === "signed"); return (
              <p key={l.id} className="mt-1 text-sm"><span className="text-slate-500">{l.lab_tests?.name}:</span> {s ? (s.vals as any[]).map((x) => `${x.name} ${x.value ?? ""}${x.unit ? " " + x.unit : ""}${x.flag && x.flag !== "N" ? " [" + x.flag + "]" : ""}`).join(", ") : <StatusBadge s={l.status} />}</p>); })}
            {bills.map((b: any) => <p key={b.id} className="mt-1 text-sm"><span className="text-slate-500">Bill:</span> <Link className="underline" to={`/billing/${b.id}`}>{b.bill_no ?? "open"}</Link> {b.status === "finalised" ? fmtINR(b.total_paise) : ""} <StatusBadge s={b.status} /></p>)}
          </li>);
      })}</ol>}
    </Loadable>
  );
}

function Details({ pt, onSaved }: { pt: any; onSaved: () => void }) {
  const a = useAuth();
  const canEdit = a.can("registration", "edit");
  const [f, setF] = useState({ full_name: pt.full_name, mobile: pt.mobile ?? "", address: pt.address ?? "", city: pt.city ?? "", state: pt.state ?? "", pincode: pt.pincode ?? "", category: pt.category,
    abha_number: pt.abha_number ?? "", abha_address: pt.abha_address ?? "", emergency_name: pt.emergency_name ?? "", emergency_phone: pt.emergency_phone ?? "", dob: pt.dob ?? "", sex: pt.sex });
  const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    const upd: any = {}; for (const [k, v] of Object.entries(f)) upd[k] = v === "" ? null : v;
    upd.is_unknown = pt.is_unknown && f.full_name === pt.full_name;
    const { error } = await supabase.from("patients").update(upd).eq("id", pt.id);
    if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setMsg({ k: "success", t: "Saved. The change is in the audit log." }); onSaved(); }
  }
  const inp = (k: keyof typeof f, label: string, type = "text") => (
    <div><label className="label" htmlFor={`d-${k}`}>{label}</label><input id={`d-${k}`} type={type} disabled={!canEdit} className="input" value={f[k] as string} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>);
  return (
    <form onSubmit={save} className="card grid gap-4 p-6 sm:grid-cols-3">
      {inp("full_name", "Full name")}{inp("dob", "Date of birth", "date")}
      <div><label className="label" htmlFor="d-sex">Sex</label><select id="d-sex" disabled={!canEdit} className="input" value={f.sex} onChange={(e) => setF({ ...f, sex: e.target.value })}><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option><option value="unknown">Unknown</option></select></div>
      {inp("mobile", "Mobile")}
      <div><label className="label" htmlFor="d-cat">Category</label><select id="d-cat" disabled={!canEdit} className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="cash">Cash</option><option value="insurance">Insurance</option><option value="scheme">Scheme</option><option value="corporate">Corporate</option></select></div>
      {inp("address", "Address")}{inp("city", "City")}{inp("state", "State")}{inp("pincode", "PIN code")}
      {inp("abha_number", "ABHA number")}{inp("abha_address", "ABHA address")}{inp("emergency_name", "Emergency contact")}{inp("emergency_phone", "Emergency phone")}
      <div className="text-sm text-slate-500 sm:col-span-3">ID: {pt.id_type ? `${pt.id_type} ending ${pt.id_last4 ?? "—"}` : "not recorded"} · Registered {fmtDateTime(pt.created_at)}</div>
      {msg && <div className="sm:col-span-3"><Alert kind={msg.k}>{msg.t}</Alert></div>}
      {canEdit && <div className="sm:col-span-3 flex justify-end"><button className="btn-primary">Save changes</button></div>}
    </form>
  );
}

function Allergies({ pt, onChange }: { pt: any; onChange: () => void }) {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.from("patient_allergies").select("*").eq("patient_id", pt.id).order("created_at")), [pt.id]);
  const [f, setF] = useState({ substance: "", reaction: "", severity: "moderate" }); const [err, setErr] = useState("");
  async function add(e: FormEvent) {
    e.preventDefault(); setErr(""); if (!f.substance.trim()) return;
    const { error } = await supabase.from("patient_allergies").insert({ ...f, org_id: pt.org_id, branch_id: a.branchId, patient_id: pt.id });
    if (error) return setErr(friendlyError(error)); setF({ substance: "", reaction: "", severity: "moderate" }); l.reload(); onChange();
  }
  async function toggle(x: any) { const { error } = await supabase.from("patient_allergies").update({ is_active: !x.is_active }).eq("id", x.id); if (error) setErr(friendlyError(error)); else { l.reload(); onChange(); } }
  return (
    <div className="card">
      <Loadable loading={l.loading} error={l.error} empty={(l.data as any[])?.length === 0} emptyTitle="No allergies recorded">
        <ul className="divide-y divide-slate-100">{(l.data as any[] ?? []).map((x) => (
          <li key={x.id} className={`flex items-center justify-between px-4 py-2 text-sm ${x.is_active ? "" : "text-slate-400 line-through"}`}>
            <span><strong>{x.substance}</strong> · {x.reaction ?? "reaction not noted"} · {x.severity}</span>
            <button className="btn-ghost px-2 py-1 text-xs" onClick={() => toggle(x)}>{x.is_active ? "Mark entered in error" : "Restore"}</button>
          </li>))}</ul>
      </Loadable>
      <form onSubmit={add} className="flex flex-wrap gap-2 border-t border-slate-200 p-4">
        <input className="input max-w-xs" placeholder="Substance" value={f.substance} onChange={(e) => setF({ ...f, substance: e.target.value })} aria-label="Substance" />
        <input className="input max-w-xs" placeholder="Reaction" value={f.reaction} onChange={(e) => setF({ ...f, reaction: e.target.value })} aria-label="Reaction" />
        <select className="input w-auto" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })} aria-label="Severity"><option value="mild">Mild</option><option value="moderate">Moderate</option><option value="severe">Severe</option></select>
        <button className="btn-secondary">Add allergy</button>
        {err && <div className="w-full"><Alert kind="error">{err}</Alert></div>}
      </form>
    </div>
  );
}

function Consents({ pt }: { pt: any }) {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.from("patient_consents").select("*").eq("patient_id", pt.id).order("recorded_at", { ascending: false })), [pt.id]);
  const [f, setF] = useState({ purpose: "", granted: "true", notes: "" }); const [err, setErr] = useState("");
  async function add(e: FormEvent) {
    e.preventDefault(); setErr(""); if (!f.purpose.trim()) return setErr("Enter the purpose.");
    const { error } = await supabase.from("patient_consents").insert({ org_id: pt.org_id, branch_id: a.branchId, patient_id: pt.id, purpose: f.purpose, granted: f.granted === "true", notes: f.notes || null });
    if (error) return setErr(friendlyError(error)); setF({ purpose: "", granted: "true", notes: "" }); l.reload();
  }
  return (
    <div className="card">
      <Loadable loading={l.loading} error={l.error} empty={(l.data as any[])?.length === 0} emptyTitle="No consents recorded">
        <table className="w-full"><thead className="bg-slate-50"><tr><th className="th">Date</th><th className="th">Purpose</th><th className="th">Decision</th><th className="th">Notes</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{(l.data as any[] ?? []).map((x) => <tr key={x.id}><td className="td">{fmtDay(x.consent_date)}</td><td className="td">{x.purpose}</td><td className="td">{x.granted ? <Badge kind="green">Granted</Badge> : <Badge kind="red">Refused / withdrawn</Badge>}</td><td className="td">{x.notes ?? "—"}</td></tr>)}</tbody></table>
      </Loadable>
      <form onSubmit={add} className="flex flex-wrap gap-2 border-t border-slate-200 p-4">
        <input className="input max-w-xs" placeholder="Purpose" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} aria-label="Purpose" />
        <select className="input w-auto" value={f.granted} onChange={(e) => setF({ ...f, granted: e.target.value })} aria-label="Decision"><option value="true">Granted</option><option value="false">Refused / withdrawn</option></select>
        <input className="input max-w-xs" placeholder="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} aria-label="Notes" />
        <button className="btn-secondary">Record consent</button>
        {err && <div className="w-full"><Alert kind="error">{err}</Alert></div>}
      </form>
    </div>
  );
}

function Family({ pt }: { pt: any }) {
  const a = useAuth();
  const l = useLoad(async () => {
    const [x, y] = await Promise.all([
      supabase.from("patient_family_links").select("id, relation, related:patients!related_patient_id(id, uhid, full_name)").eq("patient_id", pt.id).eq("is_active", true),
      supabase.from("patient_family_links").select("id, relation, related:patients!patient_id(id, uhid, full_name)").eq("related_patient_id", pt.id).eq("is_active", true),
    ]);
    return [...(x.data ?? []), ...(y.data ?? []).map((r: any) => ({ ...r, relation: `${r.relation} (of this patient's relative)` }))] as any[];
  }, [pt.id]);
  const [sel, setSel] = useState<PatientLite | null>(null); const [rel, setRel] = useState(""); const [err, setErr] = useState("");
  async function add() {
    setErr(""); if (!sel || !rel.trim()) return setErr("Choose a patient and relation.");
    const { error } = await supabase.from("patient_family_links").insert({ org_id: pt.org_id, branch_id: a.branchId, patient_id: pt.id, related_patient_id: sel.id, relation: rel.trim() });
    if (error) return setErr(friendlyError(error)); setSel(null); setRel(""); l.reload();
  }
  return (
    <div className="card">
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No family members linked">
        <ul className="divide-y divide-slate-100">{(l.data ?? []).map((r: any) => <li key={r.id} className="px-4 py-2 text-sm"><Link className="font-medium underline" to={`/patients/${r.related?.id}`}>{r.related?.full_name}</Link> · {r.related?.uhid} · {r.relation}</li>)}</ul>
      </Loadable>
      <div className="grid gap-2 border-t border-slate-200 p-4 sm:grid-cols-3">
        <div className="sm:col-span-1">{sel ? <p className="text-sm">Selected: <strong>{sel.full_name}</strong> <button className="underline" onClick={() => setSel(null)}>change</button></p> : <PatientPicker label="Family member" onSelect={(p) => p.id !== pt.id && setSel(p)} />}</div>
        <div><label className="label" htmlFor="rel">Relation</label><input id="rel" className="input" placeholder="e.g. Mother" value={rel} onChange={(e) => setRel(e.target.value)} /></div>
        <div className="self-end"><button className="btn-secondary" onClick={add}>Link</button></div>
        {err && <div className="sm:col-span-3"><Alert kind="error">{err}</Alert></div>}
      </div>
    </div>
  );
}

function Merge({ pt }: { pt: any }) {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.from("patient_merges").select("*, p:patients!primary_id(uhid, full_name), d:patients!duplicate_id(uhid, full_name)").or(`primary_id.eq.${pt.id},duplicate_id.eq.${pt.id}`).order("requested_at", { ascending: false })), [pt.id]);
  const [dup, setDup] = useState<PatientLite | null>(null); const [reason, setReason] = useState(""); const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null);
  async function request() {
    setMsg(null); if (!dup || reason.trim().length < 5) return setMsg({ k: "error", t: "Choose the duplicate record and give a reason." });
    const { error } = await supabase.from("patient_merges").insert({ org_id: pt.org_id, branch_id: a.branchId, primary_id: pt.id, duplicate_id: dup.id, reason: reason.trim(), requested_by: a.session?.user.id });
    if (error) return setMsg({ k: "error", t: friendlyError(error) }); setDup(null); setReason(""); setMsg({ k: "success", t: "Merge requested. A second person with approval rights must approve it." }); l.reload();
  }
  async function decide(id: string, ok: boolean) {
    const { error } = await supabase.rpc("decide_merge", { _merge: id, _approve: ok });
    if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setMsg({ k: "success", t: ok ? "Merged. The duplicate's history now shows on this record." : "Rejected." }); l.reload(); }
  }
  return (
    <div className="card">
      <p className="border-b border-slate-200 px-4 py-2 text-xs text-slate-500">Merging keeps both records and all history. The duplicate is marked merged and points to this record.</p>
      <Loadable loading={l.loading} error={l.error} empty={(l.data as any[])?.length === 0} emptyTitle="No merge requests">
        <ul className="divide-y divide-slate-100">{(l.data as any[] ?? []).map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
            <span>Keep <strong>{m.p?.full_name}</strong> ({m.p?.uhid}) ← merge {m.d?.full_name} ({m.d?.uhid}) · {m.reason} · {fmtDate(m.requested_at)} <StatusBadge s={m.status} /></span>
            {m.status === "pending" && a.can("registration", "approve") && <span className="flex gap-2"><button className="btn-primary px-2 py-1 text-xs" onClick={() => decide(m.id, true)}>Approve merge</button><button className="btn-secondary px-2 py-1 text-xs" onClick={() => decide(m.id, false)}>Reject</button></span>}
          </li>))}</ul>
      </Loadable>
      {a.can("registration", "edit") && pt.status === "active" && (
        <div className="grid gap-2 border-t border-slate-200 p-4 sm:grid-cols-3">
          <div>{dup ? <p className="text-sm">Duplicate: <strong>{dup.full_name}</strong> ({dup.uhid}) <button className="underline" onClick={() => setDup(null)}>change</button></p> : <PatientPicker label="Duplicate record to merge into this one" onSelect={(p) => p.id !== pt.id && setDup(p)} />}</div>
          <div><label className="label" htmlFor="mr">Reason</label><input id="mr" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Same mobile, name and DOB" /></div>
          <div className="self-end"><button className="btn-secondary" onClick={request}>Request merge</button></div>
        </div>)}
      {msg && <div className="p-4"><Alert kind={msg.k}>{msg.t}</Alert></div>}
      {!pt.dob && <p className="px-4 pb-4 text-xs text-slate-500">Age {ageOf(pt.dob)}</p>}
    </div>
  );
}
export { EmptyState };
