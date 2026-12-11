import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { fmtDateTime, fmtINR } from "../../lib/format";
import { Spinner, Alert } from "../../components/ui";

function words(n: number): string {
  const a = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x: number) => (x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? " " + a[x % 10] : ""));
  const three = (x: number) => (x >= 100 ? a[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " + two(x % 100) : "") : two(x));
  if (n === 0) return "Zero";
  const cr = Math.floor(n / 1e7), lk = Math.floor((n % 1e7) / 1e5), th = Math.floor((n % 1e5) / 1000), rest = n % 1000;
  return [cr && three(cr) + " Crore", lk && two(lk) + " Lakh", th && two(th) + " Thousand", rest && three(rest)].filter(Boolean).join(" ");
}
export const rupeesInWords = (paise: number) => `Rupees ${words(Math.floor(paise / 100))}${paise % 100 ? ` and ${words(paise % 100)} Paise` : ""} Only`;

export function BillPrint() {
  const { id = "" } = useParams();
  const [d, setD] = useState<any>(null); const [err, setErr] = useState("");
  useEffect(() => { (async () => {
    const b = await supabase.from("bills").select("*, patients(uhid, full_name, sex, mobile)").eq("id", id).single();
    if (b.error) return setErr(b.error.message);
    const [i, h, p] = await Promise.all([supabase.from("bill_items").select("*").eq("bill_id", id).eq("is_void", false).order("created_at"), supabase.from("print_settings").select("*").eq("branch_id", b.data.branch_id).maybeSingle(), supabase.rpc("bill_paid", { _bill: id })]);
    setD({ b: b.data, items: i.data ?? [], h: h.data, paid: p.data ?? 0 });
  })(); }, [id]);
  async function print() { await supabase.rpc("log_event", { _org: d.b.org_id, _branch: d.b.branch_id, _action: "print", _entity: "bills", _entity_id: id, _summary: `Printed bill ${d.b.bill_no}` }); window.print(); }
  if (err) return <Alert kind="error">{err}</Alert>; if (!d) return <Spinner />;
  const { b, items, h } = d;
  return (
    <div>
      <div className="no-print mb-4 flex gap-2"><Link className="btn-secondary" to={`/billing/${id}`}>Back</Link><button className="btn-primary" onClick={print}>Print</button></div>
      <div className="print-area mx-auto max-w-[190mm] bg-white p-8 text-sm shadow print:shadow-none">
        <div className="border-b-2 border-slate-800 pb-2 text-center"><p className="text-lg font-bold">{h?.title}</p><p className="text-xs">{h?.address} · {h?.phone}</p>{h?.gstin && <p className="text-xs">GSTIN {h.gstin}</p>}<p className="mt-1 font-semibold">{b.bill_type === "pharmacy" ? "PHARMACY INVOICE" : "BILL OF SUPPLY / TAX INVOICE"}</p></div>
        <div className="my-3 grid grid-cols-2 text-xs"><p>Bill no: <strong>{b.bill_no}</strong><br />Date: {fmtDateTime(b.finalised_at)}</p><p className="text-right">{b.patients?.full_name ?? b.buyer_name}<br />{b.patients?.uhid} {b.patients?.mobile ? `· ${b.patients.mobile}` : ""}<br />Category: {b.patient_category}</p></div>
        <table className="w-full text-xs"><thead><tr className="border-b border-slate-400 text-left"><th className="py-1">#</th><th>Description</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Disc.</th><th className="text-right">GST%</th><th className="text-right">GST</th><th className="text-right">Amount</th></tr></thead>
          <tbody>{items.map((i: any, k: number) => <tr key={i.id} className="border-b border-slate-100"><td className="py-1">{k + 1}</td><td>{i.description}</td><td className="text-right">{Number(i.qty)}</td><td className="text-right">{fmtINR(i.unit_price_paise)}</td><td className="text-right">{fmtINR(i.discount_paise)}</td><td className="text-right">{i.gst_rate_bp / 100}</td><td className="text-right">{fmtINR(i.tax_paise)}</td><td className="text-right">{fmtINR(i.net_paise)}</td></tr>)}</tbody></table>
        <div className="ml-auto mt-3 w-64 space-y-1 text-xs"><p className="flex justify-between"><span>Gross</span><span>{fmtINR(b.subtotal_paise)}</span></p><p className="flex justify-between"><span>Discount</span><span>− {fmtINR(b.discount_paise)}</span></p><p className="flex justify-between"><span>GST included</span><span>{fmtINR(b.tax_paise)}</span></p><p className="flex justify-between border-t pt-1 text-sm font-bold"><span>Total</span><span>{fmtINR(b.total_paise)}</span></p><p className="flex justify-between"><span>Paid</span><span>{fmtINR(d.paid)}</span></p></div>
        <p className="mt-3 text-xs italic">{rupeesInWords(b.total_paise)}</p>
        {h?.footer && <p className="mt-8 border-t pt-2 text-center text-[10px] text-slate-500">{h.footer}</p>}
      </div>
    </div>
  );
}
export function ReceiptPrint() {
  const { id = "" } = useParams();
  const [d, setD] = useState<any>(null);
  useEffect(() => { (async () => {
    const p = await supabase.from("payments").select("*, bills(bill_no), patients(uhid, full_name)").eq("id", id).single();
    const h = p.data ? await supabase.from("print_settings").select("*").eq("branch_id", p.data.branch_id).maybeSingle() : { data: null };
    setD({ p: p.data, h: h.data });
  })(); }, [id]);
  if (!d) return <Spinner />; if (!d.p) return <Alert kind="error">Receipt not found.</Alert>;
  const { p, h } = d;
  return (
    <div>
      <div className="no-print mb-4 flex gap-2"><button className="btn-secondary" onClick={() => history.back()}>Back</button><button className="btn-primary" onClick={() => window.print()}>Print</button></div>
      <div className="print-area mx-auto w-[120mm] bg-white p-6 text-sm shadow print:shadow-none">
        <p className="text-center font-bold">{h?.title}</p><p className="text-center text-xs">{h?.address}</p>
        <p className="mt-2 text-center font-semibold">{p.kind === "refund" ? "REFUND VOUCHER" : "RECEIPT"}</p>
        <p className="mt-3 text-xs">No: <strong>{p.receipt_no}</strong> · {fmtDateTime(p.at)}</p>
        <p className="text-xs">Received {p.kind === "refund" ? "by" : "from"}: {p.patients?.full_name ?? "—"} {p.patients?.uhid}</p>
        <p className="text-xs">Against: {p.bills?.bill_no ?? "advance"} · {p.kind} · {p.mode.toUpperCase()} {p.reference ?? ""}</p>
        <p className="mt-3 text-xl font-bold">{fmtINR(p.amount_paise)}</p><p className="text-xs italic">{rupeesInWords(p.amount_paise)}</p>
        <p className="mt-8 text-right text-xs">Cashier</p>
      </div>
    </div>
  );
}
