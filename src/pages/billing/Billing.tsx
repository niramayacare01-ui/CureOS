import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDateTime, fmtINR, friendlyError, todayIST, addDays } from "../../lib/format";
import { Alert, Loadable, Modal, PageHeader, Pagination, StatusBadge } from "../../components/ui";
import PatientPicker from "../../components/PatientPicker";
import ShiftBar from "./Shift";

export default function Billing() {
  const a = useAuth(); const nav = useNavigate();
  const [status, setStatus] = useState("open"); const [from, setFrom] = useState(addDays(todayIST(), -7)); const [q, setQ] = useState(""); const [page, setPage] = useState(0);
  const [newOpen, setNewOpen] = useState(false); const [type, setType] = useState("opd"); const [err, setErr] = useState("");
  const PAGE = 25;
  const l = useLoad(async () => {
    let qy = supabase.from("bills").select("id, bill_no, bill_type, status, total_paise, created_at, finalised_at, buyer_name, patients(uhid, full_name)", { count: "exact" }).eq("branch_id", a.branchId!).gte("created_at", from + "T00:00:00+05:30");
    if (status) qy = qy.eq("status", status);
    if (q.trim()) qy = qy.ilike("bill_no", `%${q.trim()}%`);
    const r = await qy.order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (r.error) throw r.error; return { rows: r.data as any[], total: r.count ?? 0 };
  }, [a.branchId, status, from, q, page]);
  const pend = useLoad(async () => a.can("billing", "approve") ? ((await supabase.from("bill_discounts").select("id, amount_paise, reason, bill_id, bills(patients(full_name))").eq("branch_id", a.branchId!).eq("status", "pending")).data ?? []) : [], [a.branchId]);
  async function create(pid: string) {
    setErr(""); const { data, error } = await supabase.rpc("new_bill_at", { _patient: pid, _branch: a.branchId, _type: type });
    if (error) setErr(friendlyError(error)); else nav(`/billing/${data}`);
  }
  return (
    <div>
      <PageHeader title="Billing & cash desk" subtitle={a.currentBranch?.name} actions={a.can("billing", "create") && <button className="btn-primary" onClick={() => setNewOpen(true)}>New bill</button>} />
      <ShiftBar />
      {(pend.data as any[] ?? []).length > 0 && <div className="mb-4"><Alert kind="warn">{(pend.data as any[]).length} discount request(s) waiting for your approval: {(pend.data as any[]).map((d) => <Link key={d.id} className="ml-2 underline" to={`/billing/${d.bill_id}`}>{d.bills?.patients?.full_name ?? "bill"} {fmtINR(d.amount_paise)}</Link>)}</Alert></div>}
      <div className="card">
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <select className="input w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Status"><option value="open">Open</option><option value="finalised">Finalised</option><option value="">All</option></select>
          <label className="flex items-center gap-2 text-sm">From <input type="date" className="input w-auto" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} /></label>
          <input className="input max-w-xs" placeholder="Bill number" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Bill number" />
        </div>
        <Loadable loading={l.loading && !l.data} error={l.error} onRetry={l.reload} empty={l.data?.rows.length === 0} emptyTitle="No bills">
          <div className="overflow-x-auto"><table className="w-full"><thead className="bg-slate-50"><tr><th className="th">Bill</th><th className="th">Patient / buyer</th><th className="th">Type</th><th className="th">Created</th><th className="th text-right">Total</th><th className="th">Status</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{l.data?.rows.map((b) => <tr key={b.id} className="cursor-pointer hover:bg-slate-50" onClick={() => nav(`/billing/${b.id}`)}>
              <td className="td font-medium"><Link to={`/billing/${b.id}`}>{b.bill_no ?? "Open bill"}</Link></td><td className="td">{b.patients?.full_name ?? b.buyer_name}<p className="text-xs text-slate-500">{b.patients?.uhid}</p></td>
              <td className="td uppercase text-xs">{b.bill_type}</td><td className="td">{fmtDateTime(b.created_at)}</td><td className="td text-right">{b.status === "finalised" ? fmtINR(b.total_paise) : "—"}</td><td className="td"><StatusBadge s={b.status} /></td></tr>)}</tbody></table></div>
        </Loadable>
        <Pagination page={page} pageSize={PAGE} total={l.data?.total ?? 0} onPage={setPage} />
      </div>
      {newOpen && <Modal title="New bill" onClose={() => setNewOpen(false)}><div className="space-y-3">
        <div><label className="label" htmlFor="bt">Bill type</label><select id="bt" className="input" value={type} onChange={(e) => setType(e.target.value)}><option value="opd">OPD</option><option value="ipd">IPD</option></select></div>
        <PatientPicker autoFocus onSelect={(p) => create(p.id)} />{err && <Alert kind="error">{err}</Alert>}
        <p className="text-xs text-slate-500">Consultation and test charges from OPD are added to the visit's bill automatically.</p></div></Modal>}
    </div>
  );
}
