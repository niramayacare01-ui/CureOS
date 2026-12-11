import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDateTime, fmtINR, friendlyError, toPaise } from "../../lib/format";
import { Alert, Modal } from "../../components/ui";

export function useMyShift() {
  const a = useAuth();
  return useLoad(async () => {
    const r = await supabase.from("cashier_shifts").select("*").eq("branch_id", a.branchId!).eq("cashier_id", a.session!.user.id).eq("status", "open").maybeSingle();
    if (r.error) throw r.error; return r.data as any;
  }, [a.branchId]);
}

export default function ShiftBar() {
  const a = useAuth();
  const s = useMyShift();
  const [open, setOpen] = useState(false); const [close, setClose] = useState(false);
  const [amt, setAmt] = useState(""); const [notes, setNotes] = useState(""); const [err, setErr] = useState(""); const [res, setRes] = useState<any>(null);
  const totals = useLoad(async () => {
    if (!s.data) return null;
    const r = await supabase.from("payments").select("mode, kind, amount_paise").eq("shift_id", s.data.id);
    const by: Record<string, number> = {};
    for (const p of r.data ?? []) by[p.mode] = (by[p.mode] ?? 0) + (p.kind === "refund" ? -p.amount_paise : p.amount_paise);
    return by;
  }, [s.data?.id]);
  async function doOpen() { setErr(""); const { error } = await supabase.rpc("open_shift", { _branch: a.branchId, _float: toPaise(amt || "0") }); if (error) setErr(friendlyError(error)); else { setOpen(false); setAmt(""); s.reload(); } }
  async function doClose() { setErr(""); if (amt === "") return setErr("Count the cash in the drawer and enter it."); const { data, error } = await supabase.rpc("close_shift", { _shift: s.data.id, _counted: toPaise(amt), _notes: notes || null }); if (error) setErr(friendlyError(error)); else { setRes(data); s.reload(); } }
  if (s.loading) return null;
  return (
    <div className="card mb-4 flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
      {s.data ? (<>
        <span>Cash shift open since {fmtDateTime(s.data.opened_at)} · float {fmtINR(s.data.opening_float_paise)} {totals.data && Object.entries(totals.data).map(([m, v]) => <span key={m} className="ml-2 text-slate-600">{m.toUpperCase()} {fmtINR(v)}</span>)}</span>
        <button className="btn-secondary px-3 py-1" onClick={() => { setClose(true); setAmt(""); setRes(null); }}>Close shift</button>
      </>) : (<>
        <span className="text-amber-800">No open cash shift. Open one to take payments.</span>
        <button className="btn-primary px-3 py-1" onClick={() => { setOpen(true); setAmt(""); }}>Open shift</button>
      </>)}
      {open && <Modal title="Open cash shift" onClose={() => setOpen(false)}><div className="space-y-3"><label className="label" htmlFor="fl">Opening float (₹)</label><input id="fl" className="input" inputMode="decimal" autoFocus value={amt} onChange={(e) => setAmt(e.target.value)} />{err && <Alert kind="error">{err}</Alert>}<button className="btn-primary w-full" onClick={doOpen}>Open shift</button></div></Modal>}
      {close && <Modal title="Close cash shift" onClose={() => setClose(false)}>{res ? (
        <div className="space-y-2 text-sm"><p>Expected cash: <strong>{fmtINR(res.expected)}</strong></p><p>Counted: <strong>{fmtINR(res.counted)}</strong></p><p>Variance: <strong className={res.variance === 0 ? "text-green-700" : "text-red-700"}>{fmtINR(res.variance)}</strong></p><p>UPI/card/bank: {fmtINR(res.noncash)}</p><button className="btn-primary mt-2 w-full" onClick={() => setClose(false)}>Done</button></div>
      ) : (<div className="space-y-3"><label className="label" htmlFor="cc">Cash counted in drawer (₹)</label><input id="cc" className="input" inputMode="decimal" autoFocus value={amt} onChange={(e) => setAmt(e.target.value)} /><label className="label" htmlFor="cn">Notes</label><input id="cn" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />{err && <Alert kind="error">{err}</Alert>}<button className="btn-primary w-full" onClick={doClose}>Close and reconcile</button></div>)}</Modal>}
    </div>
  );
}
