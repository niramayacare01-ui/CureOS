import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad, must } from "../../lib/hooks";
import { addDays, fmtDateTime, fmtDay, fmtINR, friendlyError, toPaise, todayIST } from "../../lib/format";
import { Alert, Badge, Loadable, PageHeader, StatusBadge, Tabs } from "../../components/ui";
import PatientPicker from "../../components/PatientPicker";

export default function Pharmacy() {
  const a = useAuth();
  const [tab, setTab] = useState("rx");
  const tabs = [{ key: "rx", label: "Prescriptions" }, { key: "otc", label: "Counter sale" }, { key: "stock", label: "Stock" }, { key: "grn", label: "Receive goods" }, { key: "returns", label: "Returns" }, { key: "audit", label: "Stock count" }, { key: "register", label: "H1 / NDPS register" }];
  return (
    <div>
      <PageHeader title="Pharmacy" subtitle={a.currentBranch?.name} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "rx" && <RxQueue />}{tab === "otc" && <Sale />}{tab === "stock" && <Stock />}{tab === "grn" && <Receive />}{tab === "returns" && <Returns />}{tab === "audit" && <Audit />}{tab === "register" && <Register />}
    </div>
  );
}

function SaleDone({ r, onNew }: { r: any; onNew: () => void }) {
  return <Alert kind="success">Sale {r.sale_no} saved. <Link className="underline" to={`/billing/${r.bill_id}`}>Open bill to finalise and take payment</Link> · <button className="underline" onClick={onNew}>Next</button></Alert>;
}

function RxQueue() {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.from("prescriptions").select("id, rx_no, signed_at, dispense_status, patient_id, patients(uhid, full_name), prescription_items(id, drug_id, generic_name, qty, frequency, duration_days, is_active, drugs(strength, form, schedule))").eq("branch_id", a.branchId!).eq("status", "signed").neq("dispense_status", "dispensed").gte("signed_at", addDays(todayIST(), -14)).order("signed_at", { ascending: false }).limit(50)), [a.branchId]);
  const [sel, setSel] = useState<any>(null);
  return (
    <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
      <div className="card"><Loadable loading={l.loading} error={l.error} onRetry={l.reload} empty={(l.data as any[])?.length === 0} emptyTitle="No prescriptions waiting">
        <ul className="divide-y divide-slate-100">{(l.data as any[] ?? []).map((r) => <li key={r.id}><button className={`w-full px-4 py-3 text-left text-sm ${sel?.id === r.id ? "bg-brand-50" : "hover:bg-slate-50"}`} onClick={() => setSel(r)}>
          <p className="font-medium">{r.patients?.full_name} <span className="text-xs text-slate-500">{r.patients?.uhid}</span></p><p className="text-xs text-slate-500">{r.rx_no} · {fmtDateTime(r.signed_at)} <StatusBadge s={r.dispense_status} /></p></button></li>)}</ul>
      </Loadable></div>
      {sel ? <DispenseRx key={sel.id} rx={sel} onDone={() => l.reload()} /> : <p className="text-sm text-slate-500">Choose a prescription.</p>}
    </div>
  );
}

function DispenseRx({ rx, onDone }: { rx: any; onDone: () => void }) {
  const a = useAuth();
  const items = (rx.prescription_items as any[]).filter((i) => i.is_active);
  const prior = useLoad(async () => {
    const r = await supabase.from("dispense_items").select("prescription_item_id, qty, returned_qty").in("prescription_item_id", items.map((i) => i.id));
    const m: Record<string, number> = {}; for (const x of r.data ?? []) m[x.prescription_item_id] = (m[x.prescription_item_id] ?? 0) + x.qty - x.returned_qty; return m;
  }, [rx.id]);
  const stock = useLoad(async () => {
    const r = await supabase.from("stock_on_hand").select("drug_id, qty, expiry_date").eq("branch_id", a.branchId!).in("drug_id", items.map((i) => i.drug_id)).gt("qty", 0).gt("expiry_date", todayIST());
    const m: Record<string, number> = {}; for (const x of r.data ?? []) m[x.drug_id] = (m[x.drug_id] ?? 0) + x.qty; return m;
  }, [rx.id]);
  const [qty, setQty] = useState<Record<string, string>>({}); const [sub, setSub] = useState<Record<string, { drug: any; reason: string } | undefined>>({});
  const [err, setErr] = useState(""); const [done, setDone] = useState<any>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (prior.data) setQty(Object.fromEntries(items.map((i) => [i.id, String(Math.max(0, (i.qty ?? 0) - (prior.data![i.id] ?? 0)))]))); /* eslint-disable-next-line */ }, [prior.data]);
  async function go() {
    setErr(""); setBusy(true);
    const lines = items.filter((i) => Number(qty[i.id]) > 0).map((i) => { const s = sub[i.id]; return { drug_id: s?.drug?.id ?? i.drug_id, qty: Number(qty[i.id]), prescription_item_id: i.id, substituted_from: s?.drug ? i.drug_id : null, substitution_reason: s?.reason ?? null }; });
    if (!lines.length) { setBusy(false); return setErr("Nothing to dispense."); }
    const { data, error } = await supabase.rpc("dispense", { _branch: a.branchId, _kind: "rx", _patient: null, _buyer: null, _rx: rx.id, _items: lines });
    setBusy(false); if (error) setErr(friendlyError(error)); else { setDone(data); onDone(); }
  }
  if (done) return <SaleDone r={done} onNew={() => setDone(null)} />;
  return (
    <div className="card p-4">
      <h2 className="mb-1 font-semibold">{rx.rx_no} · {rx.patients?.full_name}</h2>
      <p className="mb-3 text-xs text-slate-500">Batches are picked first-expiry-first-out automatically. Expired batches are never sold.</p>
      <table className="w-full text-sm"><thead><tr className="text-left text-xs uppercase text-slate-500"><th className="py-1">Medicine</th><th>Prescribed</th><th>Given</th><th>In stock</th><th>Give now</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{items.map((i) => (
          <tr key={i.id}><td className="py-2"><p className="font-medium">{i.generic_name} {i.drugs?.strength}</p><p className="text-xs text-slate-500">{i.frequency} × {i.duration_days}d {i.drugs?.schedule !== "unclassified" && <Badge kind="amber">Sch. {i.drugs?.schedule}</Badge>}</p>
            {sub[i.id] ? <p className="text-xs">Substitute: <strong>{sub[i.id]!.drug?.generic_name ?? "choose…"}</strong> <input className="input mt-1 py-1 text-xs" placeholder="Reason for substitution" value={sub[i.id]!.reason} onChange={(e) => setSub({ ...sub, [i.id]: { ...sub[i.id]!, reason: e.target.value } })} /> {!sub[i.id]!.drug && <SubPicker generic={i.generic_name} onPick={(d) => setSub({ ...sub, [i.id]: { drug: d, reason: sub[i.id]!.reason } })} />}<button className="underline" onClick={() => setSub({ ...sub, [i.id]: undefined })}>cancel</button></p>
              : <button className="text-xs underline" onClick={() => setSub({ ...sub, [i.id]: { drug: null, reason: "" } })}>Substitute brand</button>}</td>
            <td>{i.qty ?? "SOS"}</td><td>{prior.data?.[i.id] ?? 0}</td><td className={(stock.data?.[i.drug_id] ?? 0) < Number(qty[i.id] || 0) ? "font-semibold text-red-700" : ""}>{stock.data?.[i.drug_id] ?? 0}</td>
            <td><input className="input w-20 py-1" inputMode="numeric" value={qty[i.id] ?? ""} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} aria-label={`Quantity ${i.generic_name}`} /></td></tr>))}</tbody></table>
      {err && <div className="mt-3"><Alert kind="error">{err}</Alert></div>}
      <div className="mt-3 flex justify-end"><button className="btn-primary" disabled={busy} onClick={go}>Dispense</button></div>
    </div>
  );
}
function SubPicker({ generic, onPick }: { generic: string; onPick: (d: any) => void }) {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.from("drugs").select("id, generic_name, brand_name, strength").eq("org_id", a.orgId!).eq("is_active", true).ilike("generic_name", generic)), [generic]);
  return <select className="input mt-1 py-1 text-xs" onChange={(e) => { const d = (l.data as any[]).find((x) => x.id === e.target.value); if (d) onPick(d); }} defaultValue=""><option value="">Same generic…</option>{(l.data as any[] ?? []).map((d) => <option key={d.id} value={d.id}>{d.brand_name ?? d.generic_name} {d.strength}</option>)}</select>;
}

function DrugSearch({ onPick, placeholder = "Search medicine" }: { onPick: (d: any) => void; placeholder?: string }) {
  const a = useAuth();
  const [q, setQ] = useState(""); const [res, setRes] = useState<any[]>([]);
  useEffect(() => { const s = q.trim().replace(/[%,()]/g, ""); if (s.length < 2) { setRes([]); return; } const t = setTimeout(async () => { const { data } = await supabase.from("drugs").select("id, generic_name, brand_name, strength, form, schedule").eq("org_id", a.orgId!).eq("is_active", true).or(`generic_name.ilike.%${s}%,brand_name.ilike.%${s}%`).limit(10); setRes(data ?? []); }, 200); return () => clearTimeout(t); }, [q, a.orgId]);
  return <div className="relative"><input className="input" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} aria-label={placeholder} />
    {res.length > 0 && <ul className="absolute z-20 mt-1 w-full rounded-lg border bg-white shadow-lg">{res.map((d) => <li key={d.id}><button className="w-full px-3 py-1.5 text-left text-sm hover:bg-brand-50" onClick={() => { onPick(d); setQ(""); setRes([]); }}>{d.generic_name} {d.strength} <span className="text-xs text-slate-500">{d.brand_name} · {d.form}{d.schedule !== "unclassified" ? ` · Sch. ${d.schedule}` : ""}</span></button></li>)}</ul>}</div>;
}

function Sale() {
  const a = useAuth();
  const [patient, setPatient] = useState<any>(null); const [buyer, setBuyer] = useState(""); const [lines, setLines] = useState<{ drug: any; qty: string }[]>([]);
  const [err, setErr] = useState(""); const [done, setDone] = useState<any>(null);
  async function go() {
    setErr("");
    const { data, error } = await supabase.rpc("dispense", { _branch: a.branchId, _kind: "otc", _patient: patient?.id ?? null, _buyer: patient ? null : buyer, _rx: null, _items: lines.map((l) => ({ drug_id: l.drug.id, qty: Number(l.qty) })) });
    if (error) setErr(friendlyError(error)); else { setDone(data); setLines([]); setPatient(null); setBuyer(""); }
  }
  if (done) return <SaleDone r={done} onNew={() => setDone(null)} />;
  return (
    <div className="card max-w-3xl space-y-4 p-4">
      <p className="text-xs text-slate-500">Schedule H, H1, X and NDPS medicines cannot be sold over the counter; dispense them against a signed prescription.</p>
      <div className="grid gap-3 md:grid-cols-2">{patient ? <p className="text-sm">Patient: <strong>{patient.full_name}</strong> ({patient.uhid}) <button className="underline" onClick={() => setPatient(null)}>change</button></p> : <PatientPicker label="Registered patient (optional)" onSelect={setPatient} />}
        {!patient && <div><label className="label" htmlFor="buyer">Or walk-in buyer name</label><input id="buyer" className="input" value={buyer} onChange={(e) => setBuyer(e.target.value)} /></div>}</div>
      <DrugSearch onPick={(d) => setLines([...lines, { drug: d, qty: "1" }])} placeholder="Add medicine" />
      {lines.length > 0 && <ul className="divide-y divide-slate-100">{lines.map((l, i) => <li key={i} className="flex items-center justify-between py-2 text-sm"><span>{l.drug.generic_name} {l.drug.strength} {l.drug.schedule !== "unclassified" && l.drug.schedule !== "otc" && <Badge kind="red">Sch. {l.drug.schedule}</Badge>}</span><span className="flex gap-2"><input className="input w-20 py-1" inputMode="numeric" value={l.qty} onChange={(e) => setLines(lines.map((x, k) => k === i ? { ...x, qty: e.target.value } : x))} aria-label="Quantity" /><button className="btn-ghost px-2 text-xs" onClick={() => setLines(lines.filter((_, k) => k !== i))}>Remove</button></span></li>)}</ul>}
      {err && <Alert kind="error">{err}</Alert>}
      <div className="flex justify-end"><button className="btn-primary" disabled={!lines.length} onClick={go}>Complete sale</button></div>
    </div>
  );
}

function Stock() {
  const a = useAuth();
  const [q, setQ] = useState(""); const [filter, setFilter] = useState(""); const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null);
  const l = useLoad(async () => {
    const [s, r, br] = await Promise.all([
      supabase.from("stock_on_hand").select("batch_id, drug_id, batch_no, expiry_date, mrp_paise, qty, drugs(generic_name, brand_name, strength, schedule)").eq("branch_id", a.branchId!).gt("qty", 0).order("expiry_date"),
      supabase.from("reorder_levels").select("drug_id, level, reorder_qty").eq("branch_id", a.branchId!).eq("is_active", true),
      supabase.from("branches").select("id, name").eq("org_id", a.orgId!).neq("id", a.branchId!).eq("is_active", true),
    ]);
    if (s.error) throw s.error; return { s: s.data as any[], r: r.data ?? [], br: br.data ?? [] };
  }, [a.branchId]);
  const soon = addDays(todayIST(), 90);
  const totals: Record<string, number> = {}; for (const x of l.data?.s ?? []) if (x.expiry_date > todayIST()) totals[x.drug_id] = (totals[x.drug_id] ?? 0) + x.qty;
  const low = new Set((l.data?.r ?? []).filter((r: any) => (totals[r.drug_id] ?? 0) <= r.level).map((r: any) => r.drug_id));
  const rows = (l.data?.s ?? []).filter((x) => (!q || `${x.drugs?.generic_name} ${x.drugs?.brand_name} ${x.batch_no}`.toLowerCase().includes(q.toLowerCase()))
    && (filter === "" || (filter === "expired" && x.expiry_date <= todayIST()) || (filter === "near" && x.expiry_date > todayIST() && x.expiry_date <= soon) || (filter === "low" && low.has(x.drug_id))));
  async function writeOff() { if (!window.confirm("Write off all expired stock at this branch? This is recorded in the stock ledger.")) return; const { data, error } = await supabase.rpc("write_off_expired", { _branch: a.branchId }); if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setMsg({ k: "success", t: `${data} expired batch(es) written off.` }); l.reload(); } }
  async function transfer(x: any) {
    const to = window.prompt(`Transfer to which branch?\n${(l.data?.br ?? []).map((b: any, i: number) => `${i + 1}. ${b.name}`).join("\n")}\nEnter number:`); const b = (l.data?.br ?? [])[Number(to) - 1]; if (!b) return;
    const n = Number(window.prompt(`Quantity of ${x.drugs?.generic_name} batch ${x.batch_no} (max ${x.qty})`)); if (!n) return;
    const { error } = await supabase.rpc("transfer_stock", { _batch: x.batch_id, _to_branch: b.id, _qty: n }); if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setMsg({ k: "success", t: `Transferred ${n} to ${b.name}.` }); l.reload(); }
  }
  return (
    <div className="card">
      <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
        <input className="input max-w-xs" placeholder="Search medicine or batch" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search stock" />
        <select className="input w-auto" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter"><option value="">All batches</option><option value="near">Expiring in 90 days</option><option value="expired">Expired</option><option value="low">Below reorder level</option></select>
        {a.can("pharmacy", "edit") && <button className="btn-secondary ml-auto" onClick={writeOff}>Write off expired</button>}
      </div>
      {msg && <div className="p-4"><Alert kind={msg.k}>{msg.t}</Alert></div>}
      <Loadable loading={l.loading} error={l.error} onRetry={l.reload} empty={rows.length === 0} emptyTitle="No stock matches">
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50"><tr><th className="th">Medicine</th><th className="th">Batch</th><th className="th">Expiry</th><th className="th text-right">MRP</th><th className="th text-right">Qty</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100">{rows.map((x) => <tr key={x.batch_id}><td className="td">{x.drugs?.generic_name} {x.drugs?.strength} <span className="text-xs text-slate-500">{x.drugs?.brand_name}</span> {low.has(x.drug_id) && <Badge kind="amber">Low</Badge>}</td><td className="td font-mono text-xs">{x.batch_no}</td>
            <td className="td">{fmtDay(x.expiry_date)} {x.expiry_date <= todayIST() ? <Badge kind="red">Expired</Badge> : x.expiry_date <= soon ? <Badge kind="amber">Near expiry</Badge> : null}</td><td className="td text-right">{fmtINR(x.mrp_paise)}</td><td className="td text-right font-semibold">{x.qty}</td>
            <td className="td text-right">{a.can("pharmacy", "edit") && (l.data?.br ?? []).length > 0 && x.expiry_date > todayIST() && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => transfer(x)}>Transfer</button>}</td></tr>)}</tbody></table></div>
      </Loadable>
    </div>
  );
}

type GLine = { drug: any; batch_no: string; expiry_date: string; qty: string; free_qty: string; mrp: string; cost: string };
function Receive() {
  const a = useAuth();
  const sup = useLoad(async () => must(await supabase.from("suppliers").select("id, name").eq("org_id", a.orgId!).eq("is_active", true).order("name")), [a.orgId]);
  const [s, setS] = useState(""); const [inv, setInv] = useState(""); const [invDate, setInvDate] = useState(todayIST()); const [lines, setLines] = useState<GLine[]>([]); const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null);
  const set = (i: number, p: Partial<GLine>) => setLines(lines.map((x, k) => (k === i ? { ...x, ...p } : x)));
  async function go() {
    setMsg(null); if (!s || !inv.trim()) return setMsg({ k: "error", t: "Choose the supplier and enter the invoice number." });
    for (const l of lines) if (!l.batch_no || !l.expiry_date || !Number(l.qty) || !l.mrp) return setMsg({ k: "error", t: `Fill batch, expiry, quantity and MRP for ${l.drug.generic_name}.` });
    const { data, error } = await supabase.rpc("receive_goods", { _branch: a.branchId, _supplier: s, _po: null, _invoice: inv.trim(), _invoice_date: invDate, _items: lines.map((l) => ({ drug_id: l.drug.id, batch_no: l.batch_no, expiry_date: l.expiry_date, qty: Number(l.qty), free_qty: Number(l.free_qty || 0), mrp_paise: toPaise(l.mrp), cost_paise: toPaise(l.cost || "0") })) });
    if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setMsg({ k: "success", t: `Goods received: ${data}. Stock updated.` }); setLines([]); setInv(""); }
  }
  return (
    <div className="card space-y-4 p-4">
      <div className="grid gap-3 md:grid-cols-3">
        <div><label className="label" htmlFor="gs">Supplier</label><select id="gs" className="input" value={s} onChange={(e) => setS(e.target.value)}><option value="">Choose…</option>{(sup.data as any[] ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><p className="mt-1 text-xs text-slate-500">Add suppliers in Masters.</p></div>
        <div><label className="label" htmlFor="gi">Supplier invoice no.</label><input id="gi" className="input" value={inv} onChange={(e) => setInv(e.target.value)} /></div>
        <div><label className="label" htmlFor="gd">Invoice date</label><input id="gd" type="date" className="input" value={invDate} onChange={(e) => setInvDate(e.target.value)} /></div>
      </div>
      <DrugSearch onPick={(d) => setLines([...lines, { drug: d, batch_no: "", expiry_date: "", qty: "", free_qty: "", mrp: "", cost: "" }])} placeholder="Add received medicine" />
      {lines.length > 0 && <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs uppercase text-slate-500"><th>Medicine</th><th>Batch</th><th>Expiry</th><th>Qty</th><th>Free</th><th>MRP/unit ₹</th><th>Cost/unit ₹</th><th /></tr></thead>
        <tbody>{lines.map((l, i) => <tr key={i}><td className="py-1 pr-2">{l.drug.generic_name} {l.drug.strength}</td>
          <td><input className="input py-1" value={l.batch_no} onChange={(e) => set(i, { batch_no: e.target.value })} aria-label="Batch" /></td><td><input type="date" min={addDays(todayIST(), 1)} className="input py-1" value={l.expiry_date} onChange={(e) => set(i, { expiry_date: e.target.value })} aria-label="Expiry" /></td>
          <td><input className="input w-20 py-1" inputMode="numeric" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label="Qty" /></td><td><input className="input w-16 py-1" inputMode="numeric" value={l.free_qty} onChange={(e) => set(i, { free_qty: e.target.value })} aria-label="Free" /></td>
          <td><input className="input w-24 py-1" inputMode="decimal" value={l.mrp} onChange={(e) => set(i, { mrp: e.target.value })} aria-label="MRP" /></td><td><input className="input w-24 py-1" inputMode="decimal" value={l.cost} onChange={(e) => set(i, { cost: e.target.value })} aria-label="Cost" /></td>
          <td><button className="btn-ghost px-2 text-xs" onClick={() => setLines(lines.filter((_, k) => k !== i))}>Remove</button></td></tr>)}</tbody></table></div>}
      {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
      <div className="flex justify-end"><button className="btn-primary" disabled={!lines.length} onClick={go}>Receive into stock</button></div>
    </div>
  );
}

function Returns() {
  const [no, setNo] = useState(""); const [sale, setSale] = useState<any>(null); const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null);
  async function find() {
    setMsg(null); const { data } = await supabase.from("dispenses").select("id, sale_no, at, buyer_name, dispense_items(id, qty, returned_qty, mrp_paise, drugs(generic_name, strength), drug_batches(batch_no))").ilike("sale_no", no.trim()).maybeSingle();
    if (!data) setMsg({ k: "error", t: "Sale not found." }); setSale(data);
  }
  async function ret(i: any) {
    const n = Number(window.prompt(`Return how many of ${i.drugs?.generic_name}? (max ${i.qty - i.returned_qty})`)); if (!n) return;
    const reason = window.prompt("Reason for return?"); if (!reason) return;
    const { data, error } = await supabase.rpc("pharmacy_return", { _item: i.id, _qty: n, _reason: reason });
    if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setMsg({ k: "success", t: `Returned to stock. ${data ? `Credit/refund reference ${data}.` : ""}` }); find(); }
  }
  return (
    <div className="card max-w-3xl space-y-4 p-4">
      <div className="flex gap-2"><input className="input" placeholder="Sale number, e.g. KTH-SALE-000001" value={no} onChange={(e) => setNo(e.target.value)} onKeyDown={(e) => e.key === "Enter" && find()} aria-label="Sale number" /><button className="btn-secondary" onClick={find}>Find</button></div>
      {sale && <ul className="divide-y divide-slate-100">{sale.dispense_items.map((i: any) => <li key={i.id} className="flex items-center justify-between py-2 text-sm"><span>{i.drugs?.generic_name} {i.drugs?.strength} · batch {i.drug_batches?.batch_no} · sold {i.qty}{i.returned_qty ? `, returned ${i.returned_qty}` : ""}</span>{i.qty > i.returned_qty && <button className="btn-ghost px-2 text-xs" onClick={() => ret(i)}>Return</button>}</li>)}</ul>}
      {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
    </div>
  );
}

function Audit() {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.from("stock_audits").select("*").eq("branch_id", a.branchId!).order("created_at", { ascending: false }).limit(10)), [a.branchId]);
  const [cur, setCur] = useState<any>(null); const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null); const [names, setNames] = useState<Record<string, string>>({});
  async function start() {
    const s = await supabase.from("stock_on_hand").select("batch_id, qty, batch_no, drugs(generic_name, strength)").eq("branch_id", a.branchId!).gt("qty", 0);
    const counts = (s.data ?? []).map((x: any) => ({ batch_id: x.batch_id, system_qty: x.qty, counted_qty: x.qty }));
    setNames(Object.fromEntries((s.data ?? []).map((x: any) => [x.batch_id, `${x.drugs?.generic_name} ${x.drugs?.strength} · ${x.batch_no}`])));
    const { data, error } = await supabase.from("stock_audits").insert({ org_id: a.orgId, branch_id: a.branchId, counts }).select().single();
    if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setCur(data); l.reload(); }
  }
  async function open(x: any) { setCur(x); const ids = (x.counts as any[]).map((c) => c.batch_id); const s = await supabase.from("drug_batches").select("id, batch_no, drugs(generic_name, strength)").in("id", ids); setNames(Object.fromEntries((s.data ?? []).map((b: any) => [b.id, `${b.drugs?.generic_name} ${b.drugs?.strength} · ${b.batch_no}`]))); }
  async function save(post: boolean) {
    const { error } = await supabase.from("stock_audits").update({ counts: cur.counts }).eq("id", cur.id); if (error) return setMsg({ k: "error", t: friendlyError(error) });
    if (post) { const r = await supabase.rpc("post_stock_audit", { _audit: cur.id }); if (r.error) return setMsg({ k: "error", t: friendlyError(r.error) }); setMsg({ k: "success", t: `Posted. ${r.data} adjustment(s) written to the ledger.` }); setCur(null); } else setMsg({ k: "success", t: "Counts saved." });
    l.reload();
  }
  return (
    <div className="space-y-4">
      {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
      {cur ? (
        <div className="card p-4"><h2 className="mb-2 font-semibold">Stock count {fmtDateTime(cur.created_at)} <StatusBadge s={cur.status} /></h2>
          <table className="w-full text-sm"><thead><tr className="text-left text-xs uppercase text-slate-500"><th>Batch</th><th className="text-right">System</th><th className="text-right">Counted</th><th className="text-right">Diff</th></tr></thead>
            <tbody>{(cur.counts as any[]).map((c, i) => <tr key={c.batch_id} className="border-t border-slate-100"><td className="py-1">{names[c.batch_id] ?? c.batch_id}</td><td className="text-right">{c.system_qty}</td>
              <td className="text-right">{cur.status === "open" ? <input className="input ml-auto w-20 py-0.5 text-right" inputMode="numeric" value={c.counted_qty} onChange={(e) => setCur({ ...cur, counts: (cur.counts as any[]).map((x, k) => k === i ? { ...x, counted_qty: Number(e.target.value) || 0 } : x) })} aria-label="Counted" /> : c.counted_qty}</td>
              <td className={`text-right ${c.counted_qty - c.system_qty ? "font-semibold text-red-700" : ""}`}>{c.counted_qty - c.system_qty}</td></tr>)}</tbody></table>
          <div className="mt-3 flex justify-end gap-2"><button className="btn-secondary" onClick={() => setCur(null)}>Close</button>{cur.status === "open" && <><button className="btn-secondary" onClick={() => save(false)}>Save counts</button>{a.can("pharmacy", "approve") && <button className="btn-primary" onClick={() => save(true)}>Post adjustments</button>}</>}</div></div>
      ) : (
        <div className="card"><div className="flex justify-between border-b border-slate-200 p-4"><p className="text-sm text-slate-600">Count physical stock and post differences to the ledger.</p>{a.can("pharmacy", "edit") && <button className="btn-primary" onClick={start}>Start a count</button>}</div>
          <Loadable loading={l.loading} error={l.error} empty={(l.data as any[])?.length === 0} emptyTitle="No stock counts yet"><ul className="divide-y divide-slate-100">{(l.data as any[] ?? []).map((x) => <li key={x.id} className="flex justify-between px-4 py-2 text-sm"><span>{fmtDateTime(x.created_at)} · {(x.counts as any[]).length} batches <StatusBadge s={x.status} /></span><button className="underline" onClick={() => open(x)}>Open</button></li>)}</ul></Loadable></div>
      )}
    </div>
  );
}

function Register() {
  const a = useAuth();
  const [reg, setReg] = useState("H1");
  const l = useLoad(async () => must(await supabase.from("controlled_register").select("id, at, qty, patient_name, prescriber, drugs(generic_name, strength), drug_batches(batch_no), prescriptions(rx_no), dispenses(sale_no)").eq("branch_id", a.branchId!).eq("register", reg).order("at", { ascending: false }).limit(200)), [a.branchId, reg]);
  return (
    <div className="card">
      <div className="flex gap-3 border-b border-slate-200 p-4"><select className="input w-auto" value={reg} onChange={(e) => setReg(e.target.value)} aria-label="Register"><option value="H1">Schedule H1 register</option><option value="NDPS">NDPS / Schedule X register</option></select><button className="btn-secondary no-print" onClick={() => window.print()}>Print</button></div>
      <Loadable loading={l.loading} error={l.error} empty={(l.data as any[])?.length === 0} emptyTitle="No entries">
        <table className="w-full text-sm"><thead className="bg-slate-50"><tr><th className="th">Date</th><th className="th">Medicine</th><th className="th">Batch</th><th className="th text-right">Qty</th><th className="th">Patient</th><th className="th">Prescriber</th><th className="th">Rx / sale</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{(l.data as any[] ?? []).map((x) => <tr key={x.id}><td className="td">{fmtDateTime(x.at)}</td><td className="td">{x.drugs?.generic_name} {x.drugs?.strength}</td><td className="td font-mono text-xs">{x.drug_batches?.batch_no}</td><td className="td text-right">{x.qty}</td><td className="td">{x.patient_name}</td><td className="td">{x.prescriber}</td><td className="td text-xs">{x.prescriptions?.rx_no} / {x.dispenses?.sale_no}</td></tr>)}</tbody></table>
      </Loadable>
    </div>
  );
}
