import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import JsBarcode from "jsbarcode";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useInterval, useLoad, must } from "../../lib/hooks";
import { addDays, ageOf, fmtDateTime, friendlyError, todayIST } from "../../lib/format";
import { Alert, Badge, Loadable, Modal, PageHeader, StatusBadge, Tabs } from "../../components/ui";

export default function Lab() {
  const a = useAuth();
  const [tab, setTab] = useState("work");
  const crit = useLoad(async () => (await supabase.from("lab_critical_alerts").select("id", { count: "exact", head: true }).eq("branch_id", a.branchId!).is("acknowledged_at", null)).count ?? 0, [a.branchId]);
  useInterval(() => crit.reload(), 30_000);
  return (
    <div>
      <PageHeader title="Laboratory" subtitle={a.currentBranch?.name} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: "work", label: "Worklist" }, { key: "critical", label: `Critical alerts${crit.data ? ` (${crit.data})` : ""}` }, { key: "tat", label: "Turnaround" }]} />
      {tab === "work" && <Worklist />}{tab === "critical" && <Critical onChange={crit.reload} />}{tab === "tat" && <Tat />}
    </div>
  );
}

const STAGES = [["ordered", "To collect"], ["collected", "To receive"], ["received", "To enter"], ["resulted", "To verify / sign"], ["signed", "Signed"], ["rejected", "Rejected"]] as const;

function Worklist() {
  const a = useAuth();
  const [stage, setStage] = useState("ordered"); const [from, setFrom] = useState(addDays(todayIST(), -2)); const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null); const [label, setLabel] = useState<any>(null); const [entry, setEntry] = useState<any>(null);
  const l = useLoad(async () => {
    let qy = supabase.from("lab_requests").select("id, status, priority, sample_no, ordered_at, collected_at, received_at, signed_at, rejection_reason, recollect_of, test_id, patient_id, lab_tests(name, sample_type, container, tat_minutes), patients(uhid, full_name, sex, dob), lab_results(id, status, version, has_critical)")
      .eq("branch_id", a.branchId!).gte("ordered_at", from + "T00:00:00+05:30");
    qy = stage === "resulted" ? qy.in("status", ["resulted", "verified"]) : qy.eq("status", stage);
    const r = await qy.order("priority", { ascending: false }).order("ordered_at").limit(200);
    if (r.error) throw r.error; return r.data as any[];
  }, [a.branchId, stage, from]);
  useInterval(() => l.reload(), 20_000);
  const rows = (l.data ?? []).filter((r) => !q || `${r.patients?.full_name} ${r.patients?.uhid} ${r.sample_no ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  async function step(r: any, s: string) {
    setMsg(null); let reason: string | null = null;
    if (s === "reject") { reason = window.prompt("Why is the sample rejected? (e.g. haemolysed, clotted, insufficient)"); if (!reason) return; }
    const { data, error } = await supabase.rpc("lab_step", { _req: r.id, _step: s, _reason: reason });
    if (error) return setMsg({ k: "error", t: friendlyError(error) });
    if (s === "collect") { setLabel({ ...r, sample_no: data }); setMsg({ k: "success", t: `Collected. Sample ${data}.` }); }
    else setMsg({ k: "success", t: s === "reject" ? "Rejected. A recollection request was created." : "Sample received in lab." });
    l.reload();
  }
  const late = (r: any) => !r.signed_at && (Date.now() - new Date(r.ordered_at).getTime()) / 60000 > (r.lab_tests?.tat_minutes ?? 240);
  return (
    <div className="card">
      <div className="flex flex-wrap gap-2 border-b border-slate-200 p-4">
        {STAGES.map(([k, lab]) => <button key={k} onClick={() => setStage(k)} className={`rounded-full px-3 py-1 text-sm ${stage === k ? "bg-brand-700 text-white" : "bg-slate-100 text-slate-700"}`}>{lab}</button>)}
        <input type="date" className="input ml-auto w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Ordered from" />
        <input className="input max-w-xs" placeholder="Patient, UHID or sample no." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
      </div>
      {msg && <div className="p-4"><Alert kind={msg.k}>{msg.t}</Alert></div>}
      <Loadable loading={l.loading && !l.data} error={l.error} onRetry={l.reload} empty={rows.length === 0} emptyTitle="Nothing in this list">
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50"><tr><th className="th">Test</th><th className="th">Patient</th><th className="th">Sample</th><th className="th">Ordered</th><th className="th">Status</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100">{rows.map((r) => { const cur = (r.lab_results as any[]).filter((x) => x.status !== "superseded").sort((x, y) => y.version - x.version)[0]; return (
            <tr key={r.id}><td className="td"><p className="font-medium">{r.lab_tests?.name}</p><p className="text-xs text-slate-500">{r.lab_tests?.sample_type}{r.lab_tests?.container ? ` · ${r.lab_tests.container}` : ""}</p>{r.priority !== "routine" && <Badge kind="red">{r.priority}</Badge>}{r.recollect_of && <Badge kind="amber">recollection</Badge>}</td>
              <td className="td">{r.patients?.full_name}<p className="text-xs text-slate-500">{r.patients?.uhid} · {r.patients?.sex?.[0]?.toUpperCase()}/{ageOf(r.patients?.dob)}</p></td>
              <td className="td font-mono text-xs">{r.sample_no ?? "—"}</td><td className="td">{fmtDateTime(r.ordered_at)} {late(r) && <Badge kind="red">TAT breached</Badge>}</td>
              <td className="td"><StatusBadge s={r.status} />{cur?.has_critical && <Badge kind="red">critical</Badge>}{r.rejection_reason && <p className="text-xs text-slate-500">{r.rejection_reason}</p>}</td>
              <td className="td whitespace-nowrap text-right">
                {r.status === "ordered" && a.can("lab", "create") && <button className="btn-primary px-2 py-1 text-xs" onClick={() => step(r, "collect")}>Collect</button>}
                {r.sample_no && r.status !== "ordered" && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setLabel(r)}>Label</button>}
                {r.status === "collected" && a.can("lab", "edit") && <button className="btn-primary px-2 py-1 text-xs" onClick={() => step(r, "receive")}>Receive</button>}
                {["collected", "received"].includes(r.status) && a.can("lab", "edit") && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => step(r, "reject")}>Reject</button>}
                {["received", "resulted", "verified", "signed"].includes(r.status) && <button className="btn-secondary px-2 py-1 text-xs" onClick={() => setEntry(r)}>{r.status === "signed" ? "View / amend" : "Results"}</button>}
                {r.status === "signed" && <Link className="btn-ghost px-2 py-1 text-xs" to={`/lab/report/${r.id}`}>Report</Link>}
              </td></tr>); })}</tbody></table></div>
      </Loadable>
      {label && <LabelModal r={label} onClose={() => setLabel(null)} />}
      {entry && <ResultModal req={entry} onClose={() => { setEntry(null); l.reload(); }} />}
    </div>
  );
}

function LabelModal({ r, onClose }: { r: any; onClose: () => void }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => { if (ref.current && r.sample_no) JsBarcode(ref.current, r.sample_no, { height: 40, fontSize: 12, margin: 0, width: 1.4 }); }, [r.sample_no]);
  return (
    <Modal title="Sample label" onClose={onClose}>
      <div className="print-area mx-auto w-[50mm] border border-dashed border-slate-300 p-2 text-[10px] leading-tight">
        <p className="font-semibold">{r.patients?.full_name}</p><p>{r.patients?.uhid} · {r.patients?.sex?.[0]?.toUpperCase()}/{ageOf(r.patients?.dob)}</p><p>{r.lab_tests?.name}</p>
        <svg ref={ref} className="mt-1 w-full" role="img" aria-label={`Barcode ${r.sample_no}`} />
      </div>
      <button className="btn-primary mt-4 w-full no-print" onClick={() => window.print()}>Print label</button>
    </Modal>
  );
}

function ResultModal({ req, onClose }: { req: any; onClose: () => void }) {
  const a = useAuth();
  const d = useLoad(async () => {
    const [p, res] = await Promise.all([
      supabase.from("lab_parameters").select("id, name, unit, kind, sort").eq("test_id", req.test_id).eq("is_active", true).order("sort"),
      supabase.from("lab_results").select("*").eq("request_id", req.id).order("version", { ascending: false }),
    ]);
    if (p.error) throw p.error; return { params: p.data as any[], results: (res.data ?? []) as any[] };
  }, [req.id]);
  const [vals, setVals] = useState<Record<string, string>>({}); const [preview, setPreview] = useState<any[] | null>(null); const [err, setErr] = useState(""); const [info, setInfo] = useState(""); const [reason, setReason] = useState(""); const [amending, setAmending] = useState(false);
  const cur = d.data?.results.find((r) => r.status === "draft" || r.status === "verified");
  const signed = d.data?.results.find((r) => r.status === "signed");
  const editable = !!d.data && (cur?.status === "draft" || (!cur && !signed) || amending);
  useEffect(() => { const src = cur ?? signed; if (src) setVals(Object.fromEntries((src.vals as any[]).map((v) => [v.parameter_id, v.value ?? ""]))); }, [cur?.id, signed?.id]); // eslint-disable-line
  const payload = () => (d.data?.params ?? []).map((p) => ({ parameter_id: p.id, value: vals[p.id] ?? "" }));
  useEffect(() => { if (!editable) return; const t = setTimeout(async () => { const { data, error } = await supabase.rpc("lab_evaluate", { _req: req.id, _vals: payload() }); if (error) setErr(friendlyError(error)); else { setErr(""); setPreview(data as any[]); } }, 300); return () => clearTimeout(t); }, [vals, editable]); // eslint-disable-line
  async function act(p: PromiseLike<{ error: any }>, ok: string) { setErr(""); setInfo(""); const { error } = await p; if (error) setErr(friendlyError(error)); else { setInfo(ok); setAmending(false); d.reload(); } }
  const shown = editable ? preview : (cur ?? signed)?.vals;
  const flagCls = (f?: string) => (f === "LL" || f === "HH" ? "bg-red-600 text-white" : f === "L" || f === "H" ? "text-red-700 font-semibold" : "");
  return (
    <Modal wide title={`${req.lab_tests?.name} · ${req.patients?.full_name}`} onClose={onClose}>
      <Loadable loading={d.loading} error={d.error}>
        <p className="mb-2 text-xs text-slate-500">Sample {req.sample_no} · {cur ? `version ${cur.version} ${cur.status}` : signed ? `signed v${signed.version} ${fmtDateTime(signed.signed_at)}` : "new"}</p>
        <table className="w-full text-sm"><thead><tr className="text-left text-xs uppercase text-slate-500"><th>Parameter</th><th>Result</th><th>Unit</th><th>Range</th><th>Flag</th><th>Prev / Δ</th></tr></thead>
          <tbody>{(d.data?.params ?? []).map((p) => { const ev = (shown as any[] | null)?.find((x) => x.parameter_id === p.id); return (
            <tr key={p.id} className="border-t border-slate-100"><td className="py-1">{p.name}</td>
              <td>{editable ? <input className="input w-28 py-0.5" inputMode={p.kind === "numeric" ? "decimal" : "text"} value={vals[p.id] ?? ""} onChange={(e) => setVals({ ...vals, [p.id]: e.target.value })} aria-label={p.name} /> : <span className={`rounded px-1 ${flagCls(ev?.flag)}`}>{ev?.value}</span>}</td>
              <td className="text-xs">{p.unit}</td><td className="text-xs">{ev?.low ?? ""}{ev?.low != null || ev?.high != null ? "–" : ""}{ev?.high ?? ""}</td>
              <td><span className={`rounded px-1 text-xs ${flagCls(ev?.flag)}`}>{ev?.flag && ev.flag !== "N" ? ev.flag : ""}</span></td>
              <td className="text-xs">{ev?.prev != null ? `${ev.prev} (${ev.delta > 0 ? "+" : ""}${ev.delta}%)` : ""}{ev?.delta_flag && <Badge kind="amber">delta</Badge>}</td></tr>); })}</tbody></table>
        {(shown as any[] | null)?.some((x) => x.flag === "LL" || x.flag === "HH") && <div className="mt-2"><Alert kind="error">Critical value. When verified, the ordering team gets an alert that escalates every 15 minutes until acknowledged.</Alert></div>}
        <p className="mt-2 text-xs text-slate-500">Reference ranges come from your lab masters. The demo ranges are illustrative only and must be validated by your pathologist.</p>
        {amending && <div className="mt-2"><label className="label" htmlFor="am-r">Reason for amending the signed report</label><input id="am-r" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
        {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}{info && <div className="mt-2"><Alert kind="success">{info}</Alert></div>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {editable && !amending && a.can("lab", "edit") && <button className="btn-secondary" onClick={() => act(supabase.rpc("lab_save_result", { _req: req.id, _vals: payload() }), "Saved as draft.")}>Save draft</button>}
          {amending && <button className="btn-primary" onClick={() => act(supabase.rpc("lab_amend", { _req: req.id, _vals: payload(), _reason: reason }), "Amendment saved as a new version. Verify and sign it to release.")}>Save amendment</button>}
          {cur?.status === "draft" && a.can("lab", "edit") && <button className="btn-primary" onClick={async () => { const s = await supabase.rpc("lab_save_result", { _req: req.id, _vals: payload() }); if (s.error) return setErr(friendlyError(s.error)); act(supabase.rpc("lab_verify", { _result: cur.id }), "Verified by technician. Waiting for pathologist sign-off."); }}>Verify</button>}
          {cur?.status === "verified" && a.can("lab", "approve") && <button className="btn-primary" onClick={() => act(supabase.rpc("lab_sign", { _result: cur.id }), "Signed. The report is released to the doctor.")}>Sign & release</button>}
          {cur?.status === "verified" && !a.can("lab", "approve") && <p className="text-sm text-slate-500">Waiting for pathologist sign-off.</p>}
          {!cur && signed && !amending && a.can("lab", "approve") && <button className="btn-secondary" onClick={() => setAmending(true)}>Amend report</button>}
        </div>
      </Loadable>
    </Modal>
  );
}

function Critical({ onChange }: { onChange: () => void }) {
  const a = useAuth();
  const [all, setAll] = useState(false);
  const l = useLoad(async () => { let q = supabase.from("lab_critical_alerts").select("*, patients(id, uhid, full_name), lab_requests(visit_id, lab_tests(name))").eq("branch_id", a.branchId!); if (!all) q = q.is("acknowledged_at", null); return must(await q.order("raised_at", { ascending: false }).limit(100)); }, [a.branchId, all]);
  useInterval(() => l.reload(), 30_000);
  const [err, setErr] = useState("");
  async function ack(x: any) { const note = window.prompt("What was done? (e.g. informed Dr. X, repeat ordered)"); if (!note) return; const { error } = await supabase.rpc("ack_critical", { _alert: x.id, _note: note }); if (error) setErr(friendlyError(error)); else { l.reload(); onChange(); } }
  return (
    <div className="card">
      <div className="flex items-center justify-between border-b border-slate-200 p-4"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show acknowledged</label><span className="text-xs text-slate-500">Unacknowledged alerts escalate every 15 minutes (level 1 → 3).</span></div>
      {err && <div className="p-4"><Alert kind="error">{err}</Alert></div>}
      <Loadable loading={l.loading} error={l.error} empty={(l.data as any[])?.length === 0} emptyTitle="No critical alerts">
        <ul className="divide-y divide-slate-100">{(l.data as any[] ?? []).map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
            <span><Badge kind="red">{x.flag}</Badge> <strong>{x.parameter} {x.value}</strong> · {x.lab_requests?.lab_tests?.name} · <Link className="underline" to={`/patients/${x.patients?.id}`}>{x.patients?.full_name}</Link> {x.patients?.uhid}<br /><span className="text-xs text-slate-500">Raised {fmtDateTime(x.raised_at)}{x.escalation_level ? ` · escalated to level ${x.escalation_level}` : ""}{x.acknowledged_at ? ` · acknowledged ${fmtDateTime(x.acknowledged_at)}: ${x.ack_note}` : ""}</span></span>
            {!x.acknowledged_at && (a.can("opd_emr", "create") || a.can("nursing", "create")) && <button className="btn-primary px-2 py-1 text-xs" onClick={() => ack(x)}>Acknowledge</button>}
          </li>))}</ul>
      </Loadable>
    </div>
  );
}

function Tat() {
  const a = useAuth();
  const [from, setFrom] = useState(addDays(todayIST(), -30)); const [to, setTo] = useState(todayIST());
  const l = useLoad(async () => must(await supabase.rpc("lab_tat", { _branch: a.branchId, _from: from, _to: to })), [a.branchId, from, to]);
  const rows = (l.data as any[]) ?? [];
  return (
    <div className="card">
      <div className="flex gap-3 border-b border-slate-200 p-4"><input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" /><input type="date" className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" /></div>
      <Loadable loading={l.loading} error={l.error} empty={rows.length === 0} emptyTitle="No signed reports in this period">
        <table className="w-full text-sm"><thead className="bg-slate-50"><tr>{rows[0] && Object.keys(rows[0]).map((k) => <th key={k} className="th">{k.replace(/_/g, " ")}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{rows.map((r, i) => <tr key={i}>{Object.values(r).map((v, k) => <td key={k} className="td">{String(v ?? "—")}</td>)}</tr>)}</tbody></table>
      </Loadable>
    </div>
  );
}
