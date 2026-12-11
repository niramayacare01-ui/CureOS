import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth";
import { fmtDay, fmtINR, friendlyError, rupees, toPaise, todayIST, addDays } from "../../../lib/format";
import { Alert, Badge, EmptyState, ErrorState, Modal, Pagination, Spinner } from "../../../components/ui";
import CsvImport, { type CsvCol } from "../../../components/CsvImport";

export type Opt = { value: string; label: string };
export type Col = {
  key: string; label: string;
  type?: "text" | "number" | "money" | "percent" | "select" | "bool" | "date" | "time";
  options?: Opt[] | string;           // string = lookup key loaded by the page
  required?: boolean; list?: boolean; form?: boolean; editable?: boolean; hint?: string; csv?: boolean; def?: unknown;
};
export type MasterConfig = {
  table: string; title: string; cols: Col[];
  scope: "branch" | "org";            // branch: rows belong to the current branch; org: org-wide (visible to all branches)
  search?: string[]; order?: string; versioned?: boolean; importable?: boolean; noEdit?: boolean; filterCol?: string;
  help?: string;
};

const display = (c: Col, v: any, lookups: Record<string, Opt[]>) => {
  if (v === null || v === undefined || v === "") return "—";
  switch (c.type) {
    case "money": return fmtINR(Number(v));
    case "percent": return `${Number(v) / 100}%`;
    case "bool": return v ? "Yes" : "No";
    case "date": return fmtDay(v);
    case "time": return String(v).slice(0, 5);
    case "select": { const opts = typeof c.options === "string" ? lookups[c.options] ?? [] : c.options ?? []; return opts.find((o) => o.value === String(v))?.label ?? String(v); }
    default: return String(v);
  }
};
const toForm = (c: Col, v: any) => v === null || v === undefined ? "" : c.type === "money" ? rupees(Number(v)) : c.type === "percent" ? String(Number(v) / 100) : c.type === "bool" ? (v ? "true" : "false") : String(v);
function fromForm(c: Col, v: string): any {
  if (v === "" || v === undefined) return c.type === "bool" ? false : null;
  switch (c.type) {
    case "money": return toPaise(v);
    case "percent": return Math.round(parseFloat(v) * 100);
    case "number": return Number(v);
    case "bool": return v === "true" || v === "yes" || v === "1";
    default: return v.trim();
  }
}

export default function MasterTable({ cfg, lookups }: { cfg: MasterConfig; lookups: Record<string, Opt[]> }) {
  const a = useAuth();
  const canEdit = a.can("admin", "edit");
  const [rows, setRows] = useState<any[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState<any | null>(null);
  const [importing, setImporting] = useState(false);
  const PAGE = 25;
  const hasActive = cfg.cols.some((c) => c.key === "is_active") || ["doctors","doctor_schedules","room_classes","wards","rooms","beds","gst_rates","services","discount_limits","drugs","drug_interactions","suppliers","lab_tests","lab_parameters","lab_ref_ranges","reorder_levels","doctor_leaves"].includes(cfg.table);

  async function load() {
    if (!a.orgId || !a.branchId) return;
    setErr("");
    let qy = supabase.from(cfg.table).select("*", { count: "exact" }).eq("org_id", a.orgId);
    qy = cfg.scope === "branch" ? qy.eq("branch_id", a.branchId) : qy.or(`branch_id.is.null,branch_id.eq.${a.branchId}`);
    if (hasActive && !showInactive) qy = qy.eq("is_active", true);
    if (cfg.filterCol && filter) qy = qy.eq(cfg.filterCol, filter);
    const s = q.trim().replace(/[%,()]/g, "");
    if (s && cfg.search?.length) qy = qy.or(cfg.search.map((k) => `${k}.ilike.%${s}%`).join(","));
    const ord = cfg.order ?? "id";
    const { data, error, count } = await qy.order(ord.replace(/^-/, ""), { ascending: !ord.startsWith("-") }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) { setErr(friendlyError(error)); return; }
    setRows(data ?? []); setTotal(count ?? 0);
  }
  useEffect(() => { setRows(null); load(); /* eslint-disable-next-line */ }, [a.orgId, a.branchId, cfg.table, page, filter, showInactive]);
  useEffect(() => { const t = setTimeout(() => { setPage(0); load(); }, 300); return () => clearTimeout(t); /* eslint-disable-next-line */ }, [q]);

  async function toggle(r: any) {
    const { error } = await supabase.from(cfg.table).update({ is_active: !r.is_active }).eq("id", r.id);
    if (error) setErr(friendlyError(error)); else load();
  }
  const listCols = cfg.cols.filter((c) => c.list !== false);
  const filterOpts = cfg.filterCol ? (() => { const c = cfg.cols.find((x) => x.key === cfg.filterCol)!; return typeof c.options === "string" ? lookups[c.options] ?? [] : c.options ?? []; })() : [];

  const csvCols: CsvCol[] = cfg.cols.filter((c) => c.form !== false && c.csv !== false).map((c) => ({
    key: c.key, label: c.label, required: c.required,
    validate: (v) => {
      if (c.type === "money" && !Number.isFinite(toPaise(v))) return `${c.label} must be an amount in rupees`;
      if ((c.type === "number" || c.type === "percent") && !Number.isFinite(Number(v))) return `${c.label} must be a number`;
      if (c.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return `${c.label} must be YYYY-MM-DD`;
      if (c.type === "select") {
        const opts = typeof c.options === "string" ? lookups[c.options] ?? [] : c.options ?? [];
        if (!opts.some((o) => o.value === v || o.label.toLowerCase() === v.toLowerCase())) return `${c.label} "${v}" not recognised`;
      }
      return null;
    },
  }));
  async function importRow(d: Record<string, string>) {
    const row: any = { org_id: a.orgId, branch_id: cfg.scope === "branch" ? a.branchId : null };
    for (const c of cfg.cols.filter((x) => x.form !== false && x.csv !== false)) {
      let v = (d[c.key] ?? "").trim();
      if (c.type === "select" && v) { const opts = typeof c.options === "string" ? lookups[c.options] ?? [] : c.options ?? []; v = (opts.find((o) => o.value === v || o.label.toLowerCase() === v.toLowerCase())?.value) ?? v; }
      if (v !== "" || c.type === "bool") row[c.key] = fromForm(c, v);
    }
    const { error } = await supabase.from(cfg.table).insert(row);
    if (error) throw new Error(friendlyError(error));
  }

  return (
    <div className="card">
      {cfg.help && <p className="border-b border-slate-200 px-4 py-2 text-xs text-slate-500">{cfg.help}</p>}
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
        {cfg.search?.length ? <input className="input max-w-xs" placeholder={`Search ${cfg.title.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Search ${cfg.title}`} /> : null}
        {cfg.filterCol && (
          <select className="input w-auto max-w-xs" value={filter} onChange={(e) => { setFilter(e.target.value); setPage(0); }} aria-label="Filter">
            <option value="">All {cfg.cols.find((c) => c.key === cfg.filterCol)!.label.toLowerCase()}</option>
            {filterOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
        {hasActive && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive</label>}
        <div className="ml-auto flex gap-2">
          {canEdit && cfg.importable && <button className="btn-secondary" onClick={() => setImporting(true)}>Import CSV</button>}
          {canEdit && <button className="btn-primary" onClick={() => setEdit({})}>{cfg.versioned ? "Add tariff / new version" : "Add"}</button>}
        </div>
      </div>
      {err ? <ErrorState message={err} onRetry={load} /> : !rows ? <Spinner /> : rows.length === 0 ? <EmptyState title={`No ${cfg.title.toLowerCase()} yet`} /> : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50"><tr>{listCols.map((c) => <th key={c.key} className="th">{c.label}</th>)}{cfg.versioned && <th className="th">Status</th>}<th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id} className={r.is_active === false ? "text-slate-400" : ""}>
                  {listCols.map((c) => <td key={c.key} className="td">{display(c, r[c.key], lookups)}</td>)}
                  {cfg.versioned && <td className="td">{r.effective_to && r.effective_to < todayIST() ? <Badge>Ended</Badge> : r.effective_from > todayIST() ? <Badge kind="blue">Future</Badge> : <Badge kind="green">Current</Badge>}</td>}
                  <td className="td whitespace-nowrap text-right">
                    {canEdit && !cfg.versioned && !cfg.noEdit && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEdit(r)}>Edit</button>}
                    {canEdit && hasActive && "is_active" in r && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => toggle(r)}>{r.is_active ? "Deactivate" : "Reactivate"}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />
      {edit && <EditRow cfg={cfg} row={edit} lookups={lookups} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
      {importing && <CsvImport title={cfg.title} columns={csvCols} onImport={importRow} onClose={() => { setImporting(false); load(); }} />}
    </div>
  );
}

function EditRow({ cfg, row, lookups, onClose, onDone }: { cfg: MasterConfig; row: any; lookups: Record<string, Opt[]>; onClose: () => void; onDone: () => void }) {
  const a = useAuth();
  const isNew = !row.id;
  const formCols = cfg.cols.filter((c) => c.form !== false && (isNew || c.editable !== false));
  const [f, setF] = useState<Record<string, string>>(() => {
    const o: Record<string, string> = {};
    for (const c of formCols) o[c.key] = isNew ? (c.def !== undefined ? String(c.def) : c.type === "bool" ? "true" : "") : toForm(c, row[c.key]);
    if (cfg.versioned && isNew) o.effective_from = addDays(todayIST(), 1);
    return o;
  });
  const [scope, setScope] = useState<"org" | "branch">(row.branch_id ? "branch" : "org");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr("");
    const vals: any = {};
    for (const c of formCols) {
      const v = fromForm(c, f[c.key]);
      if (c.required && (v === null || v === "" || (typeof v === "number" && Number.isNaN(v)))) return setErr(`${c.label} is required`);
      if (typeof v === "number" && Number.isNaN(v)) return setErr(`${c.label} must be a number`);
      vals[c.key] = v;
    }
    setBusy(true);
    const res = isNew
      ? await supabase.from(cfg.table).insert({ ...vals, org_id: a.orgId, branch_id: cfg.scope === "branch" ? a.branchId : scope === "branch" ? a.branchId : null })
      : await supabase.from(cfg.table).update(vals).eq("id", row.id);
    setBusy(false);
    if (res.error) return setErr(friendlyError(res.error));
    onDone();
  }
  return (
    <Modal title={`${isNew ? "Add" : "Edit"} ${cfg.title.replace(/s$/, "").toLowerCase()}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {cfg.versioned && <Alert kind="info">Tariffs are never edited. A new version starts on its effective date and closes the previous one, so earlier bills keep their prices.</Alert>}
        {formCols.map((c) => {
          const id = `f-${c.key}`;
          const opts = typeof c.options === "string" ? lookups[c.options] ?? [] : c.options ?? [];
          return (
            <div key={c.key}>
              <label className="label" htmlFor={id}>{c.label}{c.required ? " *" : ""}{c.type === "money" ? " (₹)" : c.type === "percent" ? " (%)" : ""}</label>
              {c.type === "select" ? (
                <select id={id} className="input" value={f[c.key]} onChange={(e) => setF({ ...f, [c.key]: e.target.value })}>
                  <option value="">—</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : c.type === "bool" ? (
                <select id={id} className="input" value={f[c.key]} onChange={(e) => setF({ ...f, [c.key]: e.target.value })}><option value="true">Yes</option><option value="false">No</option></select>
              ) : (
                <input id={id} className="input" type={c.type === "date" ? "date" : c.type === "time" ? "time" : "text"} inputMode={["number", "money", "percent"].includes(c.type ?? "") ? "decimal" : undefined}
                  value={f[c.key]} onChange={(e) => setF({ ...f, [c.key]: e.target.value })} />
              )}
              {c.hint && <p className="mt-1 text-xs text-slate-500">{c.hint}</p>}
            </div>
          );
        })}
        {isNew && cfg.scope === "org" && (
          <div><label className="label" htmlFor="scope">Applies to</label>
            <select id="scope" className="input" value={scope} onChange={(e) => setScope(e.target.value as any)}><option value="org">All branches</option><option value="branch">This branch only ({a.currentBranch?.name})</option></select></div>
        )}
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button></div>
      </form>
    </Modal>
  );
}
