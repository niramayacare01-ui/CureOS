import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDateTime, fmtINR, friendlyError, toPaise } from "../../lib/format";
import { Alert, Badge, Loadable, Modal, PageHeader, StatusBadge } from "../../components/ui";
import PatientBanner from "../../components/PatientBanner";
import { useMyShift } from "./Shift";

export default function BillDetail() {
  const { id = "" } = useParams();
  const a = useAuth();
  const shift = useMyShift();
  const [msg, setMsg] = useState<{ k: "error" | "success" | "warn"; t: string } | null>(null);
  const b = useLoad(async () => {
    const [bill, items, disc, pays, cns, paid] = await Promise.all([
      supabase.from("bills").select("*, patients(id, uhid, full_name)").eq("id", id).single(),
      supabase.from("bill_items").select("*").eq("bill_id", id).order("created_at"),
      supabase.from("bill_discounts").select("*").eq("bill_id", id).order("requested_at"),
      supabase.from("payments").select("*").eq("bill_id", id).order("at"),
      supabase.from("credit_notes").select("*").eq("bill_id", id).order("at"),
      supabase.rpc("bill_paid", { _bill: id }),
    ]);
    if (bill.error) throw bill.error;
    return { bill: bill.data as any, items: (items.data ?? []) as any[], disc: (disc.data ?? []) as any[], pays: (pays.data ?? []) as any[], cns: (cns.data ?? []) as any[], paid: (paid.data as number) ?? 0 };
  }, [id]);
  const [addQ, setAddQ] = useState(""); const [svc, setSvc] = useState<any[]>([]); const [qty, setQty] = useState("1");
  const [pay, setPay] = useState<null | "payment" | "deposit" | "refund">(null); const [discOpen, setDiscOpen] = useState(false); const [cnOpen, setCnOpen] = useState(false);
  useEffect(() => {
    const s = addQ.trim().replace(/[%,()]/g, ""); if (s.length < 2) { setSvc([]); return; }
    const t = setTimeout(async () => { const { data } = await supabase.from("services").select("id, code, name, kind").eq("org_id", a.orgId!).eq("is_active", true).neq("kind", "pharmacy").or(`name.ilike.%${s}%,code.ilike.%${s}%`).limit(10); setSvc(data ?? []); }, 200);
    return () => clearTimeout(t);
  }, [addQ, a.orgId]);
  async function run(p: PromiseLike<{ error: any; data?: any }>, ok: (d: any) => string) { setMsg(null); const { error, data } = await p; if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setMsg({ k: "success", t: ok(data) }); b.reload(); } }
  const d = b.data;
  if (b.error) return <Alert kind="error">{b.error}</Alert>;
  if (!d) return <p className="text-sm text-slate-500">Loading…</p>;
  const bill = d.bill; const open = bill.status === "open";
  const live = d.items.filter((i) => !i.is_void);
  const gross = live.reduce((s, i) => s + Number(i.gross_paise), 0);
  const appr = d.disc.filter((x) => x.status === "approved").reduce((s, x) => s + Number(x.amount_paise), 0);
  const cn = d.cns.reduce((s, x) => s + Number(x.amount_paise), 0);
  const due = open ? null : bill.total_paise - cn - d.paid;
  return (
    <div>
      <PageHeader title={bill.bill_no ? `Bill ${bill.bill_no}` : "Open bill"} subtitle={`${bill.bill_type.toUpperCase()} · ${bill.patient_category} · created ${fmtDateTime(bill.created_at)}`} actions={<>
        <Link className="btn-secondary" to="/billing">All bills</Link>
        {!open && <Link className="btn-secondary" to={`/billing/${id}/print`}>Print bill</Link>}
        {open && a.can("billing", "edit") && <button className="btn-primary" onClick={() => { if (window.confirm("Finalise this bill? Lines can no longer be changed; corrections need a credit note.")) run(supabase.rpc("finalise_bill", { _bill: id }), (n) => `Finalised as ${n}.`); }}>Finalise bill</button>}
      </>} />
      {bill.patients ? <PatientBanner patientId={bill.patients.id} compact /> : <p className="mb-4 text-sm">Buyer: <strong>{bill.buyer_name}</strong></p>}
      {msg && <div className="mb-4"><Alert kind={msg.k}>{msg.t}</Alert></div>}
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <section className="card">
          <table className="w-full text-sm"><thead className="bg-slate-50"><tr><th className="th">Item</th><th className="th text-right">Qty</th><th className="th text-right">Rate</th><th className="th text-right">GST</th><th className="th text-right">{open ? "Amount" : "Net"}</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">{d.items.length === 0 ? <tr><td className="td text-slate-400" colSpan={6}>No charges yet</td></tr> : d.items.map((i) => (
              <tr key={i.id} className={i.is_void ? "text-slate-400 line-through" : ""}><td className="td">{i.description} <span className="text-xs text-slate-500">{i.source}</span>{i.void_reason && <p className="text-xs no-underline">Void: {i.void_reason}</p>}</td>
                <td className="td text-right">{Number(i.qty)}</td><td className="td text-right">{fmtINR(i.unit_price_paise)}</td><td className="td text-right">{i.gst_rate_bp / 100}%{i.tax_inclusive ? " incl." : ""}</td>
                <td className="td text-right">{fmtINR(open ? i.gross_paise : i.net_paise)}</td>
                <td className="td text-right">{open && !i.is_void && a.can("billing", "edit") && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => { const r = window.prompt("Reason for removing this charge?"); if (r) run(supabase.rpc("void_bill_item", { _item: i.id, _reason: r }), () => "Charge removed."); }}>Remove</button>}</td></tr>))}</tbody></table>
          {open && a.can("billing", "create") && (
            <div className="relative flex gap-2 border-t border-slate-200 p-3">
              <input className="input" placeholder="Add service, procedure or package" value={addQ} onChange={(e) => setAddQ(e.target.value)} aria-label="Add service" />
              <input className="input w-20" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Quantity" />
              {svc.length > 0 && <ul className="absolute left-3 top-full z-20 mt-1 w-2/3 rounded-lg border bg-white shadow-lg">{svc.map((s) => <li key={s.id}><button className="w-full px-3 py-1.5 text-left text-sm hover:bg-brand-50" onClick={() => { setAddQ(""); setSvc([]); run(supabase.rpc("bill_add_service", { _bill: id, _service: s.id, _qty: Number(qty) || 1 }), (x) => x ? `Added ${s.name}.` : `${s.name} has no tariff for this category.`); }}>{s.name} <span className="text-xs text-slate-500">{s.code} · {s.kind}</span></button></li>)}</ul>}
            </div>)}
        </section>
        <aside className="space-y-4">
          <div className="card space-y-1 p-4 text-sm">
            <Row l="Gross" v={fmtINR(open ? gross : bill.subtotal_paise)} />
            <Row l="Discount" v={`− ${fmtINR(open ? appr : bill.discount_paise)}`} />
            {!open && <Row l="GST (in net)" v={fmtINR(bill.tax_paise)} />}
            <Row l={open ? "Estimated total" : "Total"} v={fmtINR(open ? gross - appr : bill.total_paise)} strong />
            {cn > 0 && <Row l="Credit notes" v={`− ${fmtINR(cn)}`} />}
            <Row l="Paid / deposits" v={fmtINR(d.paid)} />
            {due !== null && <Row l={due >= 0 ? "Balance due" : "Excess paid"} v={fmtINR(Math.abs(due))} strong />}
            {open && <p className="pt-1 text-xs text-slate-500">GST is worked out line by line when the bill is finalised.</p>}
          </div>
          <div className="card space-y-2 p-4">
            {!shift.data && <p className="text-xs text-amber-800">Open a cash shift on the Billing page to take payments.</p>}
            {shift.data && <>
              {!open && due! > 0 && <button className="btn-primary w-full" onClick={() => setPay("payment")}>Take payment</button>}
              {open && <button className="btn-secondary w-full" onClick={() => setPay("deposit")}>Take advance / deposit</button>}
              {d.paid > 0 && a.can("billing", "edit") && <button className="btn-ghost w-full" onClick={() => setPay("refund")}>Refund</button>}
            </>}
            {open && a.can("billing", "edit") && <button className="btn-ghost w-full" onClick={() => setDiscOpen(true)}>Discount</button>}
            {!open && a.can("billing", "edit") && <button className="btn-ghost w-full" onClick={() => setCnOpen(true)}>Credit note</button>}
          </div>
          {d.disc.length > 0 && <div className="card p-4 text-sm"><h3 className="mb-2 font-semibold">Discounts</h3><ul className="space-y-2">{d.disc.map((x) => <li key={x.id}>{fmtINR(x.amount_paise)} · {x.reason} <StatusBadge s={x.status} />
            {x.status === "pending" && a.can("billing", "approve") && x.requested_by !== a.session?.user.id && <span className="ml-2"><button className="underline" onClick={() => run(supabase.rpc("decide_discount", { _id: x.id, _approve: true }), () => "Discount approved.")}>Approve</button> · <button className="underline" onClick={() => run(supabase.rpc("decide_discount", { _id: x.id, _approve: false }), () => "Discount rejected.")}>Reject</button></span>}</li>)}</ul></div>}
          {d.pays.length > 0 && <div className="card p-4 text-sm"><h3 className="mb-2 font-semibold">Receipts</h3><ul className="space-y-1">{d.pays.map((p) => <li key={p.id} className="flex justify-between"><span>{p.receipt_no} · {p.kind} · {p.mode.toUpperCase()}{p.reference ? ` (${p.reference})` : ""}</span><span><span className={p.kind === "refund" ? "text-red-700" : ""}>{p.kind === "refund" ? "−" : ""}{fmtINR(p.amount_paise)}</span> <Link className="ml-1 text-xs underline" to={`/billing/receipt/${p.id}`}>Print</Link></span></li>)}</ul></div>}
          {d.cns.length > 0 && <div className="card p-4 text-sm"><h3 className="mb-2 font-semibold">Credit notes</h3><ul>{d.cns.map((c) => <li key={c.id}>{c.cn_no} · {fmtINR(c.amount_paise)} · {c.reason}</li>)}</ul></div>}
        </aside>
      </div>
      {pay && <PayModal kind={pay} bill={bill} suggested={pay === "payment" ? Math.max(0, due ?? 0) : 0} onClose={() => setPay(null)} onDone={(r) => { setPay(null); setMsg({ k: "success", t: `Receipt ${r} saved.` }); b.reload(); shift.reload(); }} />}
      {discOpen && <Amount title="Request discount" label="Discount (₹)" onClose={() => setDiscOpen(false)} go={async (amt, reason) => { const { data, error } = await supabase.rpc("request_discount", { _bill: id, _amount: amt, _reason: reason }); if (error) return friendlyError(error); setDiscOpen(false); setMsg({ k: data === "approved" ? "success" : "warn", t: data === "approved" ? "Discount applied (within your limit)." : "Discount is above your limit and has been sent for approval." }); b.reload(); return null; }} />}
      {cnOpen && <Amount title="Issue credit note" label="Credit amount (₹)" onClose={() => setCnOpen(false)} go={async (amt, reason) => { const { data, error } = await supabase.rpc("issue_credit_note", { _bill: id, _amount: amt, _reason: reason }); if (error) return friendlyError(error); setCnOpen(false); setMsg({ k: "success", t: `Credit note ${data} issued.` }); b.reload(); return null; }} />}
    </div>
  );
}
const Row = ({ l, v, strong }: { l: string; v: string; strong?: boolean }) => <div className={`flex justify-between ${strong ? "border-t border-slate-200 pt-1 font-semibold" : ""}`}><span className="text-slate-600">{l}</span><span>{v}</span></div>;

function PayModal({ kind, bill, suggested, onClose, onDone }: { kind: string; bill: any; suggested: number; onClose: () => void; onDone: (r: string) => void }) {
  const a = useAuth();
  const [amt, setAmt] = useState(suggested ? String(suggested / 100) : ""); const [mode, setMode] = useState("cash"); const [ref, setRef] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function go() {
    setErr(""); const p = toPaise(amt); if (!p) return setErr("Enter an amount.");
    if (mode !== "cash" && !ref.trim()) return setErr("Enter the UPI / card / bank reference.");
    setBusy(true); const { data, error } = await supabase.rpc("record_payment", { _branch: a.branchId, _bill: bill.id, _patient: bill.patient_id, _kind: kind, _mode: mode, _amount: p, _reference: ref || null }); setBusy(false);
    if (error) setErr(friendlyError(error)); else onDone(data as string);
  }
  return (
    <Modal title={kind === "refund" ? "Refund" : kind === "deposit" ? "Advance / deposit" : "Take payment"} onClose={onClose}>
      <div className="space-y-3">
        <div><label className="label" htmlFor="pa">Amount (₹)</label><input id="pa" className="input text-lg" inputMode="decimal" autoFocus value={amt} onChange={(e) => setAmt(e.target.value)} /></div>
        <div className="flex gap-2" role="radiogroup" aria-label="Mode">{["cash", "upi", "card", "bank"].map((m) => <button key={m} role="radio" aria-checked={mode === m} className={`flex-1 rounded-lg border px-3 py-2 text-sm ${mode === m ? "border-brand-600 bg-brand-50 font-semibold" : "border-slate-200"}`} onClick={() => setMode(m)}>{m.toUpperCase()}</button>)}</div>
        {mode !== "cash" && <div><label className="label" htmlFor="pr">Reference / UTR</label><input id="pr" className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></div>}
        {err && <Alert kind="error">{err}</Alert>}
        <button className="btn-primary w-full" disabled={busy} onClick={go}>Save {kind}</button>
        <p className="text-xs text-slate-500">Recording only. No card or UPI gateway is connected yet.</p>
      </div>
    </Modal>
  );
}
function Amount({ title, label, onClose, go }: { title: string; label: string; onClose: () => void; go: (paise: number, reason: string) => Promise<string | null> }) {
  const [amt, setAmt] = useState(""); const [reason, setReason] = useState(""); const [err, setErr] = useState("");
  return (
    <Modal title={title} onClose={onClose}><div className="space-y-3">
      <div><label className="label" htmlFor="am">{label}</label><input id="am" className="input" inputMode="decimal" autoFocus value={amt} onChange={(e) => setAmt(e.target.value)} /></div>
      <div><label className="label" htmlFor="ar">Reason *</label><input id="ar" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {err && <Alert kind="error">{err}</Alert>}
      <button className="btn-primary w-full" onClick={async () => { const p = toPaise(amt); if (!p) return setErr("Enter an amount."); if (reason.trim().length < 3) return setErr("Give a reason."); const e = await go(p, reason.trim()); if (e) setErr(e); }}>Submit</button>
    </div></Modal>
  );
}
export { Badge };
