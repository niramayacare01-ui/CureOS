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
    setRows(data as unknown as Row[]); setTotal(count ?? 0);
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
      <PageHeader title="Users" subtitle={`People with access to ${a.currentOrg?.name ?? "this organisation"}`} actions={<button className="btn-primary" onClick={() => setInvite(true)}>Invite user</button>} />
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
            <thead className="bg-slate-50"><tr><th className="th">Name</th><th className="th">Access</th><th className="th">Admin</th><th className="th">Added</th><th className="th">Status</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="td"><p className="font-medium">{r.profiles?.full_name || "—"}</p><p className="text-xs text-slate-500">{r.profiles?.email}</p></td>
                <td className="td">{branchName(r.branch_id)}</td>
                <td className="td">{r.is_org_admin ? "Org admin" : "—"}</td>
                <td className="td">{fmtDate(r.created_at)}</td>
                <td className="td">{r.is_active ? "Active" : "Deactivated"}</td>
                <td className="td whitespace-nowrap text-right">
                  <button className="btn-ghost px-2 py-1" onClick={() => reissue(r)}>New set-password link</button>
                  {r.user_id !== a.session?.user.id && <button className="btn-ghost px-2 py-1" onClick={() => toggleActive(r)}>{r.is_active ? "Deactivate" : "Reactivate"}</button>}
                </td>
              </tr>))}</tbody>
          </table></div>
        ))}
        {rows && rows.length > 0 && <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />}
      </div>
      {invite && <InviteModal onClose={() => setInvite(false)} onDone={(email, l) => { setInvite(false); load(); if (l) setLink({ email, link: l }); }} />}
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
        <p className="text-xs text-slate-500">Detailed roles (doctor, nurse, billing…) arrive with the roles and permissions stage.</p>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? "Inviting…" : "Invite"}</button></div>
      </form>
    </Modal>
  );
}
