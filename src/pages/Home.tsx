import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { MODULES } from "../lib/modules";
import { EmptyState, PageHeader, Spinner } from "../components/ui";

// Each role gets its own home: only the modules that role can open.
export default function Home() {
  const a = useAuth();

  if (!a.currentBranch) {
    return (
      <div>
        <PageHeader title={`Welcome${a.profile?.full_name ? ", " + a.profile.full_name : ""}`} />
        {a.isPlatformAdmin ? (
          <div className="card p-6">
            <p className="text-slate-700">You are a platform super admin. You are not a member of any hospital.</p>
            <div className="mt-4 flex gap-2">
              <Link to="/platform" className="btn-secondary">View organisations</Link>
              <Link to="/platform/onboard" className="btn-primary">Onboard a hospital</Link>
            </div>
          </div>
        ) : (
          <div className="card"><EmptyState title="You don't have access to any hospital yet">Ask your administrator to add you to a branch.</EmptyState></div>
        )}
      </div>
    );
  }
  if (a.permsLoading) return <Spinner />;

  const mods = MODULES.filter((m) => a.can(m.key));
  const roleLabel = a.isOrgAdmin ? "Organisation admin" : a.roleNames.join(" · ");
  return (
    <div>
      <PageHeader title={`Welcome${a.profile?.full_name ? ", " + a.profile.full_name.split(" ")[0] : ""}`}
        subtitle={`${roleLabel || "No role assigned"} · ${a.currentBranch.name}, ${a.currentOrg?.name ?? ""}`} />
      {a.currentOrg?.is_demo && <p className="mb-4 inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">Demo hospital — invented data only</p>}
      {mods.length === 0 ? (
        <div className="card"><EmptyState title="No modules yet">You have no role at this branch. Ask your administrator to assign one.</EmptyState></div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {mods.map((m) => (
            <li key={m.key + (m.path ?? "")}>
              <Link to={m.path ?? `/m/${m.key}`} className="card block h-full p-4 transition hover:border-brand-600">
                <p className="font-medium text-slate-900">{m.name}</p>
                <p className="mt-1 text-sm text-slate-500">{m.blurb}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
