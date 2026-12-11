import { useEffect, useMemo, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { ACTIONS } from "../../lib/modules";
import { Alert, EmptyState, ErrorState, Modal, PageHeader, Spinner } from "../../components/ui";

type Role = { id: string; key: string; name: string; description: string | null; is_system: boolean; is_active: boolean };
type Mod = { key: string; name: string; sort: number };

export default function Roles() {
  const a = useAuth();
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [mods, setMods] = useState<Mod[]>([]);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [typeF, setTypeF] = useState("all");
  const [sel, setSel] = useState<Role | null>(null);
  const [cloneOf, setCloneOf] = useState<Role | null>(null);

  async function load() {
    if (!a.orgId) return;
    setErr(""); setRoles(null);
    const [r, m] = await Promise.all([
      supabase.from("roles").select("id, key, name, description, is_system, is_active").eq("org_id", a.orgId).order("is_system", { ascending: false }).order("name"),
      supabase.from("modules").select("key, name, sort").order("sort"),
    ]);
    if (r.error || m.error) return setErr("Could not load roles.");
    setRoles(r.data as Role[]); setMods(m.data as Mod[]);
  }
  useEffect(() => { load(); }, [a.orgId]);

  const shown = useMemo(() => (roles ?? []).filter((r) =>
    (!q || r.name.toLowerCase().includes(q.toLowerCase())) &&
    (typeF === "all" || (typeF === "system" ? r.is_system : !r.is_system))), [roles, q, typeF]);

  return (
    <div>
      <PageHeader title="Roles & permissions" subtitle="Default roles are templates. Clone one to make a role you can edit." />
      <div className="card">
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <input className="input max-w-xs" placeholder="Search roles" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search roles" />
          <select className="input w-auto" value={typeF} onChange={(e) => setTypeF(e.target.value)} aria-label="Role type">
            <option value="all">All roles</option><option value="system">Default</option><option value="custom">Custom</option>
          </select>
        </div>
        {err ? <ErrorState message={err} onRetry={load} /> : !roles ? <Spinner /> : shown.length === 0 ? <EmptyState title="No roles match" /> : (
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">Role</th><th className="th">Type</th><th className="th">Status</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="td"><p className="font-medium">{r.name}</p><p className="text-xs text-slate-500">{r.description}</p></td>
                <td className="td">{r.is_system ? "Default" : "Custom"}</td>
                <td className="td">{r.is_active ? "Active" : "Inactive"}</td>
                <td className="td whitespace-nowrap text-right">
                  <button className="btn-ghost px-2 py-1" onClick={() => setSel(r)}>{r.is_system || !a.isOrgAdmin ? "View" : "Edit"}</button>
                  {a.isOrgAdmin && <button className="btn-ghost px-2 py-1" onClick={() => setCloneOf(r)}>Clone</button>}
                </td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
      {sel && <RoleEditor role={sel} mods={mods} onClose={() => { setSel(null); load(); }} />}
      {cloneOf && <CloneModal source={cloneOf} onClose={() => setCloneOf(null)} onDone={(r) => { setCloneOf(null); load(); setSel(r); }} />}
    </div>
  );
}

function RoleEditor({ role, mods, onClose }: { role: Role; mods: Mod[]; onClose: () => void }) {
  const a = useAuth();
  const editable = !role.is_system && a.isOrgAdmin;
  const [perms, setPerms] = useState<Set<string> | null>(null);
  const [form, setForm] = useState({ name: role.name, description: role.description ?? "", is_active: role.is_active });
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);

  async function load() {
    const { data, error } = await supabase.from("role_permissions").select("module, action").eq("role_id", role.id);
    if (error) return setErr("Could not load permissions.");
    setPerms(new Set((data as { module: string; action: string }[]).map((p) => `${p.module}.${p.action}`)));
  }
  useEffect(() => { load(); }, [role.id]);

  async function toggle(module: string, action: string) {
    if (!editable || !perms) return;
    const k = `${module}.${action}`; const on = perms.has(k);
    setErr("");
    const { error } = on
      ? await supabase.from("role_permissions").delete().eq("role_id", role.id).eq("module", module).eq("action", action)
      : await supabase.from("role_permissions").insert({ role_id: role.id, org_id: a.orgId, module, action });
    if (error) return setErr("Could not change that permission.");
    const n = new Set(perms); on ? n.delete(k) : n.add(k); setPerms(n);
  }
  async function saveDetails(e: FormEvent) {
    e.preventDefault(); setErr(""); setSaved(false);
    if (!form.name.trim()) return setErr("Name is required.");
    const { error } = await supabase.from("roles").update({ name: form.name.trim(), description: form.description.trim() || null, is_active: form.is_active }).eq("id", role.id);
    if (error) setErr("Could not save role."); else setSaved(true);
  }

  return (
    <Modal title={role.name} onClose={onClose}>
      {role.is_system && <div className="mb-4"><Alert kind="info">Default roles can't be edited. Clone this role to customise it.</Alert></div>}
      {editable && (
        <form onSubmit={saveDetails} className="mb-5 space-y-3">
          <div><label className="label" htmlFor="rname">Name</label><input id="rname" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><label className="label" htmlFor="rdesc">Description</label><input id="rdesc" className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active</label>
          <button className="btn-secondary">Save details</button>
          {saved && <span className="ml-3 text-sm text-green-700">Saved</span>}
        </form>
      )}
      {err && <div className="mb-3"><Alert kind="error">{err}</Alert></div>}
      {!perms ? <Spinner /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr><th className="th pl-0">Module</th>{ACTIONS.map((x) => <th key={x} className="th px-1 text-center capitalize">{x}</th>)}</tr></thead>
            <tbody>{mods.map((m) => (
              <tr key={m.key} className="border-t border-slate-100">
                <td className="py-2 pr-2">{m.name}</td>
                {ACTIONS.map((x) => (
                  <td key={x} className="text-center">
                    <input type="checkbox" aria-label={`${m.name} ${x}`} checked={perms.has(`${m.key}.${x}`)} disabled={!editable} onChange={() => toggle(m.key, x)} />
                  </td>))}
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {editable && <p className="mt-3 text-xs text-slate-500">Changes apply immediately and are recorded in the audit log.</p>}
    </Modal>
  );
}

function CloneModal({ source, onClose, onDone }: { source: Role; onClose: () => void; onDone: (r: Role) => void }) {
  const a = useAuth();
  const [name, setName] = useState(`${source.name} (copy)`);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    const key = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40)}_${Date.now().toString(36)}`;
    const { data: r, error } = await supabase.from("roles").insert({
      org_id: a.orgId, key, name: name.trim(), description: source.description, cloned_from: source.id, created_by: a.session?.user.id,
    }).select("id, key, name, description, is_system, is_active").single();
    if (error || !r) { setErr("Could not create role."); setBusy(false); return; }
    const { data: p } = await supabase.from("role_permissions").select("module, action").eq("role_id", source.id);
    if (p?.length) {
      const { error: pe } = await supabase.from("role_permissions").insert(p.map((x) => ({ ...x, role_id: r.id, org_id: a.orgId })));
      if (pe) { setErr("Role created but permissions could not be copied."); setBusy(false); return; }
    }
    onDone(r as Role);
  }
  return (
    <Modal title={`Clone ${source.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div><label className="label" htmlFor="cname">New role name</label><input id="cname" className="input" required value={name} onChange={(e) => setName(e.target.value)} /></div>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? "Cloning…" : "Clone role"}</button></div>
      </form>
    </Modal>
  );
}
