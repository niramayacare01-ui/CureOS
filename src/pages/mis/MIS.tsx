import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { addDays, fmtINR, todayIST } from "../../lib/format";
import { Field, Loadable, PageHeader } from "../../components/ui";
import DrillModal, { DrillRow, Figure } from "../../components/Drill";

type KV = { key: string; paise: number; count?: number };
const PAYER: Record<string, string> = { cash: "Cash", insurance: "Insurance", corporate: "Corporate", pmjay: "PM-JAY", state_scheme: "State scheme", staff: "Staff" };

export default function MIS() {
  const a = useAuth(); const [from, setFrom] = useState(addDays(todayIST(), -29)); const [to, setTo] = useState(todayIST()); const [drill, setDrill] = useState<{ title: string; metric: string; key?: string } | null>(null);
  const d = useLoad(async () => { const r = await supabase.rpc("mis_summary", { _branch: a.branchId, _from: from, _to: to }); if (r.error) throw r.error; return r.data as any; }, [a.branchId, from, to]);
  const open = (title: string, metric: string, key?: string) => setDrill({ title, metric, key });
  const preset = (n: number) => { setTo(todayIST()); setFrom(addDays(todayIST(), -(n - 1))); };
  const s = d.data;
  const Bars = ({ title, rows, metric, label }: { title: string; rows: KV[]; metric: string; label?: (k: string) => string }) => { const max = Math.max(1, ...rows.map((r) => Math.abs(r.paise))); const tot = rows.reduce((x, r) => x + r.paise, 0);
    return <section className="card p-4"><div className="mb-2 flex justify-between"><h2 className="font-semibold">{title}</h2><span className="text-sm text-slate-600">{fmtINR(tot)}</span></div>
      {rows.length === 0 ? <p className="text-sm text-slate-500">Nothing in this period</p> : <ul className="space-y-1">{rows.map((r) => <li key={r.key}><button className="w-full rounded p-1 text-left hover:bg-slate-50" onClick={() => open(`${title} · ${label ? label(r.key) : r.key}`, metric, r.key)}>
        <div className="flex justify-between text-sm"><span>{label ? label(r.key) : r.key}{r.count != null ? ` (${r.count})` : ""}</span><span className="tabular-nums">{fmtINR(r.paise)}</span></div>
        <div className="mt-0.5 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-brand-600" style={{ width: `${(Math.abs(r.paise) / max) * 100}%` }} /></div></button></li>)}</ul>}</section>; };
  return <div>
    <PageHeader title="Reports & MIS" subtitle={`${a.currentBranch?.name ?? ""} · live from today's records`} />
    <div className="mb-4 flex flex-wrap items-end gap-3"><Field label="From" htmlFor="mf"><input id="mf" type="date" className="input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To" htmlFor="mt"><input id="mt" type="date" className="input" value={to} max={todayIST()} onChange={(e) => setTo(e.target.value)} /></Field>
      {[[1, "Today"], [7, "7 days"], [30, "30 days"], [90, "90 days"]].map(([n, l]) => <button key={n} className="btn-secondary" onClick={() => preset(n as number)}>{l}</button>)}</div>
    <Loadable loading={d.loading && !s} error={d.error} onRetry={d.reload}>{s && <>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Patients</h2>
      <div className="mb-5 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="OPD visits" value={s.opd_visits} onOpen={() => open("OPD visits", "opd_visits")} />
        <Figure label="Emergency visits" value={s.er_visits} onOpen={() => open("Emergency visits", "er_visits")} />
        <Figure label="Admissions" value={s.admissions} onOpen={() => open("Admissions", "admissions")} />
        <Figure label="Discharges" value={s.discharges} onOpen={() => open("Discharges", "discharges")} />
        <Figure label="IPD census now" value={s.census} onOpen={() => open("Patients admitted now", "census")} />
        <Figure label="Avg length of stay" value={s.alos_days != null ? `${s.alos_days} d` : null} sub="discharged in period" onOpen={() => open("Length of stay", "alos")} />
      </div>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Beds and turnaround</h2>
      <div className="mb-5 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="Occupancy now" value={s.occupancy_now_pct != null ? `${s.occupancy_now_pct}%` : null} sub={`${s.beds_occupied} of ${s.beds_total} beds`} onOpen={() => open("Occupied beds", "beds_occupied")} />
        <Figure label="Occupancy in period" value={s.occupancy_period_pct != null ? `${s.occupancy_period_pct}%` : null} sub={`${s.patient_days} patient-days`} onOpen={() => open("Patient-days", "patient_days")} />
        <Figure label="Lab turnaround" value={s.lab_tat_min != null ? `${s.lab_tat_min} min` : null} sub={`${s.lab_signed} reports, order → sign`} onOpen={() => open("Lab turnaround", "lab_tat")} />
        <Figure label="Discharge time" value={s.discharge_tat_min != null ? `${s.discharge_tat_min} min` : null} sub="order → discharge" onOpen={() => open("Discharge turnaround", "discharge_tat")} />
        <Figure label="Pharmacy expiring ≤ 90 d" value={s.pharmacy_expiry_90d?.batches} sub={fmtINR(s.pharmacy_expiry_90d?.value_paise ?? 0) + " at cost"} onOpen={() => open("Batches expiring within 90 days", "pharmacy_expiry")} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Bars title="Revenue by department" rows={s.revenue_by_department} metric="revenue_department" />
        <Bars title="Revenue by payer" rows={s.revenue_by_payer} metric="revenue_payer" label={(k) => PAYER[k] ?? k} />
        <Bars title="Collections by mode (net of refunds)" rows={s.collections} metric="collections" label={(k) => k.toUpperCase()} />
        <Bars title="Insurance claims outstanding by age" rows={s.claim_ageing} metric="claim_ageing" label={(k) => `${k} days`} />
      </div>
      <p className="mt-4 text-xs text-slate-500">Every figure is calculated from the records when you open this page. Click any figure to see the records behind it; opening them is recorded in the audit log.</p>
    </>}</Loadable>
    {drill && <DrillModal title={drill.title} onClose={() => setDrill(null)} load={async () => { const r = await supabase.rpc("mis_drill", { _branch: a.branchId, _metric: drill.metric, _key: drill.key ?? null, _from: from, _to: to }); if (r.error) throw r.error; return r.data as DrillRow[]; }} />}
  </div>;
}
