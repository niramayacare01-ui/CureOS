import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDate, fmtDateTime, friendlyError } from "../../lib/format";
import { Alert, Badge, Field, Loadable, PageHeader, StatusBadge } from "../../components/ui";
import PatientBanner from "../../components/PatientBanner";
import { slotsFor } from "../appointments/slots";

const TASKS: Record<string, string> = { doctor_summary: "Doctor: discharge summary", nursing: "Nursing: final notes and handover", pharmacy_returns: "Pharmacy: returns and take-home medicines", lab: "Lab: pending results", billing: "Billing: final bill", insurance: "Insurance: final approval" };
const TYPES = [["routine", "Routine discharge"], ["lama", "Left against medical advice (LAMA)"], ["referral", "Referred to another hospital"], ["death", "Death"], ["absconded", "Absconded"]];
type Sec = { key: string; title: string; text: string; draft: string; source: string; missing: boolean; na: boolean; edited: boolean };

export default function Discharge() {
  const { id } = useParams(); const a = useAuth();
  const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null);
  const [type, setType] = useState("routine"); const [secs, setSecs] = useState<Sec[]>([]); const [fu, setFu] = useState(""); const [fuDoc, setFuDoc] = useState("");
  const d = useLoad(async () => {
    const r = await supabase.from("admissions").select("*").eq("id", id!).single(); if (r.error) throw r.error;
    const [t, s, docs] = await Promise.all([
      supabase.from("discharge_tasks").select("*").eq("admission_id", id!).order("due_at"),
      supabase.from("discharge_summaries").select("*").eq("admission_id", id!).maybeSingle(),
      supabase.from("doctors").select("id, name").eq("org_id", r.data.org_id).eq("is_active", true).order("name"),
    ]);
    return { adm: r.data as any, tasks: (t.data ?? []) as any[], sum: s.data as any, docs: (docs.data ?? []) as any[] };
  }, [id]);
  useEffect(() => { const s = d.data?.sum; if (s) { setSecs(s.sections); setFu(s.follow_up_date ?? ""); setFuDoc(s.follow_up_doctor_id ?? ""); } else setSecs([]); }, [d.data?.sum?.id, d.data?.sum?.status]);
  const adm = d.data?.adm; const sum = d.data?.sum; const signed = sum?.status === "signed"; const doctor = a.can("ipd", "approve");
  async function run(fn: string, args: any, ok: string) { setMsg(null); const { error } = await supabase.rpc(fn, args); setMsg(error ? { k: "error", t: friendlyError(error) } : { k: "success", t: ok }); d.reload(); return !error; }
  const save = () => run("save_discharge_summary", { _id: sum.id, _sections: secs.map((s) => ({ key: s.key, text: s.text, na: s.na })), _fu_date: fu || null, _fu_doctor: fuDoc || null, _fu_appt: null }, "Saved");
  async function sign() { if (await save()) await run("sign_discharge_summary", { _id: sum.id }, "Summary signed"); }
  async function task(t: any, status: string) {
    const note = status === "not_needed" ? window.prompt("Why is this not needed?") : (t.kind === "pharmacy_returns" ? window.prompt("Note what was returned or sent home (optional)") ?? "" : "");
    if (note === null) return; run("complete_discharge_task", { _task: t.id, _status: status, _note: note }, "Task updated");
  }
  async function bookFollowUp() {
    if (!fu || !fuDoc) return setMsg({ k: "error", t: "Choose a follow-up date and doctor" });
    let slot: string | undefined;
    try { const r = await slotsFor(fuDoc, fu); if (r.onLeave) return setMsg({ k: "error", t: "The doctor is on leave that day" }); slot = r.slots.find((x) => !x.taken)?.time; } catch (e) { return setMsg({ k: "error", t: friendlyError(e) }); }
    if (!slot) return setMsg({ k: "error", t: "No free OPD slot that day. Pick another date." });
    const { data, error } = await supabase.from("appointments").insert({ org_id: adm.org_id, branch_id: adm.branch_id, patient_id: adm.patient_id, doctor_id: fuDoc, appt_date: fu, slot_start: slot, kind: "follow_up", notes: `Follow-up after ${adm.admission_no}` }).select("id").single();
    if (error) return setMsg({ k: "error", t: friendlyError(error) });
    const l = await supabase.rpc("link_follow_up", { _id: sum.id, _appt: data.id }); if (l.error) return setMsg({ k: "error", t: friendlyError(l.error) });
    setMsg({ k: "success", t: `Follow-up booked for ${fmtDate(fu)} at ${slot.slice(0, 5)}` }); d.reload();
  }
  return (
    <Loadable loading={d.loading} error={d.error} onRetry={d.reload}>
      {adm && <div>
        <PageHeader title={`Discharge · ${adm.admission_no}`} subtitle={adm.reason}
          actions={<div className="flex gap-2">{signed && <Link className="btn-secondary" to={`/ipd/${id}/discharge/print`}>Print summary</Link>}<Link className="btn-ghost" to={`/ipd/${id}`}>Back to admission</Link></div>} />
        {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
        <PatientBanner patientId={adm.patient_id} />
        {adm.status === "admitted" && <section className="card mt-4 p-4">
          <h2 className="mb-2 font-semibold">Order discharge</h2>
          {!doctor ? <p className="text-sm text-slate-600">A doctor orders the discharge.</p> : <div className="flex flex-wrap items-end gap-3">
            <Field label="Type" htmlFor="dt"><select id="dt" className="input" value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <button className="btn-primary" onClick={() => run("order_discharge", { _adm: id, _type: type }, "Discharge ordered. Each department now has a task.")}>Order discharge</button></div>}
        </section>}
        {adm.status === "discharged" && <Alert kind="success">Discharged {fmtDateTime(adm.discharged_at)} ({adm.discharge_type}).</Alert>}
        {adm.status !== "admitted" && <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <section className="card p-4">
            <h2 className="mb-2 font-semibold">Discharge tasks</h2>
            <ul className="space-y-2">{d.data!.tasks.map((t) => {
              const late = t.status === "open" && new Date(t.due_at) < new Date();
              return <li key={t.id} className="rounded border p-2 text-sm">
                <div className="flex justify-between gap-2"><span>{TASKS[t.kind]}</span><StatusBadge s={t.status} /></div>
                <p className={`text-xs ${late ? "text-red-700" : "text-slate-500"}`}>{t.status === "open" ? `Due ${fmtDateTime(t.due_at)}${late ? " · overdue" : ""}` : `${fmtDateTime(t.done_at)}${t.note ? ` · ${t.note}` : ""}`}</p>
                {t.status === "open" && adm.status === "discharge_ordered" && t.kind !== "doctor_summary" && a.can(t.owner_module, t.owner_action) &&
                  <div className="mt-1 flex gap-2"><button className="btn-secondary px-2 py-0.5 text-xs" onClick={() => task(t, "done")}>Done</button><button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => task(t, "not_needed")}>Not needed</button></div>}
              </li>; })}</ul>
            {adm.status === "discharge_ordered" && <div className="mt-4 space-y-2">
              <button className="btn-primary w-full" onClick={() => { if (window.confirm("Complete the discharge? The bed will be released for cleaning.")) run("complete_discharge", { _adm: id }, "Patient discharged"); }}>Complete discharge</button>
              {doctor && !signed && <button className="btn-ghost w-full" onClick={() => { const r = window.prompt("Why withdraw the discharge order?"); if (r) run("revoke_discharge", { _adm: id, _reason: r }, "Discharge order withdrawn"); }}>Withdraw discharge order</button>}
            </div>}
          </section>
          <section className="card p-4 lg:col-span-2">
            <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold">Discharge summary {sum && <StatusBadge s={sum.status} />}</h2>
              {doctor && adm.status === "discharge_ordered" && !signed && <button className="btn-secondary px-3 py-1 text-sm" onClick={() => { if (!sum || window.confirm("Rebuild the draft from the record? Your edits will be replaced.")) run("draft_discharge_summary", { _adm: id }, "Draft built from the record"); }}>{sum ? "Rebuild draft" : "Build draft from record"}</button>}</div>
            {!sum ? <p className="text-sm text-slate-600">No summary yet. The draft is filled only from this admission's record; anything not in the record is left blank and flagged.</p> : <>
              <p className="mb-3 text-xs text-slate-500">Each section shows where its text came from. <Badge kind="amber">Missing</Badge> means the record had nothing; fill it in or mark it not applicable. <Badge kind="blue">Edited</Badge> marks text the doctor changed from the draft.</p>
              {secs.map((s, i) => <div key={s.key} className="mb-3">
                <div className="flex flex-wrap items-center gap-2 text-sm"><b>{s.title}</b><span className="text-xs text-slate-500">from {s.source}</span>
                  {!s.text.trim() && !s.na && <Badge kind="amber">Missing</Badge>}{s.edited && <Badge kind="blue">Edited</Badge>}{s.na && <Badge>Not applicable</Badge>}</div>
                {signed ? <p className="whitespace-pre-wrap text-sm">{s.na ? "Not applicable" : s.text}</p> : <>
                  <textarea aria-label={s.title} className="input mt-1 min-h-[60px]" disabled={!doctor || s.na} value={s.text} onChange={(e) => setSecs(secs.map((x, j) => j === i ? { ...x, text: e.target.value, edited: e.target.value !== x.draft } : x))} />
                  {doctor && !["death", "referral"].includes(s.key) && <label className="text-xs"><input type="checkbox" checked={s.na} onChange={(e) => setSecs(secs.map((x, j) => j === i ? { ...x, na: e.target.checked } : x))} /> Not applicable</label>}</>}
              </div>)}
              <div className="mt-2 grid gap-3 border-t pt-3 sm:grid-cols-3">
                <Field label="Follow-up date" htmlFor="fu"><input id="fu" type="date" className="input" value={fu} onChange={(e) => setFu(e.target.value)} disabled={!!sum.follow_up_appt_id} /></Field>
                <Field label="With" htmlFor="fud"><select id="fud" className="input" value={fuDoc} onChange={(e) => setFuDoc(e.target.value)} disabled={!!sum.follow_up_appt_id}><option value="">Choose…</option>{d.data!.docs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
                <div className="flex items-end">{sum.follow_up_appt_id ? <span className="text-sm text-green-700">Follow-up booked</span> : a.can("appointments", "create") && <button className="btn-secondary" onClick={bookFollowUp}>Book follow-up</button>}</div>
              </div>
              {signed ? <p className="mt-3 text-sm text-green-700">Signed {fmtDateTime(sum.signed_at)}. Signed summaries cannot change.</p> :
                doctor && <div className="mt-3 flex justify-end gap-2"><button className="btn-secondary" onClick={save}>Save</button><button className="btn-primary" onClick={sign}>Sign summary</button></div>}
            </>}
          </section>
        </div>}
      </div>}
    </Loadable>
  );
}

export function DischargePrint() {
  const { id } = useParams();
  const d = useLoad(async () => {
    const r = await supabase.from("admissions").select("*, patients(full_name, uhid, sex, dob), doctors(name), branches(name, address, phone), organisations(name)").eq("id", id!).single(); if (r.error) throw r.error;
    const s = await supabase.from("discharge_summaries").select("*, doctors:follow_up_doctor_id(name)").eq("admission_id", id!).eq("status", "signed").single(); if (s.error) throw s.error;
    supabase.rpc("log_event", { _org: r.data.org_id, _branch: r.data.branch_id, _action: "print", _entity: "discharge_summaries", _entity_id: s.data.id, _summary: "Printed discharge summary" });
    return { a: r.data as any, s: s.data as any };
  }, [id]);
  return <Loadable loading={d.loading} error={d.error}>{d.data && <div className="mx-auto max-w-3xl bg-white p-8 text-sm print:p-0">
    <div className="mb-4 flex justify-between print:hidden"><Link className="btn-ghost" to={`/ipd/${id}/discharge`}>Back</Link><button className="btn-primary" onClick={() => window.print()}>Print</button></div>
    <h1 className="text-center text-lg font-bold">{d.data.a.organisations?.name} · {d.data.a.branches?.name}</h1>
    <p className="text-center text-xs">{d.data.a.branches?.address} {d.data.a.branches?.phone}</p>
    <h2 className="my-3 border-y py-1 text-center font-semibold">DISCHARGE SUMMARY{d.data.a.discharge_type !== "routine" ? ` (${d.data.a.discharge_type.toUpperCase()})` : ""}</h2>
    <p>{d.data.a.patients.full_name} · UHID {d.data.a.patients.uhid} · {d.data.a.admission_no} · Admitted {fmtDateTime(d.data.a.admitted_at)} · Discharged {d.data.a.discharged_at ? fmtDateTime(d.data.a.discharged_at) : "pending"}</p>
    {d.data.s.sections.filter((x: any) => !x.na).map((x: any) => <div key={x.key} className="mt-3"><h3 className="font-semibold">{x.title}</h3><p className="whitespace-pre-wrap">{x.text}</p></div>)}
    {d.data.s.follow_up_date && <p className="mt-3"><b>Follow-up:</b> {fmtDate(d.data.s.follow_up_date)}{d.data.s.doctors ? ` with ${d.data.s.doctors.name}` : ""}</p>}
    <p className="mt-8 text-right">Signed electronically {fmtDateTime(d.data.s.signed_at)}<br />{d.data.a.doctors?.name}</p>
  </div>}</Loadable>;
}
