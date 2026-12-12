import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth, useIdleTimeout } from "../lib/auth";
import { MODULES } from "../lib/modules";

export default function AppShell() {
  const a = useAuth();
  const nav = useNavigate();
  useIdleTimeout(!!a.session);

  const link = ({ isActive }: { isActive: boolean }) =>
    `block rounded-lg px-3 py-2 text-sm ${isActive ? "bg-brand-50 font-medium text-brand-800" : "text-slate-700 hover:bg-slate-100"}`;
  const branchesByOrg = a.orgs.map((o) => ({ org: o, branches: a.branches.filter((b) => b.org_id === o.id) }));

  return (
    <div className="flex min-h-screen flex-col">
      <header className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="text-lg font-bold text-brand-800">CureOS</span>
          <span className="hidden text-sm text-slate-400 sm:inline">Hospital OS</span>
        </div>
        <div className="flex items-center gap-3">
          {a.branches.length > 1 ? (
            <label className="flex items-center gap-2 text-sm">
              <span className="sr-only">Branch</span>
              <select className="input w-auto py-1.5" value={a.branchId ?? ""} onChange={(e) => { a.setBranch(e.target.value); nav("/"); }}>
                {branchesByOrg.map(({ org, branches }) => (
                  <optgroup key={org.id} label={org.name}>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
          ) : a.currentBranch ? (
            <span className="text-sm text-slate-600">{a.currentOrg?.name} · {a.currentBranch.name}</span>
          ) : null}
          <span className="hidden text-sm text-slate-600 md:inline">{a.profile?.full_name || a.profile?.email}</span>
          <button className="btn-secondary py-1.5" onClick={async () => { await a.signOut(); nav("/login"); }}>Sign out</button>
        </div>
      </header>
      <div className="flex flex-1 flex-col md:flex-row">
        <nav className="no-print border-b border-slate-200 bg-white p-3 md:w-56 md:border-b-0 md:border-r" aria-label="Main">
          <NavLink to="/" end className={link}>Home</NavLink>
          {a.can("registration") && <NavLink to="/patients/new" className={link}>+ Register patient</NavLink>}
          {a.branchId && <NavLink to="/report-incident" className={link}>⚠ Report incident</NavLink>}
          {MODULES.filter((m) => m.key !== "audit" && a.can(m.key)).length > 0 && (<>
            <p className="mt-4 px-3 text-xs font-semibold uppercase text-slate-400">Modules</p>
            {MODULES.filter((m) => m.key !== "audit" && a.can(m.key)).map((m) => <NavLink key={m.key + (m.path ?? "")} to={m.path ?? `/m/${m.key}`} className={link}>{m.name}</NavLink>)}
          </>)}
          {(a.can("admin") || a.can("audit")) && (<>
            <p className="mt-4 px-3 text-xs font-semibold uppercase text-slate-400">Organisation</p>
            {a.can("admin") && <NavLink to="/admin/users" className={link}>Users</NavLink>}
            {a.can("admin") && <NavLink to="/admin/masters" className={link}>Masters & settings</NavLink>}
            {a.can("admin") && <NavLink to="/admin/roles" className={link}>Roles & permissions</NavLink>}
            {a.isOrgAdmin && <NavLink to="/admin/branches" className={link}>Branches & departments</NavLink>}
            {a.can("audit") && <NavLink to="/admin/audit" className={link}>Audit log</NavLink>}
          </>)}
          {a.isPlatformAdmin && (<>
            <p className="mt-4 px-3 text-xs font-semibold uppercase text-slate-400">Platform</p>
            <NavLink to="/platform" end className={link}>Organisations</NavLink>
            <NavLink to="/platform/onboard" className={link}>Onboard hospital</NavLink>
          </>)}
        </nav>
        <main className="flex-1 p-4 md:p-8"><Outlet /></main>
      </div>
    </div>
  );
}
