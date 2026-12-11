import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad, must } from "../../lib/hooks";
import { friendlyError } from "../../lib/format";
import { Alert, Loadable, PageHeader } from "../../components/ui";

export default function Displays() {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.from("queue_displays").select("*").eq("branch_id", a.branchId!).eq("is_active", true).order("created_at")), [a.branchId]);
  const [label, setLabel] = useState(""); const [err, setErr] = useState("");
  async function add() {
    if (!label.trim()) return;
    const { error } = await supabase.from("queue_displays").insert({ org_id: a.orgId, branch_id: a.branchId, label: label.trim() });
    if (error) setErr(friendlyError(error)); else { setLabel(""); l.reload(); }
  }
  const url = (id: string) => `${window.location.origin}/display/${id}`;
  return (
    <div className="max-w-3xl">
      <PageHeader title="Waiting-room screens" subtitle="Open a screen link on the TV. It shows token numbers only, never patient names, and needs no login." />
      <div className="card">
        <Loadable loading={l.loading} error={l.error} empty={(l.data as any[])?.length === 0} emptyTitle="No screens yet">
          <ul className="divide-y divide-slate-100">{(l.data as any[] ?? []).map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span className="font-medium">{d.label}</span>
              <span className="flex gap-2"><a className="btn-secondary px-2 py-1 text-xs" href={url(d.id)} target="_blank" rel="noreferrer">Open screen</a><button className="btn-ghost px-2 py-1 text-xs" onClick={() => navigator.clipboard.writeText(url(d.id))}>Copy link</button></span>
            </li>))}</ul>
        </Loadable>
        {a.can("appointments", "create") && <div className="flex gap-2 border-t border-slate-200 p-4"><input className="input" placeholder="Screen name, e.g. Ground floor OPD" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Screen name" /><button className="btn-primary" onClick={add}>Add screen</button></div>}
        {err && <div className="p-4"><Alert kind="error">{err}</Alert></div>}
      </div>
    </div>
  );
}
