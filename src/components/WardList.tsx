import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { useInterval, useLoad, must } from "../lib/hooks";
import { fmtDateTime } from "../lib/format";
import { Badge, Loadable } from "./ui";

export const riskKind = (r?: string | null) => (r === "high" ? "red" : r === "medium" || r === "low-medium" ? "amber" : r === "low" ? "green" : "slate") as "red" | "amber" | "green" | "slate";

// Admitted patients for the current branch, sorted so the sickest and those with pending results come first.
export default function WardList({ base }: { base: "/nursing" | "/rounds" }) {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.rpc("rounds_list", { _branch: a.branchId })) as any[], [a.branchId]);
  useInterval(() => l.reload(), 60_000);
  return (
    <div className="card">
      <Loadable loading={l.loading} error={l.error} onRetry={l.reload} empty={(l.data ?? []).length === 0} emptyTitle="No patients admitted in this branch">
        <table className="table"><thead><tr><th>Bed</th><th>Patient</th><th>Doctor</th><th>NEWS2</th><th>Pending results</th><th>To act on</th></tr></thead>
          <tbody>{(l.data ?? []).map((r) => (
            <tr key={r.admission_id}><td className="font-semibold">{r.bed ?? "—"}</td>
              <td><Link className="text-blue-700 underline" to={`${base}/${r.admission_id}`}>{r.full_name}</Link><p className="text-xs text-slate-500">{r.uhid} · {r.admission_no}</p></td>
              <td>{r.doctor ?? "—"}</td>
              <td>{r.news2 == null ? <span className="text-sm text-slate-400">No vitals</span> : <><Badge kind={riskKind(r.news2_risk)}>{r.news2} · {r.news2_risk}</Badge><p className="text-xs text-slate-500">{fmtDateTime(r.vitals_at)}</p></>}</td>
              <td>{r.pending_results || "—"}</td>
              <td className="text-sm">{r.verbal_unsigned > 0 && <Badge kind="amber">{r.verbal_unsigned} verbal order(s) to countersign</Badge>} {r.open_consults > 0 && <Badge kind="blue">{r.open_consults} consult(s)</Badge>} {r.status === "discharge_ordered" && <Badge>discharging</Badge>}</td></tr>))}</tbody></table>
      </Loadable>
    </div>
  );
}
