import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDate, fmtDateTime, fmtINR, friendlyError, rupees, toPaise } from "../../lib/format";
import { Alert, Field, Loadable, PageHeader } from "../../components/ui";
import { ClaimStatus, PAYER_KINDS } from "./Insurance";

const EVENT: Record<string, string> = {
  created: "Claim opened", preauth_submitted: "Pre-authorisation sent", preauth_approved: "Pre-authorisation approved", preauth_rejected: "Pre-authorisation rejected",
  enhancement_requested: "Enhancement requested", enhancement_approved: "Enhancement approved", enhancement_rejected: "Enhancement rejected",
  query_raised: "Query from payer", query_answered: "Query answered", claim_submitted: "Final claim sent", deduction: "Deduction", settlement: "Settlement received",
  rejected: "Claim rejected", closed: "Closed", note: "Note",
};
// which manual updates make sense at each status; the server re-checks every one
const ACTIONS: Record<string, string[]> = {
  draft: ["preauth_submitted", "closed", "note"], preauth_rejected: ["preauth_submitted", "closed", "note"],
  preauth_submitted: ["preauth_approved", "preauth_rejected", "query_raised", "note"], preauth_query: ["query_answered", "preauth_approved", "preauth_rejected", "note"],
  preauth_approved: ["enhancement_requested", "enhancement_approved", "enhancement_rejected", "claim_submitted", "note"],
  claim_submitted: ["settlement", "deduction", "query_raised", "rejected", "note"], claim_query: ["query_answered", "settlement", "deduction", "rejected", "note"],
  partly_settled: ["settlement", "deduction", "query_raised", "rejected", "note"], settled: ["note"], rejected: ["note"], closed: ["note"],
};
const NEEDS_AMOUNT = ["preauth_approved", "enhancement_requested", "enhancement_approved", "claim_submitted", "settlement", "deduction"];
const NEEDS_REASON = ["preauth_rejected", "enhancement_requested", "enhancement_rejected", "query_raised", "query_answered", "deduction", "rejected", "closed", "note"];

export default function Claim() {
  const { id } = useParams(); const a = useAuth(); const [n, setN] = useState(0);
  const d = useLoad(async () => {
    const [c, docs, ev] = await Promise.all([
      supabase.from("claims").select("*, patients(full_name, uhid), payers(name, kind), policy:policy_id(policy_no, member_id, eligibility, valid_to, sum_insured_paise), admissions(id, admission_no, status), scheme_packages(code, name, rate_paise)").eq("id", id!).single(),
      supabase.from("claim_documents").select("*").eq("claim_id", id!).order("stage", { ascending: false }).order("name"),
      supabase.from("claim_events").select("*").eq("claim_id", id!).order("at", { ascending: false })]);
    if (c.error) throw c.error; return { c: c.data as any, docs: (docs.data ?? []) as any[], ev: (ev.data ?? []) as any[] };
  }, [id, n]);
  const stage = d.data && ["draft", "preauth_rejected", "preauth_submitted", "preauth_query"].includes(d.data.c.status) ? "preauth" : "claim";
  const chk = useLoad(async () => { const r = await supabase.rpc("claim_rules_check", { _claim: id, _stage: stage }); if (r.error) throw r.error; return r.data as { rule: string; problem: string }[]; }, [id, n, stage]);
  const reload = () => setN(n + 1);
  const canEdit = a.can("insurance", "edit");
  return <Loadable loading={d.loading && !d.data} error={d.error} onRetry={d.reload}>{d.data && (() => { const c = d.data.c; const out = c.claimed_paise - c.settled_paise - c.deducted_paise; return <div>
    <PageHeader title={`Claim ${c.claim_no}`} subtitle={`${c.patients.full_name} · ${c.patients.uhid} · ${c.payers.name} (${PAYER_KINDS[c.payers.kind]})`} actions={<ClaimStatus s={c.status} />} />
    <div className="mb-4 grid gap-3 sm:grid-cols-5">
      {[["Estimate", c.estimate_paise], ["Approved", c.approved_paise], ["Claimed", c.claimed_paise], ["Settled", c.settled_paise], ["Deducted", c.deducted_paise]].map(([l, v]) => <div key={l as string} className="card p-3"><p className="text-xs uppercase text-slate-500">{l}</p><p className="text-lg font-semibold">{fmtINR(v as number)}</p></div>)}
    </div>
    {c.claimed_paise > 0 && <Alert kind={out === 0 ? "success" : "info"}>Claimed {fmtINR(c.claimed_paise)} = settled {fmtINR(c.settled_paise)} + deducted {fmtINR(c.deducted_paise)} + outstanding <b>{fmtINR(out)}</b></Alert>}
    <div className="mt-4 grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Details c={c} canEdit={canEdit} onSaved={reload} />
        <section className="card p-4"><h2 className="mb-2 font-semibold">Document checklist</h2>
          {["preauth", "claim"].map((st) => <div key={st} className="mb-3"><h3 className="mb-1 text-sm font-medium text-slate-600">{st === "preauth" ? "Pre-authorisation" : "Final claim"}</h3>
            <ul className="divide-y divide-slate-100">{d.data!.docs.filter((x) => x.stage === st).map((x) => <DocRow key={x.id} doc={x} canEdit={canEdit && !["settled", "closed", "rejected"].includes(c.status)} onSaved={reload} />)}</ul></div>)}
          {canEdit && <AddDoc claim={c.id} onSaved={reload} />}
        </section>
      </div>
      <div className="space-y-4">
        <section className="card p-4"><h2 className="mb-2 font-semibold">Pre-submission check ({stage === "preauth" ? "pre-auth" : "final claim"})</h2>
          <Loadable loading={chk.loading} error={chk.error}>{(chk.data ?? []).length === 0 ? <Alert kind="success">Nothing missing. Ready to submit.</Alert> :
            <ul className="space-y-1 text-sm">{(chk.data ?? []).map((x, i) => <li key={i} className="flex gap-2"><span className="text-red-600" aria-hidden>✕</span><span>{x.problem}</span></li>)}</ul>}</Loadable></section>
        {canEdit && <ActionPanel c={c} onDone={reload} />}
        <section className="card p-4"><h2 className="mb-2 font-semibold">History</h2>
          <ol className="space-y-2 text-sm">{d.data.ev.map((e) => <li key={e.id} className="border-l-2 border-slate-200 pl-3"><p className="font-medium">{EVENT[e.kind] ?? e.kind}{e.amount_paise ? ` · ${fmtINR(e.amount_paise)}` : ""}{e.tds_paise ? ` (TDS ${fmtINR(e.tds_paise)})` : ""}</p>
            {e.reason && <p className="text-slate-700">{e.reason}</p>}{e.reference && <p className="text-xs text-slate-500">Ref {e.reference}</p>}<p className="text-xs text-slate-500">{fmtDateTime(e.at)}</p></li>)}</ol></section>
      </div>
    </div>
    <p className="mt-4 text-xs text-slate-500">Status updates are manual. Nothing is sent to the payer from here. {c.admissions && <>Admission <Link className="underline" to={`/ipd/${c.admissions.id}`}>{c.admissions.admission_no}</Link>. </>}Policy {c.policy.policy_no}{c.policy.valid_to ? `, valid to ${fmtDate(c.policy.valid_to)}` : ""}.</p>
  </div>; })()}</Loadable>;
}

function Details({ c, canEdit, onSaved }: { c: any; canEdit: boolean; onSaved: () => void }) {
  const [edit, setEdit] = useState(false); const [err, setErr] = useState("");
  const [f, setF] = useState({ diagnosis: c.diagnosis ?? "", icd: c.icd_code ?? "", procedure: c.procedure_name ?? "", estimate: rupees(c.estimate_paise), pkg: c.package_id ?? "" });
  const pk = useLoad(async () => ["pmjay", "state_scheme"].includes(c.payers.kind) ? ((await supabase.from("scheme_packages").select("id, code, name").eq("payer_id", c.payer_id).eq("is_active", true)).data ?? []) as any[] : [], [c.payer_id]);
  async function save() { setErr(""); const est = toPaise(f.estimate); if (!Number.isFinite(est)) return setErr("Check the estimate"); const { error } = await supabase.rpc("update_claim_details", { _claim: c.id, _package: f.pkg || null, _diagnosis: f.diagnosis, _icd: f.icd, _procedure: f.procedure, _estimate: est }); if (error) setErr(friendlyError(error)); else { setEdit(false); onSaved(); } }
  const locked = !["draft", "preauth_rejected", "preauth_query", "preauth_approved", "claim_query"].includes(c.status);
  return <section className="card p-4"><div className="mb-2 flex justify-between"><h2 className="font-semibold">Clinical and coding details</h2>{canEdit && !locked && !edit && <button className="btn-secondary py-1 text-xs" onClick={() => setEdit(true)}>Edit</button>}</div>
    {err && <Alert kind="error">{err}</Alert>}
    {edit ? <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Diagnosis" htmlFor="cd"><input id="cd" className="input" value={f.diagnosis} onChange={(e) => setF({ ...f, diagnosis: e.target.value })} /></Field>
      <Field label="ICD-10" htmlFor="ci"><input id="ci" className="input" value={f.icd} onChange={(e) => setF({ ...f, icd: e.target.value })} /></Field>
      <Field label="Procedure" htmlFor="cp"><input id="cp" className="input" value={f.procedure} onChange={(e) => setF({ ...f, procedure: e.target.value })} /></Field>
      <Field label="Estimate (₹)" htmlFor="ce"><input id="ce" className="input" inputMode="decimal" value={f.estimate} onChange={(e) => setF({ ...f, estimate: e.target.value })} /></Field>
      {(pk.data ?? []).length > 0 && <div className="sm:col-span-2"><Field label="Scheme package" htmlFor="ck"><select id="ck" className="input" value={f.pkg} onChange={(e) => setF({ ...f, pkg: e.target.value })}><option value="">None</option>{(pk.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select></Field></div>}
      <div className="flex gap-2 sm:col-span-2"><button className="btn-primary" onClick={save}>Save</button><button className="btn-secondary" onClick={() => setEdit(false)}>Cancel</button></div></div>
    : <dl className="grid gap-2 text-sm sm:grid-cols-2"><div><dt className="text-slate-500">Diagnosis</dt><dd>{c.diagnosis ?? "—"}</dd></div><div><dt className="text-slate-500">ICD-10</dt><dd>{c.icd_code ?? "—"}</dd></div>
      <div><dt className="text-slate-500">Procedure</dt><dd>{c.procedure_name ?? "—"}</dd></div><div><dt className="text-slate-500">Package</dt><dd>{c.scheme_packages ? `${c.scheme_packages.code} · ${c.scheme_packages.name}` : "—"}</dd></div>
      <div><dt className="text-slate-500">Payer reference</dt><dd>{c.payer_ref ?? "—"}</dd></div></dl>}
  </section>;
}

function DocRow({ doc, canEdit, onSaved }: { doc: any; canEdit: boolean; onSaved: () => void }) {
  const [err, setErr] = useState("");
  async function set(received: boolean, signed: boolean) { setErr(""); const { error } = await supabase.rpc("update_claim_document", { _doc: doc.id, _received: received, _signed: signed, _reference: doc.reference }); if (error) setErr(friendlyError(error)); else onSaved(); }
  return <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
    <span>{doc.name}{!doc.required && <span className="text-xs text-slate-500"> (if applicable)</span>}{err && <span className="ml-2 text-xs text-red-700">{err}</span>}</span>
    <span className="flex items-center gap-3">
      <label className="flex items-center gap-1"><input type="checkbox" disabled={!canEdit} checked={doc.received} onChange={(e) => set(e.target.checked, e.target.checked && doc.signed)} /> Received</label>
      {doc.needs_signature && <label className="flex items-center gap-1"><input type="checkbox" disabled={!canEdit || !doc.received} checked={doc.signed} onChange={(e) => set(doc.received, e.target.checked)} /> Signed</label>}
    </span></li>;
}

function AddDoc({ claim, onSaved }: { claim: string; onSaved: () => void }) {
  const [name, setName] = useState(""); const [stage, setStage] = useState("claim"); const [sig, setSig] = useState(false); const [err, setErr] = useState("");
  async function add() { const { error } = await supabase.rpc("add_claim_document", { _claim: claim, _stage: stage, _name: name, _signature: sig }); if (error) setErr(friendlyError(error)); else { setName(""); onSaved(); } }
  return <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">{err && <Alert kind="error">{err}</Alert>}
    <input className="input w-56" placeholder="Extra document the payer asked for" aria-label="Document name" value={name} onChange={(e) => setName(e.target.value)} />
    <select className="input w-auto" aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value)}><option value="preauth">Pre-auth</option><option value="claim">Final claim</option></select>
    <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={sig} onChange={(e) => setSig(e.target.checked)} /> Needs signature</label>
    <button className="btn-secondary" disabled={!name.trim()} onClick={add}>Add</button></div>;
}

function ActionPanel({ c, onDone }: { c: any; onDone: () => void }) {
  const opts = ACTIONS[c.status] ?? ["note"]; const [kind, setKind] = useState(opts[0]); const [amt, setAmt] = useState(""); const [tds, setTds] = useState(""); const [reason, setReason] = useState(""); const [ref, setRef] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const k = opts.includes(kind) ? kind : opts[0];
  async function go() {
    setErr(""); const amount = NEEDS_AMOUNT.includes(k) ? toPaise(amt) : 0; const t = k === "settlement" && tds ? toPaise(tds) : 0;
    if (!Number.isFinite(amount) || !Number.isFinite(t)) return setErr("Check the amount");
    setBusy(true); const { error } = await supabase.rpc("claim_action", { _claim: c.id, _kind: k, _amount: amount, _tds: t, _reason: reason, _reference: ref }); setBusy(false);
    if (error) setErr(friendlyError(error)); else { setAmt(""); setTds(""); setReason(""); setRef(""); onDone(); }
  }
  const reasonLabel = k === "query_raised" ? "Payer's query" : k === "query_answered" ? "Response sent" : k === "deduction" ? "Payer's reason for deduction" : k === "enhancement_requested" ? "Clinical reason" : k === "note" ? "Note" : "Reason";
  return <section className="card p-4"><h2 className="mb-2 font-semibold">Record an update</h2>{err && <Alert kind="error">{err}</Alert>}
    <div className="space-y-3">
      <Field label="What happened" htmlFor="ak"><select id="ak" className="input" value={k} onChange={(e) => setKind(e.target.value)}>{opts.map((o) => <option key={o} value={o}>{EVENT[o]}</option>)}</select></Field>
      {NEEDS_AMOUNT.includes(k) && <Field label={k === "claim_submitted" ? "Amount claimed (₹)" : "Amount (₹)"} htmlFor="aa"><input id="aa" className="input" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></Field>}
      {k === "settlement" && <Field label="TDS deducted by payer (₹, part of the amount above)" htmlFor="at"><input id="at" className="input" inputMode="decimal" value={tds} onChange={(e) => setTds(e.target.value)} /></Field>}
      {NEEDS_REASON.includes(k) && <Field label={reasonLabel} htmlFor="ar"><textarea id="ar" className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
      {["preauth_submitted", "preauth_approved", "settlement", "claim_submitted"].includes(k) && <Field label={k === "settlement" ? "UTR / cheque number" : "Payer reference"} htmlFor="af"><input id="af" className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>}
      {k === "rejected" && <p className="text-xs text-slate-600">The unpaid balance will be recorded as a deduction with this reason, so every rupee stays accounted for.</p>}
      <button className="btn-primary w-full" disabled={busy} onClick={go}>Save update</button></div></section>;
}
