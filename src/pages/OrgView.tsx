// Direct URL access to an organisation. Row-level security decides what is visible:
// editing the URL to another hospital's id shows "not found".
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { fmtDate } from "../lib/format";
import { EmptyState, ErrorState, PageHeader, Spinner } from "../components/ui";

export default function OrgView() {
  const { orgId } = useParams();
  const [state, setState] = useState<"loading" | "missing" | "error" | "ok">("loading");
  const [org, setOrg] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  useEffect(() => {
    (async () => {
      setState("loading");
      const { data, error } = await supabase.from("organisations").select("*").eq("id", orgId!).maybeSingle();
      if (error && error.code !== "22P02") return setState("error");
      if (!data) return setState("missing");
      const b = await supabase.from("branches").select("id, name, code, city, bed_count").eq("org_id", orgId!).order("name");
      setOrg(data); setBranches(b.data ?? []); setState("ok");
    })();
  }, [orgId]);
  if (state === "loading") return <Spinner />;
  if (state === "error") return <ErrorState message="Could not load this organisation." />;
  if (state === "missing") return <div className="card"><EmptyState title="Organisation not found">It doesn't exist or you don't have access to it.</EmptyState></div>;
  return (
    <div>
      <PageHeader title={org.name} subtitle={`${org.city ?? ""}${org.state ? ", " + org.state : ""} · Created ${fmtDate(org.created_at)}`} />
      <div className="card overflow-x-auto">
        <table className="w-full"><thead className="bg-slate-50"><tr><th className="th">Branch</th><th className="th">Code</th><th className="th">City</th><th className="th">Beds</th></tr></thead>
          <tbody>{branches.map((b) => <tr key={b.id} className="border-t border-slate-100"><td className="td">{b.name}</td><td className="td">{b.code}</td><td className="td">{b.city ?? "—"}</td><td className="td">{b.bed_count ?? "—"}</td></tr>)}</tbody></table>
      </div>
    </div>
  );
}
