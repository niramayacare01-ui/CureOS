import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad, must } from "../../lib/hooks";
import { fmtDateTime, friendlyError } from "../../lib/format";
import { Alert, Badge, Field, Loadable, Modal, PageHeader, StatusBadge } from "../../components/ui";
import PatientBanner from "../../components/PatientBanner";
import WardList, { riskKind } from "../../components/WardList";
import { NewsBreakdown } from "../nursing/Nursing";

export function RoundsList() {
  const a = useAuth();
  return <div><PageHeader title="Ward rounds" subtitle={`${a.currentBranch?.name ?? ""} · pending results and sickest first`} /><WardList base="/rounds" /></div>;
}

export default function Rounds() {
  const { id } = useParams(); const a = useAuth();
  const adm = useLoad(async () => must(await supabase.from("admissions").select("id, org_id, branch_id, patient_id, visit_id, admission_no, status, reason").eq("id", id!).single()) as any, [id]);
  useEffect(() => { if (adm.data) supabase.rpc("log_event", { _org: adm.data.org_id, _branch: adm.data.branch_id, _action: "view", _entity: "admissions", _entity_id: id, _summary: "Opened rounds" }); }, [adm.data?.id]);
  const active = adm.data && ["admitted", "discharge_ordered"].includes(adm.data.status);
  return (
    <Loadable loading={adm.loading} error={adm.error}>
      {adm.data && <div>
        <PageHeader title={`Rounds · ${adm.data.admission_no}`} subtitle={adm.data.reason} actions={<div className="flex gap-2"><Link className="btn-secondary" to={`/ipd/${id}`}>Admission</Link>{a.can("nursing", "view") && <Link className="btn-secondary" to={`/nursing/${id}`}>Nursing chart</Link>}</div>} />
        <PatientBanner patientId={adm.data.patient_id} compact />
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2"><ProgressNotes adm={adm.data} active={!!active} /><MedOrders adm={adm.data} active={!!active} /><InvOrders adm={adm.data} active={!!active} /></div>
          <div className="space-y-4"><Latest adm={adm.data} /><Problems adm={adm.data} active={!!active} /><Consults adm={adm.data} active={!!active} /></div>
        </div>
      </div>}
    </Loadable>
  );
}

function Latest({ adm }: { adm: any }) {
  const l = useLoad(async () => {
    const v = (await supabase.from("vitals").select("*").eq("visit_id", adm.visit_id).order("recorded_at", { ascending: false }).limit(1)).data?.[0];
    const news = v ? (await supabase.rpc("news2", { _rr: v.resp_rate, _spo2: v.spo2, _o2: v.on_oxygen, _sys: v.bp_sys, _pulse: v.pulse, _avpu: v.consciousness, _temp: v.temp_c })).data : null;
    const nn = (await supabase.from("nursing_notes").select("note, at").eq("admission_id", adm.id).order("at", { ascending: false }).limit(3)).data ?? [];
    return { v, news, nn };
  }, [adm.id]);
  return (
    <section className="card p-4"><h2 className="mb-2 font-semibold">Latest observations</h2>
      <Loadable loading={l.loading} error={l.error}>
        {l.data?.v ? <div className="text-sm"><Badge kind={riskKind(l.data.news?.risk)}>NEWS2 {l.data.news?.score} · {l.data.news?.risk}</Badge> <span className="text-xs text-slate-500">{fmtDateTime(l.data.v.recorded_at)}</span><div className="mt-1"><NewsBreakdown v={l.data.news} /></div></div> : <p className="text-sm text-slate-400">No vitals yet</p>}
        {(l.data?.nn ?? []).length > 0 && <div className="mt-3"><p className="text-xs font-semibold text-slate-500">Recent nursing notes</p>{l.data!.nn.map((n: any, i: number) => <p key={i} className="mt-1 text-sm"><span className="text-xs text-slate-500">{fmtDateTime(n.at)}</span> {n.note}</p>)}</div>}
      </Loadable>
    </section>
  );
}

function ProgressNotes({ adm, active }: { adm: any; active: boolean }) {
  const a = useAuth(); const [edit, setEdit] = useState<any>(null); const [err, setErr] = useState("");
  const l = useLoad(async () => {
    const r = must(await supabase.from("progress_notes").select("*").eq("admission_id", adm.id).order("created_at", { ascending: false })) as any[];
    const ids = [...new Set(r.map((x) => x.author_id))]; const names = ids.length ? (await supabase.from("profiles").select("id, full_name").in("id", ids)).data ?? [] : [];
    const nm = new Map(names.map((p: any) => [p.id, p.full_name])); return r.map((x) => ({ ...x, author: nm.get(x.author_id) }));
  }, [adm.id]);
  const doc = a.can("ipd", "approve");
  async function start(kind: string, addendum_to?: string) {
    setErr(""); const { data, error } = await supabase.from("progress_notes").insert({ org_id: adm.org_id, branch_id: adm.branch_id, admission_id: adm.id, kind, addendum_to: addendum_to ?? null, author_id: a.profile?.id }).select().single();
    if (error) setErr(friendlyError(error)); else setEdit(data);
  }
  return (
    <section className="card p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Progress notes</h2>
        {active && doc && <div className="flex gap-2"><button className="btn-primary px-3 py-1 text-sm" onClick={() => start("soap")}>New SOAP note</button><button className="btn-secondary px-3 py-1 text-sm" onClick={() => start("procedure")}>Procedure note</button></div>}</div>
      {err && <Alert kind="error">{err}</Alert>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No notes yet">
        <ul className="divide-y">{(l.data ?? []).map((n) => <li key={n.id} className="py-2 text-sm">
          <p className="text-xs text-slate-500">{n.kind === "soap" ? "SOAP" : n.kind} · {n.author} · {fmtDateTime(n.created_at)} · {n.status === "signed" ? `signed ${fmtDateTime(n.signed_at)}` : <Badge kind="amber">draft</Badge>}{n.addendum_to && " · addendum"}</p>
          {n.kind === "soap" && <>{n.subjective && <p><b>S</b> {n.subjective}</p>}{n.objective && <p><b>O</b> {n.objective}</p>}{n.assessment && <p><b>A</b> {n.assessment}</p>}{n.plan && <p><b>P</b> {n.plan}</p>}</>}
          {n.kind === "procedure" && <><p><b>{n.procedure_name}</b>{n.indication && ` · for ${n.indication}`}</p>{n.findings && <p>Findings: {n.findings}</p>}<p>Complications: {n.complications || "none recorded"}</p></>}
          {n.kind === "addendum" && <p className="whitespace-pre-wrap">{n.plan}</p>}
          <div className="mt-1 flex gap-2">{n.status === "draft" && n.author_id === a.profile?.id && <button className="btn-secondary px-2 py-0.5 text-xs" onClick={() => setEdit(n)}>Continue</button>}
            {n.status === "signed" && doc && active && n.kind !== "addendum" && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => start("addendum", n.id)}>Add addendum</button>}</div></li>)}</ul>
      </Loadable>
      {edit && <NoteEditor note={edit} onClose={() => { setEdit(null); l.reload(); }} />}
    </section>
  );
}

function NoteEditor({ note, onClose }: { note: any; onClose: () => void }) {
  const [v, setV] = useState<any>(note); const [err, setErr] = useState(""); const [saved, setSaved] = useState("");
  const fields: [string, string][] = note.kind === "soap" ? [["subjective", "Subjective"], ["objective", "Objective"], ["assessment", "Assessment"], ["plan", "Plan"]]
    : note.kind === "procedure" ? [["procedure_name", "Procedure"], ["indication", "Indication"], ["findings", "Findings"], ["complications", "Complications"]] : [["plan", "Addendum"]];
  async function save() {
    setErr(""); const patch = Object.fromEntries(fields.map(([k]) => [k, v[k] ?? null]));
    const { error } = await supabase.from("progress_notes").update(patch).eq("id", note.id); if (error) { setErr(friendlyError(error)); return false; } setSaved("Draft saved"); return true;
  }
  async function sign() { if (!(await save())) return; const { error } = await supabase.rpc("sign_progress_note", { _note: note.id }); if (error) setErr(friendlyError(error)); else onClose(); }
  return (
    <Modal title={note.kind === "soap" ? "SOAP progress note" : note.kind === "procedure" ? "Procedure note" : "Addendum"} onClose={onClose} wide>
      {err && <Alert kind="error">{err}</Alert>}{saved && !err && <p className="mb-2 text-xs text-green-700">{saved}</p>}
      {fields.map(([k, label]) => <Field key={k} label={label} htmlFor={k}><textarea id={k} className="input min-h-20" value={v[k] ?? ""} onChange={(e) => { setV({ ...v, [k]: e.target.value }); setSaved(""); }} /></Field>)}
      <p className="text-xs text-slate-500">Signed notes are locked. Changes after signing go in an addendum.</p>
      <div className="mt-3 flex justify-end gap-2"><button className="btn-secondary" onClick={save}>Save draft</button><button className="btn-primary" onClick={sign}>Sign</button></div>
    </Modal>
  );
}

function MedOrders({ adm, active }: { adm: any; active: boolean }) {
  const a = useAuth(); const [open, setOpen] = useState(false); const [err, setErr] = useState(""); const [all, setAll] = useState(false);
  const l = useLoad(async () => {
    let q = supabase.from("ipd_med_orders").select("*").eq("admission_id", adm.id).order("ordered_at", { ascending: false });
    if (!all) q = q.eq("status", "active"); return must(await q) as any[];
  }, [adm.id, all]);
  const doc = a.can("ipd", "approve");
  async function stop(o: any) { const r = window.prompt(`Why stop ${o.generic_name}?`); if (!r) return; const { error } = await supabase.rpc("med_order_stop", { _order: o.id, _reason: r }); if (error) setErr(friendlyError(error)); else l.reload(); }
  async function cs(o: any) { const { error } = await supabase.rpc("med_order_countersign", { _order: o.id }); if (error) setErr(friendlyError(error)); else l.reload(); }
  return (
    <section className="card p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Medication orders</h2>
        <div className="flex items-center gap-2"><label className="text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show stopped</label>
          {active && (doc || a.can("nursing", "create")) && <button className="btn-primary px-3 py-1 text-sm" onClick={() => setOpen(true)}>{doc ? "Order medicine" : "Enter verbal order"}</button>}</div></div>
      {err && <Alert kind="error">{err}</Alert>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No medicines ordered">
        <ul className="divide-y">{(l.data ?? []).map((o) => {
          const overdue = o.is_verbal && !o.countersigned_at && o.countersign_due_at && new Date(o.countersign_due_at).getTime() < Date.now();
          return <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span><b>{o.generic_name}</b> {o.dose} {o.dose_unit} · {o.route} · {o.frequency}{o.instructions && ` · ${o.instructions}`}
              <span className="block text-xs text-slate-500">from {fmtDateTime(o.start_at)}{o.stop_at && ` until ${fmtDateTime(o.stop_at)}`}{o.stop_reason && ` · stopped: ${o.stop_reason}`}{o.override_reason && ` · override: ${o.override_reason}`}</span>
              {o.is_verbal && <span className="block text-xs">{o.countersigned_at ? `Verbal (${o.verbal_doctor}), countersigned ${fmtDateTime(o.countersigned_at)}` : <Badge kind={overdue ? "red" : "amber"}>Verbal from {o.verbal_doctor}: countersign by {fmtDateTime(o.countersign_due_at)}</Badge>}</span>}</span>
            <span className="flex gap-2"><StatusBadge s={o.status} />{doc && o.is_verbal && !o.countersigned_at && <button className="btn-secondary px-2 py-0.5 text-xs" onClick={() => cs(o)}>Countersign</button>}{doc && o.status === "active" && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => stop(o)}>Stop</button>}</span></li>;
        })}</ul>
      </Loadable>
      {open && <MedOrderForm adm={adm} verbal={!doc} onClose={() => setOpen(false)} onDone={() => { setOpen(false); l.reload(); }} />}
    </section>
  );
}

function MedOrderForm({ adm, verbal, onClose, onDone }: { adm: any; verbal: boolean; onClose: () => void; onDone: () => void }) {
  const a = useAuth(); const [q, setQ] = useState(""); const [res, setRes] = useState<any[]>([]); const [drug, setDrug] = useState<any>(null);
  const [v, setV] = useState({ dose: "1", unit: "tablet", route: "", freq: "BD", days: "5", instructions: "", override: "", doctor: "" }); const [err, setErr] = useState(""); const [warn, setWarn] = useState(false);
  useEffect(() => {
    const s = q.trim().replace(/[%,()]/g, ""); if (s.length < 2) { setRes([]); return; }
    const t = setTimeout(async () => setRes((await supabase.from("drugs").select("id, generic_name, brand_name, strength, form, route").eq("org_id", a.orgId!).eq("is_active", true).or(`generic_name.ilike.%${s}%,brand_name.ilike.%${s}%`).limit(10)).data ?? []), 200);
    return () => clearTimeout(t);
  }, [q, a.orgId]);
  async function save() {
    setErr(""); if (!drug) return setErr("Choose the medicine");
    const { error } = await supabase.rpc("med_order_create", { _adm: adm.id, _drug: drug.id, _dose: Number(v.dose), _unit: v.unit, _route: v.route || drug.route, _freq: v.freq, _instructions: v.instructions, _days: Number(v.days) || 0, _override: v.override, _verbal_doctor: verbal ? v.doctor : null });
    if (error) { const m = friendlyError(error); setErr(m); if (/override/i.test(m)) setWarn(true); } else onDone();
  }
  return (
    <Modal title={verbal ? "Verbal medication order" : "Order medicine"} onClose={onClose} wide>
      {err && <Alert kind={warn ? "warn" : "error"}>{err}</Alert>}
      {verbal && <Alert kind="info">A doctor must countersign this order within the time set for the branch.</Alert>}
      {drug ? <p className="mb-3 rounded bg-slate-50 p-2 text-sm"><b>{drug.generic_name}</b> {drug.strength} {drug.form}{drug.brand_name && ` (${drug.brand_name})`} <button className="btn-ghost px-2 text-xs" onClick={() => setDrug(null)}>Change</button></p>
        : <div className="relative mb-3"><input className="input" autoFocus placeholder="Search generic or brand" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search medicine" />
          {res.length > 0 && <ul className="absolute z-20 mt-1 w-full rounded-lg border bg-white shadow-lg">{res.map((d) => <li key={d.id}><button className="w-full px-3 py-1.5 text-left text-sm hover:bg-brand-50" onClick={() => { setDrug(d); setV({ ...v, route: d.route, unit: d.form }); setRes([]); }}>{d.generic_name} {d.strength} {d.form} <span className="text-xs text-slate-500">{d.brand_name}</span></button></li>)}</ul>}</div>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Dose" htmlFor="ds"><input id="ds" className="input" inputMode="decimal" value={v.dose} onChange={(e) => setV({ ...v, dose: e.target.value })} /></Field>
        <Field label="Unit" htmlFor="du"><input id="du" className="input" value={v.unit} onChange={(e) => setV({ ...v, unit: e.target.value })} /></Field>
        <Field label="Route" htmlFor="rt"><input id="rt" className="input" value={v.route} onChange={(e) => setV({ ...v, route: e.target.value })} /></Field>
        <Field label="Frequency" htmlFor="fq"><select id="fq" className="input" value={v.freq} onChange={(e) => setV({ ...v, freq: e.target.value })}>{["OD", "BD", "TDS", "QID", "Q4H", "Q6H", "Q8H", "HS", "SOS", "STAT", "WEEKLY"].map((f) => <option key={f}>{f}</option>)}</select></Field>
        <Field label="Days (0 = until stopped)" htmlFor="dd"><input id="dd" className="input" inputMode="numeric" value={v.days} onChange={(e) => setV({ ...v, days: e.target.value })} /></Field>
        <Field label="Instructions" htmlFor="in"><input id="in" className="input" value={v.instructions} onChange={(e) => setV({ ...v, instructions: e.target.value })} /></Field>
        {verbal && <Field label="Doctor who gave the order" htmlFor="vd"><input id="vd" className="input" value={v.doctor} onChange={(e) => setV({ ...v, doctor: e.target.value })} /></Field>}
        {warn && <div className="sm:col-span-3"><Field label="Reason to override the warning" htmlFor="ov"><input id="ov" className="input" value={v.override} onChange={(e) => setV({ ...v, override: e.target.value })} /></Field></div>}
      </div>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save order</button></div>
    </Modal>
  );
}

export function InvOrders({ adm, active }: { adm: any; active: boolean }) {
  const a = useAuth(); const [q, setQ] = useState(""); const [res, setRes] = useState<any[]>([]); const [prio, setPrio] = useState("routine"); const [err, setErr] = useState("");
  const l = useLoad(async () => {
    const [o, lab, rad] = await Promise.all([
      supabase.from("orders").select("id, kind, description, status, priority, ordered_at").eq("visit_id", adm.visit_id).neq("kind", "consultation").order("ordered_at", { ascending: false }),
      supabase.from("lab_requests").select("id, order_id, status").eq("visit_id", adm.visit_id),
      supabase.from("radiology_requests").select("id, order_id, status").eq("visit_id", adm.visit_id)]);
    const lm = new Map((lab.data ?? []).map((x: any) => [x.order_id, x])), rm = new Map((rad.data ?? []).map((x: any) => [x.order_id, x]));
    return (o.data ?? []).map((x: any) => ({ ...x, lab: lm.get(x.id), rad: rm.get(x.id) }));
  }, [adm.visit_id]);
  useEffect(() => {
    const s = q.trim().replace(/[%,()]/g, ""); if (s.length < 2) { setRes([]); return; }
    const t = setTimeout(async () => setRes((await supabase.from("services").select("id, code, name, kind").eq("org_id", a.orgId!).in("kind", ["lab", "radiology", "procedure"]).eq("is_active", true).or(`name.ilike.%${s}%,code.ilike.%${s}%`).limit(10)).data ?? []), 200);
    return () => clearTimeout(t);
  }, [q, a.orgId]);
  async function add(s: any) {
    setErr("");
    const lt = s.kind === "lab" ? (await supabase.from("lab_tests").select("id").eq("service_id", s.id).maybeSingle()).data : null;
    const rxe = s.kind === "radiology" ? (await supabase.from("radiology_exams").select("id").eq("service_id", s.id).maybeSingle()).data : null;
    const { error } = await supabase.from("orders").insert({ org_id: adm.org_id, branch_id: adm.branch_id, patient_id: adm.patient_id, visit_id: adm.visit_id, kind: s.kind, service_id: s.id, lab_test_id: lt?.id ?? null, radiology_exam_id: rxe?.id ?? null, description: s.name, priority: prio });
    if (error) setErr(friendlyError(error)); else { setQ(""); setRes([]); l.reload(); }
  }
  return (
    <section className="card p-4"><h2 className="mb-2 font-semibold">Investigations & procedures</h2>
      {err && <Alert kind="error">{err}</Alert>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No investigations ordered">
        <ul className="mb-3 divide-y">{(l.data ?? []).map((o: any) => <li key={o.id} className="flex items-center justify-between py-1.5 text-sm">
          <span>{o.description} <span className="text-xs uppercase text-slate-500">{o.kind}</span> {o.priority !== "routine" && <Badge kind="red">{o.priority}</Badge>} <span className="text-xs text-slate-500">{fmtDateTime(o.ordered_at)}</span></span>
          <span className="flex items-center gap-2"><StatusBadge s={o.lab?.status ?? o.rad?.status ?? o.status} />
            {o.lab?.status === "signed" && <Link className="text-xs text-blue-700 underline" to={`/lab/report/${o.lab.id}`}>Result</Link>}
            {o.rad?.status === "signed" && <Link className="text-xs text-blue-700 underline" to={`/radiology/report/${o.rad.id}`}>Report</Link>}</span></li>)}</ul>
      </Loadable>
      {active && a.can("opd_emr", "create") && <div className="relative flex gap-2">
        <input className="input" placeholder="Order a test or procedure" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search investigations" onKeyDown={(e) => { if (e.key === "Enter" && res[0]) { e.preventDefault(); add(res[0]); } }} />
        <select className="input w-auto" value={prio} onChange={(e) => setPrio(e.target.value)} aria-label="Priority"><option value="routine">Routine</option><option value="urgent">Urgent</option><option value="stat">STAT</option></select>
        {res.length > 0 && <ul className="absolute top-full z-20 mt-1 w-full rounded-lg border bg-white shadow-lg">{res.map((s) => <li key={s.id}><button className="w-full px-3 py-1.5 text-left text-sm hover:bg-brand-50" onClick={() => add(s)}>{s.name} <span className="text-xs text-slate-500">{s.code} · {s.kind}</span></button></li>)}</ul>}
      </div>}
    </section>
  );
}

function Problems({ adm, active }: { adm: any; active: boolean }) {
  const a = useAuth(); const [p, setP] = useState(""); const [err, setErr] = useState("");
  const l = useLoad(async () => must(await supabase.from("problem_list").select("*").eq("admission_id", adm.id).order("status").order("noted_at")) as any[], [adm.id]);
  async function add() { setErr(""); if (!p.trim()) return; const { error } = await supabase.from("problem_list").insert({ org_id: adm.org_id, branch_id: adm.branch_id, admission_id: adm.id, problem: p.trim() }); if (error) setErr(friendlyError(error)); else { setP(""); l.reload(); } }
  async function resolve(x: any) { const { error } = await supabase.from("problem_list").update({ status: "resolved", resolved_at: new Date().toISOString() }).eq("id", x.id); if (error) setErr(friendlyError(error)); else l.reload(); }
  return (
    <section className="card p-4"><h2 className="mb-2 font-semibold">Problem list</h2>{err && <Alert kind="error">{err}</Alert>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No problems listed">
        <ul className="mb-2 text-sm">{(l.data ?? []).map((x) => <li key={x.id} className="flex items-center justify-between border-b py-1"><span className={x.status === "resolved" ? "text-slate-400 line-through" : ""}>{x.problem}</span>{x.status === "active" && active && a.can("ipd", "edit") && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => resolve(x)}>Resolved</button>}</li>)}</ul></Loadable>
      {active && a.can("ipd", "create") && <div className="flex gap-2"><input className="input" value={p} onChange={(e) => setP(e.target.value)} placeholder="Add a problem" aria-label="Problem" /><button className="btn-secondary" onClick={add}>Add</button></div>}
    </section>
  );
}

function Consults({ adm, active }: { adm: any; active: boolean }) {
  const a = useAuth(); const [open, setOpen] = useState(false); const [resp, setResp] = useState<any>(null); const [err, setErr] = useState("");
  const [v, setV] = useState({ to_doctor_id: "", reason: "", urgency: "routine" }); const [text, setText] = useState("");
  const l = useLoad(async () => must(await supabase.from("consult_requests").select("*, doctors(name)").eq("admission_id", adm.id).order("requested_at", { ascending: false })) as any[], [adm.id]);
  const docs = useLoad(async () => (await supabase.from("doctors").select("id, name, specialty").eq("org_id", adm.org_id).eq("is_active", true).order("name")).data ?? [], [adm.org_id]);
  async function add() { setErr(""); if (!v.to_doctor_id || !v.reason.trim()) return setErr("Choose the doctor and give a reason"); const { error } = await supabase.from("consult_requests").insert({ ...v, org_id: adm.org_id, branch_id: adm.branch_id, admission_id: adm.id }); if (error) setErr(friendlyError(error)); else { setOpen(false); l.reload(); } }
  async function respond() { const { error } = await supabase.from("consult_requests").update({ status: "seen", response: text, responded_by: a.profile?.id, responded_at: new Date().toISOString() }).eq("id", resp.id); if (error) setErr(friendlyError(error)); else { setResp(null); setText(""); l.reload(); } }
  return (
    <section className="card p-4"><div className="mb-2 flex justify-between"><h2 className="font-semibold">Consults</h2>{active && a.can("ipd", "create") && <button className="btn-secondary px-3 py-1 text-sm" onClick={() => setOpen(true)}>Request</button>}</div>
      {err && <Alert kind="error">{err}</Alert>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No consults">
        <ul className="text-sm">{(l.data ?? []).map((c) => <li key={c.id} className="border-b py-1"><p>{c.doctors?.name} · {c.reason} {c.urgency !== "routine" && <Badge kind="red">{c.urgency}</Badge>} <StatusBadge s={c.status} /></p>
          {c.response && <p className="text-slate-600">Reply: {c.response} <span className="text-xs">({fmtDateTime(c.responded_at)})</span></p>}
          {c.status === "requested" && a.can("ipd", "approve") && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setResp(c)}>Respond</button>}</li>)}</ul></Loadable>
      {open && <Modal title="Request a consult" onClose={() => setOpen(false)}>
        <Field label="Doctor" htmlFor="cd"><select id="cd" className="input" value={v.to_doctor_id} onChange={(e) => setV({ ...v, to_doctor_id: e.target.value })}><option value="">Choose…</option>{(docs.data as any[] ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}{d.specialty && ` · ${d.specialty}`}</option>)}</select></Field>
        <Field label="Reason" htmlFor="crs"><textarea id="crs" className="input" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} /></Field>
        <Field label="Urgency" htmlFor="cu"><select id="cu" className="input" value={v.urgency} onChange={(e) => setV({ ...v, urgency: e.target.value })}><option value="routine">Routine</option><option value="urgent">Urgent</option><option value="emergency">Emergency</option></select></Field>
        <div className="mt-3 flex justify-end gap-2"><button className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary" onClick={add}>Send</button></div></Modal>}
      {resp && <Modal title="Consult reply" onClose={() => setResp(null)}><textarea className="input min-h-24" value={text} onChange={(e) => setText(e.target.value)} aria-label="Reply" /><div className="mt-3 flex justify-end"><button className="btn-primary" disabled={!text.trim()} onClick={respond}>Save reply</button></div></Modal>}
    </section>
  );
}
