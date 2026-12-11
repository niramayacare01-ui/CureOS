import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { Alert, EmptyState, ErrorState, Modal, PageHeader, Spinner } from "../../components/ui";

type Branch = { id: string; name: string; code: string; city: string | null; bed_count: number | null; is_active: boolean };
type Dept = { id: string; branch_id: string; name: string; kind: string; is_active: boolean };

export default function Branches() {
  const a = useAuth();
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [depts, setDepts] = useState<Dept[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("all");
  const [showInactive, setShowInactive] = useState(false);
  const [err, setErr] = useState("");
  const [addBranch, setAddBranch] = useState(false);
  const [deptName, setDeptName] = useState("");
  const [deptKind, setDeptKind] = useState("clinical");
  const [deptErr, setDeptErr] = useState("");

  async function load() {
    if (!a.orgId) return;
    setErr(""); setBranches(null);
    const [b, d] = await Promise.all([
      supabase.from("branches").select("id, name, code, city, bed_count, is_active").eq("org_id", a.orgId).order("name"),
      supabase.from("departments").select("id, branch_id, name, kind, is_active").eq("org_id", a.orgId).order("name"),
    ]);
    if (b.error || d.error) return setErr("Could not load branches.");
    setBranches(b.data as Branch[]); setDepts(d.data as Dept[]);
    setSel((s) => s && b.data!.some((x) => x.id === s) ? s : b.data![0]?.id ?? null);
  }
  useEffect(() => { load(); }, [a.orgId]);

  async function addDept(e: FormEvent) {
    e.preventDefault(); setDeptErr("");
    const name = deptName.trim(); if (!name || !sel) return;
    const { error } = await supabase.from("departments").insert({ org_id: a.orgId, branch_id: sel, name, kind: deptKind });
    if (error) return setDeptErr(error.code === "23505" ? "That department already exists in this branch." : "Could not add department.");
    setDeptName(""); load();
  }
  async function toggleDept(d: Dept) {
    const { error } = await supabase.from("departments").update({ is_active: !d.is_active }).eq("id", d.id);
    if (error) setDeptErr("Could not update department."); else load();
  }

  const shown = depts.filter((d) => d.branch_id === sel && (showInactive || d.is_active) && (kind === "all" || d.kind === kind) && d.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div>
      <PageHeader title="Branches & departments" subtitle={a.currentOrg?.name} actions={<button className="btn-primary" onClick={() => setAddBranch(true)}>Add branch</button>} />
      {err ? <ErrorState message={err} onRetry={load} /> : !branches ? <Spinner /> : branches.length === 0 ? <div className="card"><EmptyState title="No branches yet" /></div> : (
        <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
          <ul className="card divide-y divide-slate-100">{branches.map((b) => (
            <li key={b.id}><button onClick={() => setSel(b.id)} className={`w-full px-4 py-3 text-left ${sel === b.id ? "bg-brand-50" : "hover:bg-slate-50"}`}>
              <p className="font-medium">{b.name} <span className="text-xs text-slate-500">{b.code}</span></p>
              <p className="text-xs text-slate-500">{b.city ?? "—"} · {b.bed_count ?? "?"} beds · {depts.filter((d) => d.branch_id === b.id && d.is_active).length} departments</p>
            </button></li>))}</ul>
          <div className="card">
            <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
              <input className="input max-w-xs" placeholder="Search departments" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search departments" />
              <select className="input w-auto" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type filter">
                <option value="all">All types</option><option value="clinical">Clinical</option><option value="diagnostic">Diagnostic</option><option value="support">Support</option><option value="administrative">Administrative</option>
              </select>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive</label>
            </div>
            {shown.length === 0 ? <EmptyState title="No departments match" /> : (
              <ul className="divide-y divide-slate-100">{shown.map((d) => (
                <li key={d.id} className="flex items-center justify-between px-4 py-2">
                  <span className={d.is_active ? "" : "text-slate-400 line-through"}>{d.name} <span className="ml-2 text-xs capitalize text-slate-500">{d.kind}</span></span>
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => toggleDept(d)}>{d.is_active ? "Deactivate" : "Reactivate"}</button>
                </li>))}</ul>
            )}
            <form onSubmit={addDept} className="flex flex-wrap gap-2 border-t border-slate-200 p-4">
              <input className="input max-w-xs" placeholder="New department" value={deptName} onChange={(e) => setDeptName(e.target.value)} aria-label="New department name" />
              <select className="input w-auto" value={deptKind} onChange={(e) => setDeptKind(e.target.value)} aria-label="New department type">
                <option value="clinical">Clinical</option><option value="diagnostic">Diagnostic</option><option value="support">Support</option><option value="administrative">Administrative</option>
              </select>
              <button className="btn-secondary">Add department</button>
              {deptErr && <div className="w-full"><Alert kind="error">{deptErr}</Alert></div>}
            </form>
          </div>
        </div>
      )}
      {addBranch && <AddBranch onClose={() => setAddBranch(false)} onDone={() => { setAddBranch(false); load(); a.refresh(); }} />}
    </div>
  );
}

function AddBranch({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const a = useAuth();
  const [f, setF] = useState({ name: "", code: "", city: "", bed_count: "" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr("");
    if (!/^[A-Z0-9]{2,8}$/.test(f.code)) return setErr("Code must be 2–8 letters or numbers.");
    setBusy(true);
    const { error } = await supabase.from("branches").insert({ org_id: a.orgId, name: f.name.trim(), code: f.code, city: f.city.trim() || null, bed_count: f.bed_count ? parseInt(f.bed_count, 10) : null });
    setBusy(false);
    if (error) return setErr(error.code === "23505" ? "That branch code is already used." : "Could not add branch.");
    onDone();
  }
  return (
    <Modal title="Add branch" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div><label className="label" htmlFor="nb">Name *</label><input id="nb" className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div><label className="label" htmlFor="nc">Code *</label><input id="nc" className="input" required value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().slice(0, 8) })} /></div>
        <div><label className="label" htmlFor="ncity">City</label><input id="ncity" className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></div>
        <div><label className="label" htmlFor="nbed">Beds</label><input id="nbed" className="input" inputMode="numeric" value={f.bed_count} onChange={(e) => setF({ ...f, bed_count: e.target.value.replace(/\D/g, "") })} /></div>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Add branch</button></div>
      </form>
    </Modal>
  );
}
