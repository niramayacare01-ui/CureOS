import { Fragment, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { fmtDateTime } from "../../lib/format";
import { EmptyState, ErrorState, PageHeader, Pagination, Spinner } from "../../components/ui";

const PAGE = 25;
type Row = { id: number; at: string; actor_id: string | null; action: string; entity: string; entity_id: string | null; summary: string | null; changes: Record<string, unknown> | null; branch_id: string | null };
const ENTITIES = ["organisations", "branches", "departments", "memberships", "roles", "role_permissions", "user_roles", "patient"];
const LABEL: Record<string, string> = { organisations: "Organisation", branches: "Branch", departments: "Department", memberships: "User access", roles: "Role", role_permissions: "Role permission", user_roles: "User role", patient: "Patient" };

// Read-only viewer. The log itself cannot be edited or deleted by anyone.
export default function Audit() {
  const a = useAuth();
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");
  const [entity, setEntity] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [names, setNames] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<number | null>(null);
  const [err, setErr] = useState("");

  async function load() {
    if (!a.orgId) return;
    setErr(""); setRows(null);
    let query = supabase.from("audit_log").select("id, at, actor_id, action, entity, entity_id, summary, changes, branch_id", { count: "exact" }).eq("org_id", a.orgId);
    const term = q.trim().replace(/[%,()]/g, "");
    if (term) query = query.or(`summary.ilike.%${term}%,entity_id.ilike.%${term}%`);
    if (action) query = query.eq("action", action);
    if (entity) query = query.eq("entity", entity);
    if (from) query = query.gte("at", new Date(`${from}T00:00:00+05:30`).toISOString());
    if (to) query = query.lt("at", new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86_400_000).toISOString());
    const { data, error, count } = await query.order("at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) return setErr("Could not load the audit log.");
    const list = data as Row[];
    setRows(list); setTotal(count ?? 0);
    const ids = [...new Set(list.map((r) => r.actor_id).filter(Boolean))] as string[];
    if (ids.length) {
      const { data: n } = await supabase.rpc("audit_actor_names", { _org: a.orgId, _ids: ids });
      setNames(Object.fromEntries(((n ?? []) as { id: string; full_name: string; email: string }[]).map((x) => [x.id, x.full_name || x.email])));
    }
  }
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [q, action, entity, from, to, page, a.orgId]);
  const reset = (fn: () => void) => { fn(); setPage(0); };

  return (
    <div>
      <PageHeader title="Audit log" subtitle={`Every change in ${a.currentOrg?.name ?? "this organisation"}. Entries can't be edited or deleted.`} />
      <div className="card">
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <input className="input max-w-xs" placeholder="Search summary or record ID" value={q} onChange={(e) => reset(() => setQ(e.target.value))} aria-label="Search" />
          <select className="input w-auto" value={action} onChange={(e) => reset(() => setAction(e.target.value))} aria-label="Action">
            <option value="">Any action</option>{["create", "update", "deactivate", "reactivate", "view", "export", "print"].map((x) => <option key={x} value={x} className="capitalize">{x}</option>)}
          </select>
          <select className="input w-auto" value={entity} onChange={(e) => reset(() => setEntity(e.target.value))} aria-label="Record type">
            <option value="">Any record</option>{ENTITIES.map((x) => <option key={x} value={x}>{LABEL[x]}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm text-slate-600">From <input type="date" className="input w-auto" value={from} onChange={(e) => reset(() => setFrom(e.target.value))} /></label>
          <label className="flex items-center gap-2 text-sm text-slate-600">To <input type="date" className="input w-auto" value={to} onChange={(e) => reset(() => setTo(e.target.value))} /></label>
        </div>
        {err ? <ErrorState message={err} onRetry={load} /> : !rows ? <Spinner /> : rows.length === 0 ? <EmptyState title="No entries match">Try a wider date range or fewer filters.</EmptyState> : (
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">When (IST)</th><th className="th">Who</th><th className="th">Action</th><th className="th">Record</th><th className="th">Summary</th><th className="th"><span className="sr-only">Details</span></th></tr></thead>
            <tbody>{rows.map((r) => (
              <Fragment key={r.id}>
                <tr className="border-t border-slate-100">
                  <td className="td whitespace-nowrap">{fmtDateTime(r.at)}</td>
                  <td className="td">{r.actor_id ? names[r.actor_id] ?? "—" : "System"}</td>
                  <td className="td capitalize">{r.action}</td>
                  <td className="td">{LABEL[r.entity] ?? r.entity}</td>
                  <td className="td">{r.summary ?? "—"}</td>
                  <td className="td text-right">{r.changes && <button className="btn-ghost px-2 py-1" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>{open === r.id ? "Hide" : "Details"}</button>}</td>
                </tr>
                {open === r.id && r.changes && (
                  <tr className="bg-slate-50"><td colSpan={6} className="px-4 py-3">
                    {r.action === "create" ? <pre className="overflow-x-auto text-xs">{JSON.stringify(r.changes, null, 2)}</pre> : (
                      <table className="text-xs"><tbody>{Object.entries(r.changes).map(([k, v]) => (
                        <tr key={k}><td className="pr-4 font-medium">{k}</td><td className="pr-4 text-slate-500">{Array.isArray(v) ? JSON.stringify(v[0]) : ""}</td><td>→ {Array.isArray(v) ? JSON.stringify(v[1]) : JSON.stringify(v)}</td></tr>))}
                      </tbody></table>
                    )}
                  </td></tr>
                )}
              </Fragment>))}</tbody>
          </table></div>
        )}
        {rows && rows.length > 0 && <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />}
      </div>
    </div>
  );
}
