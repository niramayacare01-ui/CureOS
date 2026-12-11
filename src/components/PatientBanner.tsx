import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { ageOf } from "../lib/format";
import { Badge } from "./ui";

type P = { id: string; uhid: string; full_name: string; sex: string; dob: string | null; mobile: string | null; category: string; is_unknown: boolean };
type Allergy = { substance: string; severity: string; reaction: string | null };

export default function PatientBanner({ patientId, compact, onLoaded }: { patientId: string; compact?: boolean; onLoaded?: (p: P, allergies: Allergy[]) => void }) {
  const [p, setP] = useState<P | null>(null);
  const [al, setAl] = useState<Allergy[]>([]);
  const [alerts, setAlerts] = useState<number>(0);
  useEffect(() => {
    let live = true;
    (async () => {
      const ids = ((await supabase.rpc("patient_history_ids", { _patient: patientId })).data as string[] | null) ?? [patientId];
      const [pr, ar, cr] = await Promise.all([
        supabase.from("patients").select("id, uhid, full_name, sex, dob, mobile, category, is_unknown").eq("id", patientId).maybeSingle(),
        supabase.from("patient_allergies").select("substance, severity, reaction").in("patient_id", ids).eq("is_active", true),
        supabase.from("lab_critical_alerts").select("id", { count: "exact", head: true }).eq("patient_id", patientId).is("acknowledged_at", null),
      ]);
      if (!live) return;
      setP(pr.data as P); setAl((ar.data ?? []) as Allergy[]); setAlerts(cr.count ?? 0);
      if (pr.data) onLoaded?.(pr.data as P, (ar.data ?? []) as Allergy[]);
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);
  if (!p) return <div className="card mb-4 p-4 text-sm text-slate-500">Loading patient…</div>;
  return (
    <div className={`card mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 ${compact ? "p-3" : "p-4"}`} aria-label="Patient banner">
      <div>
        <Link to={`/patients/${p.id}`} className="text-lg font-semibold text-slate-900 hover:underline">{p.full_name}</Link>
        <p className="text-sm text-slate-600">{p.uhid} · {p.sex === "male" ? "M" : p.sex === "female" ? "F" : p.sex} / {ageOf(p.dob)} · {p.mobile ?? "no mobile"} · <span className="capitalize">{p.category}</span></p>
      </div>
      <div className="flex flex-wrap gap-2">
        {al.length === 0 ? <Badge kind="green">No known allergies</Badge> :
          al.map((x, i) => <Badge key={i} kind="red">Allergy: {x.substance}{x.severity === "severe" ? " (severe)" : ""}</Badge>)}
        {p.is_unknown && <Badge kind="amber">Unknown patient (emergency)</Badge>}
        {alerts > 0 && <Badge kind="red">{alerts} unacknowledged critical result{alerts > 1 ? "s" : ""}</Badge>}
      </div>
    </div>
  );
}
