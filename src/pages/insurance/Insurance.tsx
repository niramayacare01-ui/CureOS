import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDate, fmtDay, fmtINR, friendlyError, toPaise } from "../../lib/format";
import { Alert, Badge, Field, Loadable, Modal, PageHeader, StatusBadge, Tabs } from "../../components/ui";
import PatientPicker, { type PatientLite } from "../../components/PatientPicker";

export const PAYER_KINDS: Record<string, string> = { insurer: "Insurer", tpa: "TPA", pmjay: "PM-JAY", state_scheme: "State scheme", corporate: "Corporate" };
export const CLAIM_STATUS: Record<string, string> = {
  draft: "Draft", preauth_submitted: "Pre-auth sent", preauth_query: "Pre-auth query", preauth_approved: "Pre-auth approved", preauth_rejected: "Pre-auth rejected",
  claim_submitted: "Claim sent", claim_query: "Claim query", partly_settled: "Partly settled", settled: "Settled", rejected: "Rejected", closed: "Closed",
};
export function ClaimStatus({ s }: { s: string }) {
  const k = s.includes("query") ? "amber" : s.includes("rejected") || s === "rejected" ? "red" : ["settled", "preauth_approved"].includes(s) ? "green" : s === "closed" ? "slate" : "blue";
  return <Badge kind={k as any}>{CLAIM_STATUS[s] ?? s}</Badge>;
}

export default function Insurance() {
  const a = useAuth(); const [tab, setTab] = useState("claims"); const [add, setAdd] = useState(false); const nav = useNavigate();
  return <div>
    <PageHeader title="Insurance desk" subtitle={a.currentBranch?.name} actions={a.can("insurance", "create") && <button className="btn-primary" onClick={() => setAdd(true)}>New claim</button>} />
    <Tabs value={tab} onChange={setTab} tabs={[{ key: "claims", label: "Claims" }, { key: "ageing", label: "Ageing & reconciliation" }, { key: "policies", label: "Patient policies" }, { key: "payers", label: "Payers & packages" }]} />
    {tab === "claims" && <Claims />}{tab === "ageing" && <Ageing />}{tab === "policies" && <Policies />}{tab === "payers" && <Payers />}
    {add && <NewClaim onClose={() => setAdd(false)} onDone={(id) => nav(`/insurance/${id}`)} />}
  </div>;
}

function Claims() {
  const a = useAuth(); const [filter, setFilter] = useState("open");
  const d = useLoad(async () => {
    let q = supabase.from("claims").select("id, claim_no, status, estimate_paise, approved_paise, claimed_paise, settled_paise, deducted_paise, created_at, patients(full_name, uhid), payers(name, kind), admissions(admission_no)").eq("branch_id", a.branchId!).order("created_at", { ascending: false }).limit(200);
    if (filter === "open") q = q.not("status", "in", "(settled,rejected,closed)");
    if (filter === "query") q = q.in("status", ["preauth_query", "claim_query"]);
    const r = await q; if (r.error) throw r.error; return r.data as any[];
  }, [a.branchId, filter]);
  return <div>
    <div className="mb-3 flex gap-2">{[["open", "Open"], ["query", "Queries pending"], ["all", "All"]].map(([k, l]) => <button key={k} className={filter === k ? "btn-primary py-1" : "btn-secondary py-1"} onClick={() => setFilter(k)}>{l}</button>)}</div>
    <Loadable loading={d.loading} error={d.error} onRetry={d.reload} empty={(d.data ?? []).length === 0} emptyTitle="No claims here">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Claim</th><th>Patient</th><th>Payer</th><th>Status</th><th className="text-right">Approved</th><th className="text-right">Claimed</th><th className="text-right">Outstanding</th><th>Opened</th></tr></thead>
        <tbody>{(d.data ?? []).map((c) => <tr key={c.id}><td><Link className="text-blue-700 underline" to={`/insurance/${c.id}`}>{c.claim_no}</Link>{c.admissions && <p className="text-xs text-slate-500">{c.admissions.admission_no}</p>}</td>
          <td>{c.patients.full_name}<p className="text-xs text-slate-500">{c.patients.uhid}</p></td><td>{c.payers.name}<p className="text-xs text-slate-500">{PAYER_KINDS[c.payers.kind]}</p></td>
          <td><ClaimStatus s={c.status} /></td><td className="text-right">{fmtINR(c.approved_paise)}</td><td className="text-right">{c.claimed_paise ? fmtINR(c.claimed_paise) : "—"}</td>
          <td className="text-right">{c.claimed_paise ? fmtINR(c.claimed_paise - c.settled_paise - c.deducted_paise) : "—"}</td><td>{fmtDate(c.created_at)}</td></tr>)}</tbody></table></div>
    </Loadable></div>;
}

function Ageing() {
  const a = useAuth();
  const d = useLoad(async () => { const r = await supabase.from("claim_balances").select("*").eq("branch_id", a.branchId!).order("age_days", { ascending: false, nullsFirst: false }); if (r.error) throw r.error; return r.data as any[]; }, [a.branchId]);
  const rows = (d.data ?? []).filter((c) => c.claimed_paise > 0);
  const sum = (k: string) => rows.reduce((s, c) => s + Number(c[k] ?? 0), 0);
  const buckets = ["0-30", "31-60", "61-90", "90+"];
  return <Loadable loading={d.loading} error={d.error} onRetry={d.reload} empty={rows.length === 0} emptyTitle="No final claims submitted yet">
    <div className="mb-4 grid gap-3 sm:grid-cols-4">{buckets.map((b) => { const r = rows.filter((c) => c.age_bucket === b); return <div key={b} className="card p-4"><p className="text-xs uppercase text-slate-500">{b} days</p><p className="text-xl font-semibold">{fmtINR(r.reduce((s, c) => s + c.outstanding_paise, 0))}</p><p className="text-xs text-slate-500">{r.length} claim{r.length === 1 ? "" : "s"}</p></div>; })}</div>
    <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Claim</th><th>Status</th><th className="text-right">Claimed</th><th className="text-right">Settled</th><th className="text-right">Deducted</th><th className="text-right">Outstanding</th><th>Age</th></tr></thead>
      <tbody>{rows.map((c) => <tr key={c.id}><td><Link className="text-blue-700 underline" to={`/insurance/${c.id}`}>{c.claim_no}</Link></td><td><ClaimStatus s={c.status} /></td><td className="text-right">{fmtINR(c.claimed_paise)}</td><td className="text-right">{fmtINR(c.settled_paise)}</td><td className="text-right">{fmtINR(c.deducted_paise)}</td><td className="text-right font-medium">{fmtINR(c.outstanding_paise)}</td><td>{c.age_days != null ? `${c.age_days} days` : "—"}</td></tr>)}
        <tr className="font-semibold"><td colSpan={2}>Total</td><td className="text-right">{fmtINR(sum("claimed_paise"))}</td><td className="text-right">{fmtINR(sum("settled_paise"))}</td><td className="text-right">{fmtINR(sum("deducted_paise"))}</td><td className="text-right">{fmtINR(sum("outstanding_paise"))}</td><td /></tr></tbody></table>
      <p className="p-3 text-xs text-slate-500">Every claimed rupee is settled, deducted with a recorded reason, or outstanding: claimed = settled + deducted + outstanding. Age counts from the day the final claim was sent.</p></div>
  </Loadable>;
}

function Policies() {
  const a = useAuth(); const [pt, setPt] = useState<PatientLite | null>(null); const [add, setAdd] = useState(false); const [elig, setElig] = useState<any>(null);
  const d = useLoad(async () => pt ? ((await supabase.from("patient_policies").select("*, payer:payer_id(name, kind), tpa:tpa_id(name)").eq("patient_id", pt.id).order("created_at", { ascending: false })).data ?? []) as any[] : [], [pt?.id, add, elig]);
  return <div className="space-y-3">
    {pt ? <div className="flex items-center gap-3"><p className="text-sm"><b>{pt.full_name}</b> · {pt.uhid}</p><button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setPt(null)}>Change</button>{a.can("insurance", "create") && <button className="btn-secondary py-1" onClick={() => setAdd(true)}>Add policy</button>}</div> : <PatientPicker onSelect={setPt} />}
    {pt && <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No policies on file for this patient">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Payer</th><th>Policy / member</th><th>Valid</th><th>Sum insured</th><th>Eligibility</th><th /></tr></thead>
        <tbody>{(d.data ?? []).map((p) => <tr key={p.id}><td>{p.payer.name}{p.tpa && <p className="text-xs text-slate-500">via {p.tpa.name}</p>}</td><td>{p.policy_no}{p.member_id && <p className="text-xs text-slate-500">Member {p.member_id}</p>}</td>
          <td>{fmtDay(p.valid_from)} – {fmtDay(p.valid_to)}</td><td>{p.sum_insured_paise != null ? fmtINR(p.sum_insured_paise) : "—"}</td>
          <td><StatusBadge s={p.eligibility === "eligible" ? "approved" : p.eligibility === "not_eligible" ? "rejected" : "pending"} />{p.eligibility_note && <p className="text-xs text-slate-500">{p.eligibility_note} · {fmtDate(p.eligibility_checked_at)}</p>}</td>
          <td>{a.can("insurance", "edit") && <button className="btn-secondary py-1 text-xs" onClick={() => setElig(p)}>Record eligibility</button>}</td></tr>)}</tbody></table></div></Loadable>}
    {add && pt && <AddPolicy patient={pt} onClose={() => setAdd(false)} />}
    {elig && <Eligibility policy={elig} onClose={() => setElig(null)} />}
  </div>;
}

function AddPolicy({ patient, onClose }: { patient: PatientLite; onClose: () => void }) {
  const a = useAuth(); const [err, setErr] = useState("");
  const [f, setF] = useState({ payer: "", tpa: "", policy: "", member: "", holder: "", relation: "self", from: "", to: "", sum: "" });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const payers = useLoad(async () => ((await supabase.from("payers").select("id, name, kind").eq("org_id", a.orgId!).eq("is_active", true).order("name")).data ?? []) as any[], [a.orgId]);
  async function save() {
    setErr("");
    const sum = f.sum ? toPaise(f.sum) : null; if (f.sum && !Number.isFinite(sum)) return setErr("Check the sum insured");
    if (f.from && f.to && f.to < f.from) return setErr("Valid-to is before valid-from");
    const { error } = await supabase.from("patient_policies").insert({ org_id: a.orgId, patient_id: patient.id, payer_id: f.payer, tpa_id: f.tpa || null, policy_no: f.policy.trim(), member_id: f.member.trim() || null, holder_name: f.holder.trim() || null, relation: f.relation, valid_from: f.from || null, valid_to: f.to || null, sum_insured_paise: sum });
    if (error) setErr(friendlyError(error)); else onClose();
  }
  const list = payers.data ?? [];
  return <Modal title={`Add policy · ${patient.full_name}`} onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Payer / scheme" htmlFor="py"><select id="py" className="input" value={f.payer} onChange={set("payer")}><option value="">Choose…</option>{list.filter((p) => p.kind !== "tpa").map((p) => <option key={p.id} value={p.id}>{p.name} ({PAYER_KINDS[p.kind]})</option>)}</select></Field>
      <Field label="TPA (if any)" htmlFor="tp"><select id="tp" className="input" value={f.tpa} onChange={set("tpa")}><option value="">None</option>{list.filter((p) => p.kind === "tpa").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      <Field label="Policy / card number" htmlFor="pn"><input id="pn" className="input" value={f.policy} onChange={set("policy")} /></Field>
      <Field label="Member ID" htmlFor="mi"><input id="mi" className="input" value={f.member} onChange={set("member")} /></Field>
      <Field label="Policy holder" htmlFor="ph"><input id="ph" className="input" value={f.holder} onChange={set("holder")} /></Field>
      <Field label="Relation to holder" htmlFor="rl"><select id="rl" className="input" value={f.relation} onChange={set("relation")}>{["self", "spouse", "child", "parent", "other"].map((r) => <option key={r}>{r}</option>)}</select></Field>
      <Field label="Valid from" htmlFor="vf"><input id="vf" type="date" className="input" value={f.from} onChange={set("from")} /></Field>
      <Field label="Valid to" htmlFor="vt"><input id="vt" type="date" className="input" value={f.to} onChange={set("to")} /></Field>
      <Field label="Sum insured (₹)" htmlFor="si"><input id="si" inputMode="decimal" className="input" value={f.sum} onChange={set("sum")} /></Field></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.payer || !f.policy.trim()} onClick={save}>Save policy</button></div></Modal>;
}

function Eligibility({ policy, onClose }: { policy: any; onClose: () => void }) {
  const [r, setR] = useState("eligible"); const [note, setNote] = useState(""); const [err, setErr] = useState("");
  async function save() { const { error } = await supabase.rpc("record_eligibility", { _policy: policy.id, _result: r, _note: note }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title="Record eligibility check" onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <p className="mb-3 text-sm text-slate-600">Status updates are manual: check on the payer's portal or by phone, then record the result here.</p>
    <div className="space-y-3"><Field label="Result" htmlFor="er"><select id="er" className="input" value={r} onChange={(e) => setR(e.target.value)}><option value="eligible">Eligible</option><option value="not_eligible">Not eligible</option></select></Field>
      <Field label="How it was checked" htmlFor="en"><input id="en" className="input" placeholder="e.g. TPA portal, ref 12345" value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!note.trim()} onClick={save}>Save</button></div></Modal>;
}

function Payers() {
  const a = useAuth(); const [p, setP] = useState({ name: "", kind: "insurer", code: "" }); const [k, setK] = useState({ payer: "", code: "", name: "", rate: "" }); const [err, setErr] = useState(""); const [n, setN] = useState(0);
  const d = useLoad(async () => { const [py, pk] = await Promise.all([supabase.from("payers").select("*").eq("org_id", a.orgId!).order("name"), supabase.from("scheme_packages").select("*, payers(name)").eq("org_id", a.orgId!).order("code")]); return { payers: (py.data ?? []) as any[], pkgs: (pk.data ?? []) as any[] }; }, [a.orgId, n]);
  const canEdit = a.can("insurance", "edit");
  async function addPayer() { setErr(""); const { error } = await supabase.from("payers").insert({ org_id: a.orgId, name: p.name.trim(), kind: p.kind, code: p.code.trim() || null }); if (error) setErr(friendlyError(error)); else { setP({ name: "", kind: "insurer", code: "" }); setN(n + 1); } }
  async function addPkg() { setErr(""); const rate = toPaise(k.rate); if (!Number.isFinite(rate)) return setErr("Check the package rate"); const { error } = await supabase.from("scheme_packages").insert({ org_id: a.orgId, payer_id: k.payer, code: k.code.trim().toUpperCase(), name: k.name.trim(), rate_paise: rate }); if (error) setErr(friendlyError(error)); else { setK({ ...k, code: "", name: "", rate: "" }); setN(n + 1); } }
  async function toggle(t: string, row: any) { const { error } = await supabase.from(t).update({ is_active: !row.is_active }).eq("id", row.id); if (error) setErr(friendlyError(error)); else setN(n + 1); }
  const schemes = (d.data?.payers ?? []).filter((x) => ["pmjay", "state_scheme"].includes(x.kind));
  return <Loadable loading={d.loading} error={d.error}>{err && <Alert kind="error">{err}</Alert>}
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="card p-4"><h2 className="mb-2 font-semibold">Payers</h2>
        <table className="table"><tbody>{(d.data?.payers ?? []).map((x) => <tr key={x.id} className={x.is_active ? "" : "opacity-50"}><td>{x.name}</td><td>{PAYER_KINDS[x.kind]}</td><td>{x.code}</td><td>{canEdit && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => toggle("payers", x)}>{x.is_active ? "Deactivate" : "Restore"}</button>}</td></tr>)}</tbody></table>
        {canEdit && <div className="mt-3 flex flex-wrap items-end gap-2"><input className="input w-48" placeholder="Name" aria-label="Payer name" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /><select className="input w-36" aria-label="Kind" value={p.kind} onChange={(e) => setP({ ...p, kind: e.target.value })}>{Object.entries(PAYER_KINDS).map(([k2, l]) => <option key={k2} value={k2}>{l}</option>)}</select><input className="input w-24" placeholder="Code" aria-label="Code" value={p.code} onChange={(e) => setP({ ...p, code: e.target.value })} /><button className="btn-primary" disabled={!p.name.trim()} onClick={addPayer}>Add</button></div>}</section>
      <section className="card p-4"><h2 className="mb-1 font-semibold">PM-JAY and state scheme packages</h2><p className="mb-2 text-xs text-slate-500">Enter package codes and rates exactly as published by the scheme. Demo codes are examples only.</p>
        <table className="table"><tbody>{(d.data?.pkgs ?? []).map((x) => <tr key={x.id} className={x.is_active ? "" : "opacity-50"}><td className="font-mono text-xs">{x.code}</td><td>{x.name}<p className="text-xs text-slate-500">{x.payers.name}</p></td><td className="text-right">{fmtINR(x.rate_paise)}</td><td>{canEdit && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => toggle("scheme_packages", x)}>{x.is_active ? "Deactivate" : "Restore"}</button>}</td></tr>)}</tbody></table>
        {canEdit && <div className="mt-3 grid gap-2 sm:grid-cols-2"><select className="input" aria-label="Scheme" value={k.payer} onChange={(e) => setK({ ...k, payer: e.target.value })}><option value="">Scheme…</option>{schemes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><input className="input" placeholder="Package code" aria-label="Package code" value={k.code} onChange={(e) => setK({ ...k, code: e.target.value })} /><input className="input" placeholder="Package name" aria-label="Package name" value={k.name} onChange={(e) => setK({ ...k, name: e.target.value })} /><input className="input" placeholder="Rate (₹)" aria-label="Rate" inputMode="decimal" value={k.rate} onChange={(e) => setK({ ...k, rate: e.target.value })} /><button className="btn-primary sm:col-span-2" disabled={!k.payer || !k.code.trim() || !k.name.trim() || !k.rate} onClick={addPkg}>Add package</button></div>}</section>
    </div></Loadable>;
}

function NewClaim({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const a = useAuth(); const [pt, setPt] = useState<PatientLite | null>(null); const [err, setErr] = useState("");
  const [f, setF] = useState({ policy: "", adm: "", pkg: "", diagnosis: "", icd: "", procedure: "", estimate: "" });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const l = useLoad(async () => {
    if (!pt) return { pols: [], adms: [], pkgs: [] } as any;
    const [p, ad] = await Promise.all([supabase.from("patient_policies").select("id, policy_no, payer_id, eligibility, payers:payer_id(name, kind)").eq("patient_id", pt.id).eq("is_active", true),
      supabase.from("admissions").select("id, admission_no, status, reason").eq("patient_id", pt.id).eq("branch_id", a.branchId!).neq("status", "cancelled").order("admitted_at", { ascending: false }).limit(5)]);
    return { pols: p.data ?? [], adms: ad.data ?? [] } as any;
  }, [pt?.id]);
  const pol = (l.data?.pols ?? []).find((p: any) => p.id === f.policy);
  const pk = useLoad(async () => pol ? ((await supabase.from("scheme_packages").select("id, code, name, rate_paise").eq("payer_id", pol.payer_id).eq("is_active", true).order("code")).data ?? []) as any[] : [], [pol?.payer_id]);
  async function save() {
    setErr(""); const est = f.estimate ? toPaise(f.estimate) : 0; if (!Number.isFinite(est)) return setErr("Check the estimate");
    const { data, error } = await supabase.rpc("create_claim", { _branch: a.branchId, _policy: f.policy, _adm: f.adm || null, _visit: null, _package: f.pkg || null, _diagnosis: f.diagnosis, _icd: f.icd.toUpperCase(), _procedure: f.procedure, _estimate: est });
    if (error) setErr(friendlyError(error)); else onDone(data as string);
  }
  return <Modal title="New claim" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    {pt ? <p className="mb-2 text-sm">{pt.full_name} · {pt.uhid} <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setPt(null)}>Change</button></p> : <PatientPicker onSelect={setPt} autoFocus />}
    {pt && (l.data?.pols ?? []).length === 0 && !l.loading && <Alert kind="warn">No policy on file. Add one under Patient policies first.</Alert>}
    {pt && <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <Field label="Policy" htmlFor="po"><select id="po" className="input" value={f.policy} onChange={set("policy")}><option value="">Choose…</option>{(l.data?.pols ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.payers.name} · {p.policy_no}{p.eligibility !== "eligible" ? " (eligibility not confirmed)" : ""}</option>)}</select></Field>
      <Field label="Admission" htmlFor="ad"><select id="ad" className="input" value={f.adm} onChange={set("adm")}><option value="">None (day care / OPD)</option>{(l.data?.adms ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.admission_no} · {x.reason}</option>)}</select></Field>
      {pol && ["pmjay", "state_scheme"].includes(pol.payers.kind) && <div className="sm:col-span-2"><Field label="Scheme package" htmlFor="pk"><select id="pk" className="input" value={f.pkg} onChange={(e) => { const x = (pk.data ?? []).find((y) => y.id === e.target.value); setF({ ...f, pkg: e.target.value, estimate: x ? String(x.rate_paise / 100) : f.estimate }); }}><option value="">Choose…</option>{(pk.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name} · {fmtINR(x.rate_paise)}</option>)}</select></Field></div>}
      <Field label="Diagnosis" htmlFor="dg"><input id="dg" className="input" value={f.diagnosis} onChange={set("diagnosis")} /></Field>
      <Field label="ICD-10 code" htmlFor="ic"><input id="ic" className="input" value={f.icd} onChange={set("icd")} /></Field>
      <Field label="Planned procedure" htmlFor="pp"><input id="pp" className="input" value={f.procedure} onChange={set("procedure")} /></Field>
      <Field label="Estimated cost (₹)" htmlFor="es"><input id="es" inputMode="decimal" className="input" value={f.estimate} onChange={set("estimate")} /></Field></div>}
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!pt || !f.policy} onClick={save}>Open claim</button></div></Modal>;
}
