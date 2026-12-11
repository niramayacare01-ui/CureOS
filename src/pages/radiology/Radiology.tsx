import { useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useInterval, useLoad, must } from "../../lib/hooks";
import { addDays, ageOf, fmtDateTime, friendlyError, todayIST } from "../../lib/format";
import { Alert, Badge, Field, Loadable, Modal, PageHeader, StatusBadge, Tabs } from "../../components/ui";

const STAGES = [["ordered", "To schedule"], ["scheduled", "Scheduled"], ["performed", "To report"], ["reported", "Draft reports"], ["signed", "Signed"], ["cancelled", "Cancelled"]] as const;
const SAFETY = [
  ["pregnant", "Could the patient be pregnant?"],
  ["metal", "Pacemaker, implant, metal fragments or cochlear implant?"],
  ["contrast_allergy", "Previous reaction to contrast?"],
  ["renal", "Known kidney disease (for contrast)?"],
  ["claustrophobia", "Claustrophobia or needs sedation?"],
] as const;

export default function Radiology() {
  const a = useAuth();
  const [stage, setStage] = useState("ordered"); const [mod, setMod] = useState(""); const [from, setFrom] = useState(addDays(todayIST(), -7)); const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null); const [open, setOpen] = useState<any>(null);
  const mods = useLoad(async () => must(await supabase.from("radiology_modalities").select("id, code, name").eq("org_id", a.orgId!).eq("is_active", true).order("code")), [a.orgId]);
  const l = useLoad(async () => {
    let qy = supabase.from("radiology_requests").select("id, status, priority, accession_no, ordered_at, scheduled_at, performed_at, safety, pacs_url, pndt_form_no, pndt_declaration, pndt_indication, pndt_lmp, pndt_referrer_reg, cancel_reason, exam_id, radiology_exams(name, is_obstetric, template, needs_contrast), radiology_modalities(code, name), patients(id, uhid, full_name, sex, dob)")
      .eq("branch_id", a.branchId!).eq("status", stage).gte("ordered_at", from + "T00:00:00+05:30");
    if (mod) qy = qy.eq("modality_id", mod);
    const r = await qy.order(stage === "scheduled" ? "scheduled_at" : "ordered_at").limit(200);
    if (r.error) throw r.error; return r.data as any[];
  }, [a.branchId, stage, mod, from]);
  useInterval(() => l.reload(), 30_000);
  const rows = (l.data ?? []).filter((r) => !q || `${r.patients?.full_name} ${r.patients?.uhid} ${r.accession_no ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <PageHeader title="Radiology" subtitle={a.currentBranch?.name} />
      {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
      <div className="card mt-3">
        <div className="flex flex-wrap items-end gap-3 border-b p-4">
          <Tabs value={stage} onChange={setStage} tabs={STAGES.map(([key, label]) => ({ key, label }))} />
          <select className="input w-auto" value={mod} onChange={(e) => setMod(e.target.value)} aria-label="Modality"><option value="">All modalities</option>{(mods.data ?? []).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
          <input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Ordered from" />
          <input className="input w-56" placeholder="Patient, UHID or accession" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        </div>
        <Loadable loading={l.loading} error={l.error} onRetry={l.reload} empty={rows.length === 0} emptyTitle="Nothing in this list">
          <table className="table"><thead><tr><th>Exam</th><th>Patient</th><th>Ordered</th><th>{stage === "scheduled" ? "Slot" : "Status"}</th><th></th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td><p className="font-medium">{r.radiology_exams?.name}</p><p className="text-xs text-slate-500">{r.radiology_modalities?.code}{r.accession_no ? ` · ${r.accession_no}` : ""}{r.radiology_exams?.is_obstetric ? " · PC-PNDT" : ""}</p></td>
                <td>{r.patients?.full_name}<p className="text-xs text-slate-500">{r.patients?.uhid} · {r.patients?.sex}/{ageOf(r.patients?.dob)}</p></td>
                <td className="text-sm">{fmtDateTime(r.ordered_at)}{r.priority !== "routine" && <Badge kind="red">{r.priority}</Badge>}</td>
                <td className="text-sm">{stage === "scheduled" ? fmtDateTime(r.scheduled_at) : <StatusBadge s={r.status} />}{r.safety ? "" : <p className="text-xs text-amber-700">Safety form pending</p>}</td>
                <td className="text-right"><button className="btn-secondary px-3 py-1 text-sm" onClick={() => { setMsg(null); setOpen(r); }}>Open</button>
                  {r.status === "signed" && <Link className="btn-ghost px-2 py-1 text-sm" to={`/radiology/report/${r.id}`}>Report</Link>}</td>
              </tr>))}</tbody></table>
        </Loadable>
      </div>
      {open && <Study r={open} onClose={() => setOpen(null)} onDone={(t) => { setMsg({ k: "success", t }); l.reload(); }} />}
    </div>
  );
}

function Study({ r, onClose, onDone }: { r: any; onClose: () => void; onDone: (t: string) => void }) {
  const a = useAuth(); const ob = !!r.radiology_exams?.is_obstetric;
  const canTech = a.can("radiology", "edit"); const canRad = a.can("radiology", "approve");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(""); const [pacs, setPacs] = useState(r.pacs_url ?? "");
  const [safety, setSafety] = useState<Record<string, string>>(r.safety ?? {});
  const [pn, setPn] = useState({ form_no: r.pndt_form_no ?? "", lmp: r.pndt_lmp ?? "", indication: r.pndt_indication ?? "", referrer_reg: r.pndt_referrer_reg ?? "", declaration: !!r.pndt_declaration });
  const tpl: string[] = r.radiology_exams?.template ?? ["Findings"];
  const rep = useLoad(async () => (await supabase.from("radiology_reports").select("id, version, status, sections, impression, amend_reason, signed_at").eq("request_id", r.id).order("version", { ascending: false })).data ?? [], [r.id]);
  const draft = (rep.data ?? []).find((x: any) => x.status === "draft");
  const signed = (rep.data ?? []).find((x: any) => x.status === "signed");
  const [sec, setSec] = useState<Record<string, string> | null>(null); const [imp, setImp] = useState<string | null>(null);
  const curSec = sec ?? (draft?.sections ?? {}); const curImp = imp ?? (draft?.impression ?? "");
  async function run(fn: () => PromiseLike<{ error: any }>, ok: string, close = true) {
    setErr(""); setBusy(true); const { error } = await fn(); setBusy(false);
    if (error) setErr(friendlyError(error)); else { onDone(ok); if (close) onClose(); else rep.reload(); }
  }
  const step = (s: string, data: any, ok: string, close = true) => run(() => supabase.rpc("rad_step", { _req: r.id, _step: s, _data: data }), ok, close);
  return (
    <Modal title={`${r.radiology_exams?.name} · ${r.patients?.full_name}`} onClose={onClose} wide>
      {err && <Alert kind="error">{err}</Alert>}
      <p className="mb-3 text-sm text-slate-500">{r.patients?.uhid} · {r.patients?.sex}/{ageOf(r.patients?.dob)} · ordered {fmtDateTime(r.ordered_at)} {r.accession_no && `· ${r.accession_no}`}</p>
      {canTech && ["ordered", "scheduled"].includes(r.status) && (<>
        <section className="mb-4 rounded-lg border p-3"><h3 className="mb-2 font-semibold">Schedule</h3>
          <div className="flex items-end gap-2"><Field label="Date and time" htmlFor="rat"><input id="rat" type="datetime-local" className="input" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
            <button className="btn-secondary" disabled={!at || busy} onClick={() => step("schedule", { at: new Date(at).toISOString() }, "Scheduled")}>Save slot</button></div></section>
        <section className="mb-4 rounded-lg border p-3"><h3 className="mb-2 font-semibold">Safety questionnaire</h3>
          {SAFETY.map(([k, label]) => (
            <div key={k} className="flex items-center justify-between py-1 text-sm"><span>{label}</span>
              <select className="input w-28" value={safety[k] ?? ""} onChange={(e) => setSafety({ ...safety, [k]: e.target.value })} aria-label={label}><option value="">—</option><option value="no">No</option><option value="yes">Yes</option><option value="na">N/A</option></select></div>))}
          <Field label="Notes" htmlFor="sn"><input id="sn" className="input" value={safety.notes ?? ""} onChange={(e) => setSafety({ ...safety, notes: e.target.value })} /></Field>
          <button className="btn-secondary mt-2" disabled={busy || SAFETY.some(([k]) => !safety[k])} onClick={() => step("safety", safety, "Safety questionnaire saved", false)}>Save questionnaire</button>
          {SAFETY.some(([k]) => safety[k] === "yes") && <p className="mt-2 text-sm text-amber-700">A "yes" answer needs the radiologist's review before the scan.</p>}
        </section>
        {ob && <section className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3"><h3 className="mb-1 font-semibold">PC-PNDT Form F</h3>
          <p className="mb-2 text-xs text-amber-800">Fetal sex is never recorded or disclosed. There is no field for it, and report text that mentions it is refused.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Form F serial number" htmlFor="pf"><input id="pf" className="input" value={pn.form_no} onChange={(e) => setPn({ ...pn, form_no: e.target.value })} /></Field>
            <Field label="LMP" htmlFor="pl"><input id="pl" type="date" className="input" value={pn.lmp} onChange={(e) => setPn({ ...pn, lmp: e.target.value })} /></Field>
            <Field label="Indication" htmlFor="pi"><input id="pi" className="input" value={pn.indication} onChange={(e) => setPn({ ...pn, indication: e.target.value })} /></Field>
            <Field label="Referring doctor's registration no." htmlFor="pr"><input id="pr" className="input" value={pn.referrer_reg} onChange={(e) => setPn({ ...pn, referrer_reg: e.target.value })} /></Field>
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={pn.declaration} onChange={(e) => setPn({ ...pn, declaration: e.target.checked })} /> Patient's declaration and doctor's declaration are signed on the paper Form F</label>
          <button className="btn-secondary mt-2" disabled={busy} onClick={() => step("pndt", pn, "Form F details saved", false)}>Save Form F details</button></section>}
        <section className="mb-2 rounded-lg border p-3"><h3 className="mb-2 font-semibold">Perform</h3>
          <Field label="PACS viewer link (optional)" htmlFor="pu" hint="https link to the study in your PACS, e.g. OHIF"><input id="pu" className="input" value={pacs} onChange={(e) => setPacs(e.target.value)} placeholder="https://" /></Field>
          <div className="mt-2 flex gap-2"><button className="btn-primary" disabled={busy} onClick={() => step("perform", { pacs_url: pacs }, "Marked as performed")}>Mark performed</button>
            <button className="btn-ghost" disabled={busy} onClick={() => { const reason = window.prompt("Reason for cancelling?"); if (reason) step("cancel", { reason }, "Cancelled"); }}>Cancel study</button></div></section>
      </>)}
      {r.pacs_url && <p className="mb-3 text-sm"><a className="text-blue-700 underline" href={r.pacs_url} target="_blank" rel="noreferrer noopener">Open images in PACS viewer</a></p>}
      {["performed", "reported", "signed"].includes(r.status) && (
        <section className="rounded-lg border p-3"><h3 className="mb-2 font-semibold">Report {draft ? `· draft v${draft.version}` : signed ? `· signed v${signed.version} ${fmtDateTime(signed.signed_at)}` : ""}</h3>
          {draft?.amend_reason && <p className="mb-2 text-sm text-amber-700">Amendment: {draft.amend_reason}</p>}
          {canTech && r.status === "performed" && !canRad && <p className="mb-2 text-sm text-slate-500">Waiting for a radiologist to report.</p>}
          {(canRad && (r.status === "performed" || draft)) ? (<>
            {tpl.map((h) => <Field key={h} label={h} htmlFor={`s-${h}`}><textarea id={`s-${h}`} className="input min-h-[60px]" value={curSec[h] ?? ""} onChange={(e) => setSec({ ...curSec, [h]: e.target.value })} /></Field>)}
            <Field label="Impression" htmlFor="imp"><textarea id="imp" className="input min-h-[60px]" value={curImp} onChange={(e) => setImp(e.target.value)} /></Field>
            <div className="mt-2 flex gap-2">
              <button className="btn-secondary" disabled={busy} onClick={() => run(() => supabase.rpc("rad_save_report", { _req: r.id, _sections: curSec, _impression: curImp }), "Draft saved", false)}>Save draft</button>
              <button className="btn-primary" disabled={busy} onClick={async () => {
                setErr(""); setBusy(true);
                const s1 = await supabase.rpc("rad_save_report", { _req: r.id, _sections: curSec, _impression: curImp });
                if (s1.error) { setBusy(false); setErr(friendlyError(s1.error)); return; }
                const s2 = await supabase.rpc("rad_sign", { _report: s1.data }); setBusy(false);
                if (s2.error) setErr(friendlyError(s2.error)); else { onDone("Report signed and released"); onClose(); }
              }}>Sign report</button></div></>)
            : signed ? (<div className="text-sm">{tpl.map((h) => signed.sections?.[h] ? <p key={h} className="mb-1"><b>{h}:</b> {signed.sections[h]}</p> : null)}<p className="mt-2"><b>Impression:</b> {signed.impression}</p>
              {canRad && <button className="btn-secondary mt-3" disabled={busy} onClick={() => { const reason = window.prompt("Reason for amending this signed report?"); if (reason) run(() => supabase.rpc("rad_amend", { _req: r.id, _reason: reason }), "Amendment draft opened", false); }}>Amend report</button>}</div>)
            : <p className="text-sm text-slate-500">No report yet.</p>}
        </section>)}
    </Modal>
  );
}
