import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { EmptyState, ErrorState, PageHeader, Spinner } from "../components/ui";

type Dept = { id: string; name: string; kind: string };

export default function Home() {
  const a = useAuth();
  const [depts, setDepts] = useState<Dept[] | null>(null);
  const [err, setErr] = useState("");

  async function load() {
    if (!a.branchId) return;
    setErr(""); setDepts(null);
    const { data, error } = await supabase.from("departments").select("id, name, kind")
      .eq("branch_id", a.branchId).eq("is_active", true).order("name");
    if (error) setErr("Could not load departments."); else setDepts(data as Dept[]);
  }
  useEffect(() => { load(); }, [a.branchId]);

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

  return (
    <div>
      <PageHeader title={a.currentBranch.name} subtitle={`${a.currentOrg?.name ?? ""}${a.currentBranch.city ? " · " + a.currentBranch.city : ""}`} />
      {a.currentOrg?.is_demo && <p className="mb-4 inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">Demo hospital — invented data only</p>}
      <div className="card">
        <div className="border-b border-slate-200 px-4 py-3 font-medium">Departments</div>
        {err ? <ErrorState message={err} onRetry={load} /> : !depts ? <Spinner /> : depts.length === 0 ? (
          <EmptyState title="No departments yet">{a.isOrgAdmin ? <Link className="text-brand-700 underline" to="/admin/branches">Add departments</Link> : "Your administrator can add them."}</EmptyState>
        ) : (
          <ul className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {depts.map((d) => (
              <li key={d.id} className="rounded-lg border border-slate-200 p-3">
                <p className="font-medium">{d.name}</p>
                <p className="text-xs capitalize text-slate-500">{d.kind}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="mt-6 text-sm text-slate-500">Patient registration, appointments, OPD and billing modules arrive in the next build stages.</p>
    </div>
  );
}
