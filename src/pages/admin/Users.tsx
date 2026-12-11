import { useEffect, useState, type FormEvent } from "react";
import { supabase, callFunction } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { fmtDate } from "../../lib/format";
import { Alert, CopyLink, EmptyState, ErrorState, Modal, PageHeader, Pagination, Spinner } from "../../components/ui";

const PAGE = 20;
type Row = { id: string; user_id: string; branch_id: string | null; is_org_admin: boolean; is_active: boolean; created_at: string; profiles: { full_name: string; email: string } | null };

export default function Users() {
  const a = useAuth();
  const orgBranches = a.branches.filter((b) => b.org_id === a.orgId);
  const [q, setQ] = useState("");
  const [branchF, setBranchF] = useState("all");
  const [statusF, setStatusF] = useState("active");
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState("");
  const [invite, setInvite] = useState(false);
  const [link, setLink] = useState<{ email: string; link: string } | null>(null);
  const [userRoles, setUserRoles] = useState<Record<string, string[]>>({});
  const [rolesFor, setRolesFor] = useState<Row | null>(null);

  async function load() {
    if (!a.orgId) return;
    setRows(null); setErr("");
    const term = q.trim().replace(/[%,()]/g, "");
    let query = supabase.from("memberships")
      .select("id, user_id, branch_id, is_org_admin, is_active, created_at, profiles!inner(full_name, email)", { count: "exact" })
      .eq("org_id", a.orgId);
    if (term) query = query.or(`full_name.ilike.%${term}%,email.ilike.%${term}%`, { referencedTable: "profiles" });
    if (branchF === "org") query = query.is("branch_id", null);
    else if (branchF !== "all") query = query.eq("branch_id", branchF);
    if (statusF !== "all") query = query.eq("is_active", statusF === "active");
    const { data, error, count } = await query.order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) return setErr("Could not load users.");
    const list = data as unknown as Row[];
    setRows(list); setTotal(count ?? 0);
    const ids = [...new Set(list.map((r) => r.user_id))];
    if (ids.length) {
      const { data: ur } = await supabase.from("user_roles").select("user_id, roles(name)").eq("org_id", a.orgId).eq("is_active", true).in("user_id", ids);
      const map: Record<string, string[]> = {};
      ((ur ?? []) as unknown as { user_id: string; roles: { name: string } | null }[]).forEach((x) => { (map[x.user_id] ??= []).push(x.roles?.name ?? ""); });
      setUserRoles(map);
    }
  }
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [q, branchF, statusF, page, a.orgId]);

  async function toggleActive(r: Row) {
    if (r.user_id === a.session?.user.id) return;
    const { error } = await supabase.from("memberships").update({ is_active: !r.is_active }).eq("id", r.id);
    if (error) setErr("Could not update access."); else load();
  }
  async function reissue(r: Row) {
    try {
      const res = await callFunction("admin-users", { action: "new_set_password_link", org_id: a.orgId, user_id: r.user_id });
      setLink({ email: r.profiles?.email ?? "", link: res.set_password_link });
    } catch (e) { setErr((e as Error).message); }
  }

  const branchName = (id: string | null) => id ? orgBranches.find((b) => b.id === id)?.name ?? "—" : "All branches";

  return (
    <div>
      <PageHeader title="Users" subtitle={`People with access to ${a.currentOrg?.name ?? "this organisation"}`} actions={a.isOrgAdmin ? <button className="btn-primary" onClick={() => setInvite(true)}>Invite user</button> : undefined} />
      <div className="card">
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <input className="input max-w-xs" placeholder="Search name or email" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Search" />
          <select className="input w-auto" value={branchF} onChange={(e) => { setBranchF(e.target.value); setPage(0); }} aria-label="Branch filter">
            <option value="all">Any access</option><option value="org">All-branch access</option>
            {orgBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select className="input w-auto" value={statusF} onChange={(e) => { setStatusF(e.target.value); setPage(0); }} aria-label="Status filter">
            <option value="active">Active</option><option value="inactive">Deactivated</option><option value="all">All</option>
          </select>
        </div>
        {err && <ErrorState message={err} onRetry={load} />}
        {!err && (!rows ? <Spinner /> : rows.length === 0 ? <EmptyState title="No users match">Invite someone or change the filters.</EmptyState> : (
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">Name</th><th className="th">Access</th><th className="th">Roles</th><th className="th">Added</th><th className="th">Status</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="td"><p className="font-medium">{r.profiles?.full_name || "—"}</p><p className="text-xs text-slate-500">{r.profiles?.email}</p></td>
                <td className="td">{branchName(r.branch_id)}</td>
                <td className="td">{[r.is_org_admin ? "Org admin" : "", ...(userRoles[r.user_id] ?? [])].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i).join(", ") || <span className="text-amber-700">No role</span>}</td>
                <td className="td">{fmtDate(r.created_at)}</td>
                <td className="td">{r.is_active ? "Active" : "Deactivated"}</td>
                <td className="td whitespace-nowrap text-right">
                  {a.isOrgAdmin && <button className="btn-ghost px-2 py-1" onClick={() => setRolesFor(r)}>Roles</button>}
                  {a.isOrgAdmin && <button className="btn-ghost px-2 py-1" onClick={() => reissue(r)}>New set-password link</button>}
                  {a.isOrgAdmin && r.user_id !== a.session?.user.id && <button className="btn-ghost px-2 py-1" onClick={() => toggleActive(r)}>{r.is_active ? "Deactivate" : "Reactivate"}</button>}
                </td>
              </tr>))}</tbody>
          </table></div>
        ))}
        {rows && rows.length > 0 && <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />}
      </div>
      {invite && <InviteModal onClose={() => setInvite(false)} onDone={(email, l) => { setInvite(false); load(); if (l) setLink({ email, link: l }); }} />}
      {rolesFor && <UserRolesModal member={rolesFor} onClose={() => { setRolesFor(null); load(); }} />}
      {link && <Modal title="Set-password link" onClose={() => setLink(null)}>
        <p className="mb-3 text-sm text-slate-700">Send this one-time link to <strong>{link.email}</strong>. It works once and expires in 1 hour.</p>
        <CopyLink link={link.link} />
      </Modal>}
    </div>
  );
}

function InviteModal({ onClose, onDone }: { onClose: () => void; onDone: (email: string, link: string | null) => void }) {
  const a = useAuth();
  const orgBranches = a.branches.filter((b) => b.org_id === a.orgId);
  const [form, setForm] = useState({ full_name: "", email: "", branch_id: a.branchId ?? "", is_org_admin: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [existing, setExisting] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = await callFunction("admin-users", { action: "invite_member", org_id: a.orgId, ...form, branch_id: form.branch_id || null });
      if (!r.set_password_link) { setExisting(true); setBusy(false); return; }
      onDone(form.email, r.set_password_link);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  if (existing) return <Modal title="Access added" onClose={() => onDone(form.email, null)}><Alert kind="success">{form.email} already has a CureOS account and can now sign in to this hospital.</Alert></Modal>;
  return (
    <Modal title="Invite user" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div><label className="label" htmlFor="iname">Full name</label><input id="iname" className="input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></div>
        <div><label className="label" htmlFor="iemail">Email *</label><input id="iemail" className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
        <div><label className="label" htmlFor="ibranch">Branch access</label>
          <select id="ibranch" className="input" value={form.branch_id} onChange={(e) => setForm({ ...form, branch_id: e.target.value })}>
            <option value="">All branches</option>{orgBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_org_admin} onChange={(e) => setForm({ ...form, is_org_admin: e.target.checked })} /> Organisation admin</label>
        <p className="text-xs text-slate-500">After inviting, use Roles on the user's row to give them a role such as doctor or front desk.</p>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? "Inviting…" : "Invite"}</button></div>
      </form>
    </Modal>
  );
}

type UR = { id: string; role_id: string; branch_id: string | null; is_active: boolean; roles: { name: string } | null };
function UserRolesModal({ member, onClose }: { member: Row; onClose: () => void }) {
  const a = useAuth();
  const orgBranches = a.branches.filter((b) => b.org_id === a.orgId);
  const [list, setList] = useState<UR[] | null>(null);
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([]);
  const [roleId, setRoleId] = useState("");
  const [branchId, setBranchId] = useState(member.branch_id ?? "");
  const [err, setErr] = useState("");
  async function load() {
    const [u, r] = await Promise.all([
      supabase.from("user_roles").select("id, role_id, branch_id, is_active, roles(name)").eq("org_id", a.orgId).eq("user_id", member.user_id).order("created_at"),
      supabase.from("roles").select("id, name").eq("org_id", a.orgId).eq("is_active", true).order("name"),
    ]);
    if (u.error || r.error) return setErr("Could not load roles.");
    setList(u.data as unknown as UR[]); setRoles(r.data as { id: string; name: string }[]);
  }
  useEffect(() => { load(); }, []);
  async function add(e: FormEvent) {
    e.preventDefault(); setErr("");
    if (!roleId) return setErr("Choose a role.");
    const existing = list?.find((x) => x.role_id === roleId && (x.branch_id ?? "") === branchId);
    const { error } = existing
      ? await supabase.from("user_roles").update({ is_active: true }).eq("id", existing.id)
      : await supabase.from("user_roles").insert({ user_id: member.user_id, org_id: a.orgId, role_id: roleId, branch_id: branchId || null });
    if (error) setErr("Could not add that role."); else { setRoleId(""); load(); }
  }
  async function setActive(x: UR, v: boolean) {
    const { error } = await supabase.from("user_roles").update({ is_active: v }).eq("id", x.id);
    if (error) setErr("Could not change that role."); else load();
  }
  const bName = (id: string | null) => id ? orgBranches.find((b) => b.id === id)?.name ?? "—" : "All branches";
  return (
    <Modal title={`Roles for ${member.profiles?.full_name || member.profiles?.email}`} onClose={onClose}>
      {!list ? <Spinner /> : list.length === 0 ? <p className="mb-4 text-sm text-slate-500">No roles yet.</p> : (
        <ul className="mb-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
          {list.map((x) => (
            <li key={x.id} className="flex items-center justify-between px-3 py-2 text-sm">
              <span className={x.is_active ? "" : "text-slate-400 line-through"}>{x.roles?.name} · {bName(x.branch_id)}</span>
              <button className="btn-ghost px-2 py-1" onClick={() => setActive(x, !x.is_active)}>{x.is_active ? "Remove" : "Restore"}</button>
            </li>))}
        </ul>
      )}
      <form onSubmit={add} className="space-y-3">
        <div><label className="label" htmlFor="ur-role">Add role</label>
          <select id="ur-role" className="input" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            <option value="">Choose a role…</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select></div>
        <div><label className="label" htmlFor="ur-branch">Where</label>
          <select id="ur-branch" className="input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {!member.branch_id && <option value="">All branches</option>}
            {orgBranches.filter((b) => !member.branch_id || b.id === member.branch_id).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select></div>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Done</button><button className="btn-primary">Add role</button></div>
      </form>
    </Modal>
  );
}
