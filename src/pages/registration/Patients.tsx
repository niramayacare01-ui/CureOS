import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { ageOf, fmtDate, friendlyError } from "../../lib/format";
import { EmptyState, ErrorState, PageHeader, Pagination, Spinner, Badge } from "../../components/ui";

type Row = { id: string; uhid: string; full_name: string; sex: string; dob: string | null; mobile: string | null; category: string; is_unknown: boolean; created_at: string; branch_id: string };

export default function Patients() {
  const a = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [onlyBranch, setOnlyBranch] = useState(false);
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState("");
  const PAGE = 20;
  async function load() {
    if (!a.orgId) return;
    setErr("");
    let qy = supabase.from("patients").select("id, uhid, full_name, sex, dob, mobile, category, is_unknown, created_at, branch_id", { count: "exact" }).eq("org_id", a.orgId).eq("status", "active");
    const s = q.trim().replace(/[%,()]/g, "");
    if (s) qy = /^\d{10}$/.test(s) ? qy.eq("mobile", s) : /^\d+$/.test(s) ? qy.or(`mobile.like.${s}%,uhid.ilike.%${s}`) : qy.or(`full_name.ilike.%${s}%,uhid.ilike.%${s}%`);
    if (cat) qy = qy.eq("category", cat);
    if (onlyBranch && a.branchId) qy = qy.eq("branch_id", a.branchId);
    const { data, error, count } = await qy.order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) return setErr(friendlyError(error));
    setRows(data as Row[]); setTotal(count ?? 0);
  }
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); /* eslint-disable-next-line */ }, [q, cat, onlyBranch, page, a.orgId, a.branchId]);
  const canCreate = a.can("registration", "create");
  return (
    <div>
      <PageHeader title="Patients" subtitle="Search by UHID, mobile or name across the organisation"
        actions={canCreate && <><Link className="btn-secondary" to="/patients/new?emergency=1">Emergency (unknown)</Link><Link className="btn-primary" to="/patients/new">Register patient</Link></>} />
      <div className="card">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
          <input className="input max-w-sm" autoFocus placeholder="UHID, mobile or name" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Search patients"
            onKeyDown={(e) => { if (e.key === "Enter" && rows?.length === 1) nav(`/patients/${rows[0].id}`); }} />
          <select className="input w-auto" value={cat} onChange={(e) => { setCat(e.target.value); setPage(0); }} aria-label="Category">
            <option value="">All categories</option><option value="cash">Cash</option><option value="insurance">Insurance</option><option value="scheme">Scheme</option><option value="corporate">Corporate</option>
          </select>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyBranch} onChange={(e) => setOnlyBranch(e.target.checked)} /> Registered at this branch</label>
        </div>
        {err ? <ErrorState message={err} onRetry={load} /> : !rows ? <Spinner /> : rows.length === 0 ? <EmptyState title={q ? "No patient matches" : "No patients yet"}>{canCreate && <Link className="text-brand-700 underline" to="/patients/new">Register a new patient</Link>}</EmptyState> : (
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">UHID</th><th className="th">Name</th><th className="th">Sex / age</th><th className="th">Mobile</th><th className="th">Category</th><th className="th">Registered</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{rows.map((r) => (
              <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => nav(`/patients/${r.id}`)}>
                <td className="td font-mono text-xs">{r.uhid}</td>
                <td className="td"><Link to={`/patients/${r.id}`} className="font-medium hover:underline">{r.full_name}</Link> {r.is_unknown && <Badge kind="amber">Unknown</Badge>}</td>
                <td className="td capitalize">{r.sex} / {ageOf(r.dob)}</td><td className="td">{r.mobile ?? "—"}</td><td className="td capitalize">{r.category}</td><td className="td">{fmtDate(r.created_at)}</td>
              </tr>))}</tbody></table></div>
        )}
        <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />
      </div>
    </div>
  );
}
