import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useInterval } from "../../lib/hooks";

type Row = { label: string; doctor: string; room: string | null; now_serving: number | null; waiting: number[] | null };
// Public waiting-room screen: token numbers only
export default function PublicDisplay() {
  const { id = "" } = useParams();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState(false);
  const [clock, setClock] = useState("");
  async function load() {
    const { data, error } = await supabase.rpc("queue_display", { _display: id });
    if (error) setErr(true); else { setErr(false); setRows(data as Row[]); }
    setClock(new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }));
  }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);
  useInterval(load, 8000);
  return (
    <div className="min-h-screen bg-slate-900 p-8 text-white">
      <div className="mb-8 flex items-center justify-between"><h1 className="text-3xl font-bold">{rows?.[0]?.label ?? "OPD"}</h1><span className="text-3xl tabular-nums">{clock}</span></div>
      {err ? <p className="text-2xl text-red-300">Screen unavailable. Check the link.</p> : !rows ? <p className="text-2xl">Loading…</p> : rows.length === 0 ? <p className="text-2xl">No doctors on this screen.</p> : (
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((r, i) => (
            <div key={i} className="rounded-2xl bg-slate-800 p-6">
              <p className="text-xl font-semibold">{r.doctor}</p><p className="text-slate-400">{r.room ?? ""}</p>
              <p className="mt-4 text-sm uppercase tracking-wide text-slate-400">Now serving</p>
              <p className="text-7xl font-bold text-emerald-400">{r.now_serving ?? "—"}</p>
              <p className="mt-4 text-sm uppercase tracking-wide text-slate-400">Next</p>
              <p className="text-3xl font-semibold">{(r.waiting ?? []).slice(0, 6).join("  ") || "—"}</p>
            </div>))}
        </div>)}
    </div>
  );
}
