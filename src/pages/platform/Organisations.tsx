import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { fmtDate } from "../../lib/format";
import { EmptyState, ErrorState, PageHeader, Pagination, Spinner } from "../../components/ui";

const PAGE = 20;
type Row = { id: string; name: string; city: string | null; state: string | null; is_demo: boolean; is_active: boolean; created_at: string; branches: { count: number }[] };

export default function Organisations() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "inactive" | "demo">("all");
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState("");

  async function load() {
    setRows(null); setErr("");
    let query = supabase.from("organisations").select("id, name, city, state, is_demo, is_active, created_at, branches(count)", { count: "exact" });
    if (q.trim()) query = query.or(`name.ilike.%${q.trim().replace(/[%,()]/g, "")}%,city.ilike.%${q.trim().replace(/[%,()]/g, "")}%`);
    if (status === "active") query = query.eq("is_active", true);
    if (status === "inactive") query = query.eq("is_active", false);
    if (status === "demo") query = query.eq("is_demo", true);
    const { data, error, count } = await query.order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) return setErr("Could not load organisations.");
    setRows(data as unknown as Row[]); setTotal(count ?? 0);
  }
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [q, status, page]);

  return (
    <div>
      <PageHeader title="Organisations" subtitle="All hospital groups on the platform" actions={<Link to="/platform/onboard" className="btn-primary">Onboard hospital</Link>} />
      <div className="card">
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <input className="input max-w-xs" placeholder="Search name or city" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Search" />
          <select className="input w-auto" value={status} onChange={(e) => { setStatus(e.target.value as any); setPage(0); }} aria-label="Status filter">
            <option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="demo">Demo</option>
          </select>
        </div>
        {err ? <ErrorState message={err} onRetry={load} /> : !rows ? <Spinner /> : rows.length === 0 ? <EmptyState title="No organisations match">Try a different search or filter.</EmptyState> : (
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">Name</th><th className="th">Location</th><th className="th">Branches</th><th className="th">Status</th><th className="th">Created</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                <td className="td"><Link className="font-medium text-brand-700 hover:underline" to={`/org/${r.id}`}>{r.name}</Link>{r.is_demo && <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs text-amber-900">Demo</span>}</td>
                <td className="td">{[r.city, r.state].filter(Boolean).join(", ") || "—"}</td>
                <td className="td">{r.branches?.[0]?.count ?? 0}</td>
                <td className="td">{r.is_active ? "Active" : "Inactive"}</td>
                <td className="td">{fmtDate(r.created_at)}</td>
              </tr>))}</tbody>
          </table></div>
        )}
        {rows && rows.length > 0 && <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />}
      </div>
    </div>
  );
}
