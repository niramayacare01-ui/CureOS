import { useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useInterval, useLoad, must } from "../../lib/hooks";
import { fmtDateTime, friendlyError } from "../../lib/format";
import { Alert, Badge, Field, Loadable, Modal, PageHeader, Tabs } from "../../components/ui";
import PatientBanner from "../../components/PatientBanner";
import WardList, { riskKind } from "../../components/WardList";

export function NursingStation() {
  const a = useAuth();
  return <div><PageHeader title="Nursing station" subtitle={`${a.currentBranch?.name ?? ""} · highest NEWS2 first`} /><WardList base="/nursing" /></div>;
}

export default function NursingChart() {
  const { id } = useParams(); const [tab, setTab] = useState("mar");
  const adm = useLoad(async () => must(await supabase.from("admissions").select("id, org_id, branch_id, patient_id, visit_id, admission_no, status, reason").eq("id", id!).single()) as any, [id]);
  return (
    <Loadable loading={adm.loading} error={adm.error}>
      {adm.data && <div>
        <PageHeader title={`Nursing chart · ${adm.data.admission_no}`} subtitle={adm.data.reason} />
        <PatientBanner patientId={adm.data.patient_id} compact />
        <div className="mt-3"><Tabs value={tab} onChange={setTab} tabs={[{ key: "mar", label: "Medicines (MAR)" }, { key: "vitals", label: "Vitals & NEWS2" }, { key: "io", label: "Intake / output" }, { key: "notes", label: "Notes" }, { key: "risk", label: "Risk scores" }, { key: "tasks", label: "Tasks" }, { key: "handover", label: "Handover" }]} /></div>
        <div className="mt-4">
          {tab === "mar" && <Mar adm={adm.data} />}{tab === "vitals" && <Vitals adm={adm.data} />}{tab === "io" && <IO adm={adm.data} />}
          {tab === "notes" && <Notes adm={adm.data} />}{tab === "risk" && <Risk adm={adm.data} />}{tab === "tasks" && <Tasks adm={adm.data} />}{tab === "handover" && <Handover adm={adm.data} />}
        </div>
      </div>}
    </Loadable>
  );
}

function Mar({ adm }: { adm: any }) {
  const a = useAuth(); const [rec, setRec] = useState<any>(null); const [msg, setMsg] = useState("");
  const from = new Date(Date.now() - 12 * 3600e3).toISOString(), to = new Date(Date.now() + 12 * 3600e3).toISOString();
  const l = useLoad(async () => {
    const [due, sos] = await Promise.all([supabase.rpc("mar_due", { _branch: adm.branch_id, _adm: adm.id, _from: from, _to: to }), supabase.from("ipd_med_orders").select("id, generic_name, dose, dose_unit, route, frequency, is_verbal, countersigned_at").eq("admission_id", adm.id).eq("status", "active").eq("frequency", "SOS")]);
    if (due.error) throw due.error; return { due: due.data as any[], sos: sos.data ?? [] };
  }, [adm.id]);
  useInterval(() => l.reload(), 60_000);
  const now = Date.now();
  return (
    <div className="card p-4">
      {msg && <Alert kind="success">{msg}</Alert>}
      <p className="mb-2 text-sm text-slate-500">Doses from 12 hours ago to 12 hours ahead. Stopped medicines drop off at once.</p>
      <Loadable loading={l.loading} error={l.error} onRetry={l.reload} empty={(l.data?.due ?? []).length === 0 && (l.data?.sos ?? []).length === 0} emptyTitle="No medicines due">
        <table className="table"><thead><tr><th>Due</th><th>Medicine</th><th>Status</th><th></th></tr></thead>
          <tbody>{(l.data?.due ?? []).map((d) => {
            const late = !d.entry_status && new Date(d.scheduled_at).getTime() < now - 30 * 60e3;
            return <tr key={d.order_id + d.scheduled_at} className={late ? "bg-red-50" : ""}><td className="text-sm">{fmtDateTime(d.scheduled_at)}</td>
              <td>{d.generic_name} {d.dose} {d.dose_unit} · {d.route} · {d.frequency} {d.is_verbal && !d.countersigned && <Badge kind="amber">verbal, not countersigned</Badge>}</td>
              <td>{d.entry_status ? <Badge kind={d.entry_status === "given" ? "green" : "amber"}>{d.entry_status}{d.entry_reason ? `: ${d.entry_reason}` : ""}</Badge> : late ? <Badge kind="red">overdue</Badge> : <Badge>due</Badge>}</td>
              <td>{!d.entry_status && a.can("nursing", "create") && <button className="btn-primary px-3 py-1 text-sm" onClick={() => setRec(d)}>Record</button>}</td></tr>;
          })}
            {(l.data?.sos ?? []).map((o: any) => <tr key={o.id}><td className="text-sm">When needed</td><td>{o.generic_name} {o.dose} {o.dose_unit} · {o.route} · SOS</td><td /><td>{a.can("nursing", "create") && <button className="btn-secondary px-3 py-1 text-sm" onClick={() => setRec({ order_id: o.id, scheduled_at: new Date().toISOString(), generic_name: o.generic_name, dose: o.dose, dose_unit: o.dose_unit, sos: true })}>Give now</button>}</td></tr>)}
          </tbody></table>
      </Loadable>
      {rec && <MarRecord d={rec} onClose={() => setRec(null)} onDone={(t) => { setRec(null); setMsg(t); l.reload(); }} />}
    </div>
  );
}

function MarRecord({ d, onClose, onDone }: { d: any; onClose: () => void; onDone: (t: string) => void }) {
  const [status, setStatus] = useState("given"); const [reason, setReason] = useState(""); const [pc, setPc] = useState(""); const [dc, setDc] = useState(""); const [ov, setOv] = useState(""); const [err, setErr] = useState("");
  async function save() {
    setErr("");
    if (status !== "given" && !reason.trim()) return setErr("Give the reason");
    if (status === "given" && (!pc || !dc) && !ov.trim()) return setErr("Scan the wristband and the medicine, or give a reason why you can't");
    const { error } = await supabase.rpc("mar_record", { _order: d.order_id, _scheduled: d.scheduled_at, _status: status, _reason: reason, _patient_code: pc, _drug_code: dc, _override: ov });
    if (error) setErr(friendlyError(error)); else onDone(`${d.generic_name}: ${status}`);
  }
  return (
    <Modal title={`${d.generic_name} ${d.dose} ${d.dose_unit}`} onClose={onClose}>
      {err && <Alert kind="error">{err}</Alert>}
      <p className="mb-3 text-sm">Due {fmtDateTime(d.scheduled_at)}</p>
      <div className="mb-3 flex gap-2">{["given", "held", "refused", "missed"].map((s) => <button key={s} className={status === s ? "btn-primary capitalize" : "btn-secondary capitalize"} onClick={() => setStatus(s)}>{s}</button>)}</div>
      {status === "given" ? <>
        <Field label="Scan patient wristband (UHID)" htmlFor="pc"><input id="pc" className="input" autoFocus value={pc} onChange={(e) => setPc(e.target.value)} /></Field>
        <Field label="Scan medicine barcode" htmlFor="dc" hint="Drugs without a barcode use the 8-character code on the pharmacy label"><input id="dc" className="input" value={dc} onChange={(e) => setDc(e.target.value)} /></Field>
        {(!pc || !dc) && <Field label="Why can't you scan?" htmlFor="ov"><input id="ov" className="input" value={ov} onChange={(e) => setOv(e.target.value)} /></Field>}
      </> : <Field label="Reason" htmlFor="rs"><input id="rs" className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
      <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save</button></div>
    </Modal>
  );
}

export function NewsBreakdown({ v }: { v: any }) {
  return <span className="text-xs text-slate-500">{Object.entries(v.parts ?? {}).map(([k, x]: any) => `${k} ${x[0]} (${x[1]})`).join(" · ")}{v.missing?.length ? ` · missing ${v.missing.join(", ")}` : ""}</span>;
}

function Vitals({ adm }: { adm: any }) {
  const a = useAuth();
  const empty = { temp_c: "", pulse: "", bp_sys: "", bp_dia: "", resp_rate: "", spo2: "", consciousness: "A", on_oxygen: false };
  const [v, setV] = useState<any>(empty); const [err, setErr] = useState("");
  const l = useLoad(async () => {
    const r = must(await supabase.from("vitals").select("*").eq("visit_id", adm.visit_id).order("recorded_at", { ascending: false }).limit(30)) as any[];
    const scored = await Promise.all(r.map(async (x) => ({ ...x, news: (await supabase.rpc("news2", { _rr: x.resp_rate, _spo2: x.spo2, _o2: x.on_oxygen, _sys: x.bp_sys, _pulse: x.pulse, _avpu: x.consciousness, _temp: x.temp_c })).data })));
    return scored;
  }, [adm.visit_id]);
  async function save() {
    setErr(""); const n = (x: string) => (x === "" ? null : Number(x));
    const { error } = await supabase.from("vitals").insert({ org_id: adm.org_id, branch_id: adm.branch_id, patient_id: adm.patient_id, visit_id: adm.visit_id, temp_c: n(v.temp_c), pulse: n(v.pulse), bp_sys: n(v.bp_sys), bp_dia: n(v.bp_dia), resp_rate: n(v.resp_rate), spo2: n(v.spo2), consciousness: v.consciousness, on_oxygen: v.on_oxygen });
    if (error) setErr(friendlyError(error)); else { setV(empty); l.reload(); }
  }
  const f = (k: string, label: string) => <Field label={label} htmlFor={k}><input id={k} className="input" inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {a.can("nursing", "create") && <section className="card p-4"><h2 className="mb-2 font-semibold">Record vitals</h2>{err && <Alert kind="error">{err}</Alert>}
        <div className="grid grid-cols-2 gap-2">{f("resp_rate", "Resp. rate /min")}{f("spo2", "SpO2 %")}{f("bp_sys", "BP systolic")}{f("bp_dia", "BP diastolic")}{f("pulse", "Pulse /min")}{f("temp_c", "Temp °C")}
          <Field label="Consciousness" htmlFor="avpu"><select id="avpu" className="input" value={v.consciousness} onChange={(e) => setV({ ...v, consciousness: e.target.value })}><option value="A">Alert</option><option value="C">New confusion</option><option value="V">Voice</option><option value="P">Pain</option><option value="U">Unresponsive</option></select></Field>
          <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" checked={v.on_oxygen} onChange={(e) => setV({ ...v, on_oxygen: e.target.checked })} /> On oxygen</label></div>
        <button className="btn-primary mt-3" onClick={save}>Save vitals</button></section>}
      <section className="card p-4 lg:col-span-2"><h2 className="mb-2 font-semibold">Recent vitals</h2>
        <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No vitals yet">
          <ul className="divide-y">{(l.data ?? []).map((x) => <li key={x.id} className="py-2 text-sm">
            <div className="flex items-center gap-2"><Badge kind={riskKind(x.news?.risk)}>NEWS2 {x.news?.score} · {x.news?.risk}</Badge><span>{fmtDateTime(x.recorded_at)}</span>
              <span>BP {x.bp_sys ?? "—"}/{x.bp_dia ?? "—"} · P {x.pulse ?? "—"} · RR {x.resp_rate ?? "—"} · SpO2 {x.spo2 ?? "—"} · T {x.temp_c ?? "—"}</span></div>
            {x.news && <NewsBreakdown v={x.news} />}
            {x.news?.risk === "high" && <p className="text-xs font-semibold text-red-700">High risk: call the doctor for urgent review</p>}</li>)}</ul>
        </Loadable></section>
    </div>
  );
}

function IO({ adm }: { adm: any }) {
  const a = useAuth(); const [v, setV] = useState({ kind: "intake", route: "Oral", volume_ml: "" }); const [err, setErr] = useState("");
  const since = new Date(Date.now() - 24 * 3600e3).toISOString();
  const l = useLoad(async () => must(await supabase.from("io_entries").select("*").eq("admission_id", adm.id).gte("at", since).order("at", { ascending: false })) as any[], [adm.id]);
  const tot = (k: string) => (l.data ?? []).filter((x) => x.kind === k).reduce((s, x) => s + x.volume_ml, 0);
  async function save() {
    setErr(""); const n = Number(v.volume_ml); if (!n || n < 0) return setErr("Enter the volume in ml");
    const { error } = await supabase.from("io_entries").insert({ org_id: adm.org_id, branch_id: adm.branch_id, admission_id: adm.id, kind: v.kind, route: v.route, volume_ml: n });
    if (error) setErr(friendlyError(error)); else { setV({ ...v, volume_ml: "" }); l.reload(); }
  }
  return (
    <div className="card p-4">
      <p className="mb-3 text-sm">Last 24 hours: intake <b>{tot("intake")} ml</b> · output <b>{tot("output")} ml</b> · balance <b>{tot("intake") - tot("output")} ml</b></p>
      {err && <Alert kind="error">{err}</Alert>}
      {a.can("nursing", "create") && <div className="mb-3 flex flex-wrap gap-2">
        <select className="input w-auto" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value, route: e.target.value === "intake" ? "Oral" : "Urine" })} aria-label="Kind"><option value="intake">Intake</option><option value="output">Output</option></select>
        <select className="input w-auto" value={v.route} onChange={(e) => setV({ ...v, route: e.target.value })} aria-label="Route">{(v.kind === "intake" ? ["Oral", "IV", "RT feed", "Blood"] : ["Urine", "Drain", "Vomit", "Stool", "NG aspirate"]).map((r) => <option key={r}>{r}</option>)}</select>
        <input className="input w-32" placeholder="ml" inputMode="numeric" value={v.volume_ml} onChange={(e) => setV({ ...v, volume_ml: e.target.value })} aria-label="Volume ml" />
        <button className="btn-primary" onClick={save}>Add</button></div>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="Nothing recorded in 24 hours">
        <ul className="text-sm">{(l.data ?? []).map((x) => <li key={x.id} className="border-b py-1">{fmtDateTime(x.at)} · {x.kind} · {x.route} · {x.volume_ml} ml</li>)}</ul></Loadable>
    </div>
  );
}

function Notes({ adm }: { adm: any }) {
  const a = useAuth(); const [t, setT] = useState(""); const [err, setErr] = useState("");
  const l = useLoad(async () => must(await supabase.from("nursing_notes").select("*").eq("admission_id", adm.id).order("at", { ascending: false })) as any[], [adm.id]);
  async function save() { setErr(""); if (!t.trim()) return; const { error } = await supabase.from("nursing_notes").insert({ org_id: adm.org_id, branch_id: adm.branch_id, admission_id: adm.id, note: t }); if (error) setErr(friendlyError(error)); else { setT(""); l.reload(); } }
  return (
    <div className="card p-4">{err && <Alert kind="error">{err}</Alert>}
      {a.can("nursing", "create") && <><textarea className="input min-h-24" value={t} onChange={(e) => setT(e.target.value)} aria-label="Nursing note" placeholder="Nursing note. Saved notes cannot be edited." /><button className="btn-primary mt-2" onClick={save}>Save note</button></>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No notes yet"><ul className="mt-3 divide-y text-sm">{(l.data ?? []).map((n) => <li key={n.id} className="py-2"><p className="text-xs text-slate-500">{fmtDateTime(n.at)}</p><p className="whitespace-pre-wrap">{n.note}</p></li>)}</ul></Loadable>
    </div>
  );
}

const BRADEN: [string, string, string[]][] = [
  ["sensory", "Sensory perception", ["Completely limited", "Very limited", "Slightly limited", "No impairment"]],
  ["moisture", "Moisture", ["Constantly moist", "Very moist", "Occasionally moist", "Rarely moist"]],
  ["activity", "Activity", ["Bedfast", "Chairfast", "Walks occasionally", "Walks frequently"]],
  ["mobility", "Mobility", ["Completely immobile", "Very limited", "Slightly limited", "No limitation"]],
  ["nutrition", "Nutrition", ["Very poor", "Probably inadequate", "Adequate", "Excellent"]],
  ["friction", "Friction and shear", ["Problem", "Potential problem", "No apparent problem"]],
];
const MORSE: [string, string, [string, number][]][] = [
  ["history", "History of falling", [["No", 0], ["Yes", 25]]],
  ["secondary", "Secondary diagnosis", [["No", 0], ["Yes", 15]]],
  ["aid", "Ambulatory aid", [["None / bed rest / nurse assist", 0], ["Crutches / cane / walker", 15], ["Furniture", 30]]],
  ["iv", "IV or heparin lock", [["No", 0], ["Yes", 20]]],
  ["gait", "Gait", [["Normal / bed rest / immobile", 0], ["Weak", 10], ["Impaired", 20]]],
  ["mental", "Mental status", [["Oriented to own ability", 0], ["Forgets limitations", 15]]],
];
function Risk({ adm }: { adm: any }) {
  const a = useAuth(); const [kind, setKind] = useState<"braden" | "morse">("braden"); const [inp, setInp] = useState<Record<string, number>>({}); const [err, setErr] = useState("");
  const l = useLoad(async () => must(await supabase.from("risk_assessments").select("*").eq("admission_id", adm.id).order("at", { ascending: false })) as any[], [adm.id]);
  const keys = kind === "braden" ? BRADEN.map((x) => x[0]) : MORSE.map((x) => x[0]);
  const complete = keys.every((k) => inp[k] != null);
  const score = keys.reduce((s, k) => s + (inp[k] ?? 0), 0);
  const risk = kind === "braden" ? (score <= 9 ? "very high" : score <= 12 ? "high" : score <= 14 ? "moderate" : score <= 18 ? "mild" : "no risk") : score >= 45 ? "high" : score >= 25 ? "moderate" : "low";
  async function save() {
    setErr(""); if (!complete) return setErr("Answer every item");
    const { error } = await supabase.from("risk_assessments").insert({ org_id: adm.org_id, branch_id: adm.branch_id, admission_id: adm.id, kind, inputs: inp, score, risk });
    if (error) setErr(friendlyError(error)); else { setInp({}); l.reload(); }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {a.can("nursing", "create") && <section className="card p-4">{err && <Alert kind="error">{err}</Alert>}
        <div className="mb-3 flex gap-2"><button className={kind === "braden" ? "btn-primary" : "btn-secondary"} onClick={() => { setKind("braden"); setInp({}); }}>Braden (pressure injury)</button><button className={kind === "morse" ? "btn-primary" : "btn-secondary"} onClick={() => { setKind("morse"); setInp({}); }}>Morse (falls)</button></div>
        {kind === "braden" ? BRADEN.map(([k, label, opts]) => <Field key={k} label={label} htmlFor={k}><select id={k} className="input" value={inp[k] ?? ""} onChange={(e) => setInp({ ...inp, [k]: Number(e.target.value) })}><option value="">Choose…</option>{opts.map((o, i) => <option key={o} value={i + 1}>{i + 1}: {o}</option>)}</select></Field>)
          : MORSE.map(([k, label, opts]) => <Field key={k} label={label} htmlFor={k}><select id={k} className="input" value={inp[k] ?? ""} onChange={(e) => setInp({ ...inp, [k]: Number(e.target.value) })}><option value="">Choose…</option>{opts.map(([o, s]) => <option key={o} value={s}>{o} ({s})</option>)}</select></Field>)}
        <p className="my-2 text-sm">Score <b>{complete ? score : "—"}</b> {complete && `· ${risk} risk`}</p>
        <button className="btn-primary" onClick={save}>Save</button></section>}
      <section className="card p-4"><h2 className="mb-2 font-semibold">History</h2>
        <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No assessments yet"><ul className="text-sm">{(l.data ?? []).map((r) => <li key={r.id} className="border-b py-1">{fmtDateTime(r.at)} · {r.kind === "braden" ? "Braden" : "Morse"} {r.score} · {r.risk} risk</li>)}</ul></Loadable></section>
    </div>
  );
}

function Tasks({ adm }: { adm: any }) {
  const a = useAuth(); const [t, setT] = useState(""); const [due, setDue] = useState(""); const [err, setErr] = useState("");
  const l = useLoad(async () => must(await supabase.from("nursing_tasks").select("*").eq("admission_id", adm.id).order("due_at")) as any[], [adm.id]);
  async function add() { setErr(""); if (!t.trim() || !due) return setErr("Enter the task and when it is due"); const { error } = await supabase.from("nursing_tasks").insert({ org_id: adm.org_id, branch_id: adm.branch_id, admission_id: adm.id, title: t, due_at: new Date(due).toISOString() }); if (error) setErr(friendlyError(error)); else { setT(""); setDue(""); l.reload(); } }
  async function done(x: any) { const { error } = await supabase.from("nursing_tasks").update({ status: "done", done_at: new Date().toISOString(), done_by: a.profile?.id }).eq("id", x.id); if (error) setErr(friendlyError(error)); else l.reload(); }
  return (
    <div className="card p-4">{err && <Alert kind="error">{err}</Alert>}
      {a.can("nursing", "create") && <div className="mb-3 flex flex-wrap gap-2"><input className="input w-72" placeholder="e.g. Change IV dressing" value={t} onChange={(e) => setT(e.target.value)} aria-label="Task" /><input type="datetime-local" className="input w-auto" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due" /><button className="btn-primary" onClick={add}>Add task</button></div>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No tasks">
        <ul className="divide-y text-sm">{(l.data ?? []).map((x) => { const over = x.status === "open" && new Date(x.due_at).getTime() < Date.now(); return <li key={x.id} className="flex items-center justify-between py-2"><span className={x.status === "done" ? "text-slate-400 line-through" : ""}>{x.title} · due {fmtDateTime(x.due_at)} {over && <Badge kind="red">overdue</Badge>}</span>{x.status === "open" && a.can("nursing", "edit") && <button className="btn-secondary px-3 py-1 text-sm" onClick={() => done(x)}>Done</button>}</li>; })}</ul></Loadable>
    </div>
  );
}

function Handover({ adm }: { adm: any }) {
  const a = useAuth(); const [open, setOpen] = useState(false); const [err, setErr] = useState("");
  const [v, setV] = useState({ shift: "morning", situation: "", background: "", assessment: "", recommendation: "" });
  const l = useLoad(async () => {
    const r = must(await supabase.from("handovers").select("*").eq("admission_id", adm.id).order("at", { ascending: false })) as any[];
    const ids = [...new Set(r.flatMap((x) => [x.given_by, x.received_by]).filter(Boolean))];
    const names = ids.length ? (await supabase.from("profiles").select("id, full_name").in("id", ids)).data ?? [] : [];
    const nm = new Map(names.map((p: any) => [p.id, p.full_name])); return r.map((x) => ({ ...x, gb: nm.get(x.given_by), rb: nm.get(x.received_by) }));
  }, [adm.id]);
  async function save() { setErr(""); if (!v.situation.trim()) return setErr("Describe the situation"); const { error } = await supabase.from("handovers").insert({ ...v, org_id: adm.org_id, branch_id: adm.branch_id, admission_id: adm.id }); if (error) setErr(friendlyError(error)); else { setOpen(false); l.reload(); } }
  async function ack(h: any) { const { error } = await supabase.from("handovers").update({ received_by: a.profile?.id, received_at: new Date().toISOString() }).eq("id", h.id); if (error) setErr(friendlyError(error)); else l.reload(); }
  return (
    <div className="card p-4">{err && <Alert kind="error">{err}</Alert>}
      {a.can("nursing", "create") && <button className="btn-primary mb-3" onClick={() => setOpen(true)}>Give handover (SBAR)</button>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data ?? []).length === 0} emptyTitle="No handovers yet">
        <ul className="divide-y text-sm">{(l.data ?? []).map((h) => <li key={h.id} className="py-2">
          <p className="text-xs text-slate-500">{h.shift} shift · {fmtDateTime(h.at)} · by {h.gb ?? "—"} · {h.received_at ? `received by ${h.rb ?? "—"} ${fmtDateTime(h.received_at)}` : "not yet received"}</p>
          <p><b>S</b> {h.situation}</p>{h.background && <p><b>B</b> {h.background}</p>}{h.assessment && <p><b>A</b> {h.assessment}</p>}{h.recommendation && <p><b>R</b> {h.recommendation}</p>}
          {!h.received_at && h.given_by !== a.profile?.id && a.can("nursing", "edit") && <button className="btn-secondary mt-1 px-3 py-1 text-sm" onClick={() => ack(h)}>Acknowledge</button>}</li>)}</ul></Loadable>
      {open && <Modal title="Shift handover" onClose={() => setOpen(false)}>
        <Field label="Shift" htmlFor="sh"><select id="sh" className="input" value={v.shift} onChange={(e) => setV({ ...v, shift: e.target.value })}><option value="morning">Morning</option><option value="evening">Evening</option><option value="night">Night</option></select></Field>
        {(["situation", "background", "assessment", "recommendation"] as const).map((k) => <Field key={k} label={k[0].toUpperCase() + k.slice(1)} htmlFor={k}><textarea id={k} className="input" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>)}
        <div className="mt-3 flex justify-end gap-2"><button className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary" onClick={save}>Save</button></div>
      </Modal>}
    </div>
  );
}
