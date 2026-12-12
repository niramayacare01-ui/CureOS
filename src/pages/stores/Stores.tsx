import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { addDays, fmtDate, fmtINR, friendlyError, todayIST, toPaise } from "../../lib/format";
import { Alert, Field, Loadable, Modal, PageHeader, StatusBadge, Tabs } from "../../components/ui";

const CATS = ["consumable", "surgical", "linen", "stationery", "housekeeping", "lab", "other"];

export default function Stores() {
  const a = useAuth(); const [tab, setTab] = useState("stock");
  return <div>
    <PageHeader title="Central stores" subtitle={a.currentBranch?.name} />
    <Tabs value={tab} onChange={setTab} tabs={[{ key: "stock", label: "Stock" }, { key: "indents", label: "Indents" }, { key: "po", label: "Purchase orders" }, { key: "consumption", label: "Department consumption" }, { key: "items", label: "Item master" }]} />
    {tab === "stock" && <Stock />}{tab === "indents" && <Indents />}{tab === "po" && <Pos />}{tab === "consumption" && <Consumption />}{tab === "items" && <Items />}
  </div>;
}

function useItems() { const a = useAuth(); return useLoad(async () => ((await supabase.from("store_items").select("*").eq("org_id", a.orgId!).order("name")).data ?? []) as any[], [a.orgId]); }

function Stock() {
  const a = useAuth(); const items = useItems(); const [adj, setAdj] = useState<any>(null); const [n, setN] = useState(0); const [led, setLed] = useState<any>(null);
  const s = useLoad(async () => { const r = await supabase.from("store_stock").select("item_id, qty").eq("branch_id", a.branchId!); if (r.error) throw r.error; return Object.fromEntries((r.data ?? []).map((x: any) => [x.item_id, Number(x.qty)])); }, [a.branchId, n]);
  const list = (items.data ?? []).filter((i) => i.is_active);
  return <Loadable loading={items.loading || s.loading} error={items.error || s.error} empty={list.length === 0} emptyTitle="Add items in the item master first">
    <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Item</th><th>Category</th><th className="text-right">On hand</th><th className="text-right">Reorder at</th><th className="text-right">Value</th><th /></tr></thead>
      <tbody>{list.map((i) => { const q = s.data?.[i.id] ?? 0; return <tr key={i.id} className={q <= i.reorder_level ? "bg-amber-50" : ""}><td>{i.name}<p className="text-xs text-slate-500">{i.code}</p></td><td>{i.category}</td>
        <td className="text-right font-medium">{q} {i.unit}</td><td className="text-right">{i.reorder_level}</td><td className="text-right">{fmtINR(Math.round(q * i.rate_paise))}</td>
        <td className="space-x-1 text-right"><button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setLed(i)}>Ledger</button>{a.can("inventory", "approve") && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setAdj(i)}>Adjust</button>}</td></tr>; })}</tbody></table>
      <p className="p-3 text-xs text-slate-500">Stock on hand is the sum of an append-only ledger: receipts add, issues to departments subtract. Rows in amber are at or below the reorder level.</p></div>
    {adj && <Adjust item={adj} onClose={() => { setAdj(null); setN(n + 1); }} />}
    {led && <Ledger item={led} onClose={() => setLed(null)} />}
  </Loadable>;
}

function Ledger({ item, onClose }: { item: any; onClose: () => void }) {
  const a = useAuth();
  const d = useLoad(async () => ((await supabase.from("store_ledger").select("id, qty_change, reason, note, at, departments(name)").eq("branch_id", a.branchId!).eq("item_id", item.id).order("at", { ascending: false }).limit(200)).data ?? []) as any[], [item.id]);
  return <Modal title={`Ledger · ${item.name}`} onClose={onClose} wide><Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0}>
    <table className="table"><thead><tr><th>When</th><th>Movement</th><th>Department</th><th className="text-right">Qty</th><th>Note</th></tr></thead>
      <tbody>{(d.data ?? []).map((l) => <tr key={l.id}><td>{fmtDate(l.at)}</td><td>{l.reason}</td><td>{l.departments?.name ?? "—"}</td><td className={`text-right ${l.qty_change < 0 ? "text-red-700" : "text-green-700"}`}>{l.qty_change > 0 ? "+" : ""}{l.qty_change}</td><td className="text-sm text-slate-600">{l.note}</td></tr>)}</tbody></table></Loadable></Modal>;
}

function Adjust({ item, onClose }: { item: any; onClose: () => void }) {
  const a = useAuth(); const [qty, setQty] = useState(""); const [reason, setReason] = useState("adjustment"); const [note, setNote] = useState(""); const [err, setErr] = useState("");
  async function save() { const q = Number(qty); if (!Number.isFinite(q) || q === 0) return setErr("Enter a non-zero quantity (negative to reduce)"); const { error } = await supabase.rpc("store_adjust", { _branch: a.branchId, _item: item.id, _qty: reason === "writeoff" ? -Math.abs(q) : q, _reason: reason, _note: note }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title={`Adjust stock · ${item.name}`} onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <div className="space-y-3"><Field label="Type" htmlFor="ar"><select id="ar" className="input" value={reason} onChange={(e) => setReason(e.target.value)}><option value="adjustment">Physical count correction</option><option value="writeoff">Write-off (damaged / expired)</option></select></Field>
      <Field label="Quantity (+ to add, − to reduce)" htmlFor="aq"><input id="aq" className="input" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
      <Field label="Reason" htmlFor="an"><input id="an" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!note.trim()} onClick={save}>Save</button></div></Modal>;
}

function Indents() {
  const a = useAuth(); const [raise, setRaise] = useState(false); const [open, setOpen] = useState<any>(null); const [n, setN] = useState(0);
  const d = useLoad(async () => { const r = await supabase.from("indents").select("*, departments(name), indent_items(id, qty_requested, qty_approved, qty_issued, store_items(name, unit))").eq("branch_id", a.branchId!).order("requested_at", { ascending: false }).limit(100); if (r.error) throw r.error; return r.data as any[]; }, [a.branchId, n]);
  return <div>{a.can("inventory", "create") && <button className="btn-primary mb-3" onClick={() => setRaise(true)}>Raise indent</button>}
    <Loadable loading={d.loading} error={d.error} onRetry={d.reload} empty={(d.data ?? []).length === 0} emptyTitle="No indents yet">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Indent</th><th>Department</th><th>Items</th><th>Status</th><th>Raised</th><th /></tr></thead>
        <tbody>{(d.data ?? []).map((i) => <tr key={i.id}><td>{i.indent_no}</td><td>{i.departments.name}</td><td className="text-sm">{i.indent_items.map((x: any) => `${x.store_items.name} × ${x.qty_requested}`).join(", ")}</td><td><StatusBadge s={i.status} /></td><td>{fmtDate(i.requested_at)}</td><td><button className="btn-secondary py-1 text-xs" onClick={() => setOpen(i)}>Open</button></td></tr>)}</tbody></table></div></Loadable>
    {raise && <RaiseIndent onClose={() => { setRaise(false); setN(n + 1); }} />}
    {open && <IndentDetail ind={open} onClose={() => { setOpen(null); setN(n + 1); }} />}
  </div>;
}

function RaiseIndent({ onClose }: { onClose: () => void }) {
  const a = useAuth(); const items = useItems(); const [dept, setDept] = useState(""); const [lines, setLines] = useState<{ item_id: string; qty: string }[]>([{ item_id: "", qty: "" }]); const [note, setNote] = useState(""); const [err, setErr] = useState("");
  const depts = useLoad(async () => ((await supabase.from("departments").select("id, name").eq("org_id", a.orgId!).eq("is_active", true).order("name")).data ?? []) as any[], [a.orgId]);
  async function save() { const ls = lines.filter((l) => l.item_id && Number(l.qty) > 0).map((l) => ({ item_id: l.item_id, qty: Number(l.qty) })); const { error } = await supabase.rpc("raise_indent", { _branch: a.branchId, _dept: dept, _items: ls, _note: note }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title="Raise indent" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <Field label="Department" htmlFor="dp"><select id="dp" className="input" value={dept} onChange={(e) => setDept(e.target.value)}><option value="">Choose…</option>{(depts.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    <div className="mt-3 space-y-2">{lines.map((l, i) => <div key={i} className="flex gap-2"><select className="input" aria-label="Item" value={l.item_id} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, item_id: e.target.value } : x))}><option value="">Item…</option>{(items.data ?? []).filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.unit})</option>)}</select>
      <input className="input w-28" aria-label="Quantity" inputMode="decimal" placeholder="Qty" value={l.qty} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} /></div>)}
      <button className="btn-ghost text-sm" onClick={() => setLines([...lines, { item_id: "", qty: "" }])}>+ Add line</button></div>
    <Field label="Note" htmlFor="nt"><input id="nt" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!dept || !lines.some((l) => l.item_id && Number(l.qty) > 0)} onClick={save}>Submit for approval</button></div></Modal>;
}

function IndentDetail({ ind, onClose }: { ind: any; onClose: () => void }) {
  const a = useAuth(); const [q, setQ] = useState<Record<string, string>>({}); const [note, setNote] = useState(""); const [err, setErr] = useState("");
  async function decide(ok: boolean) { const qtys = Object.fromEntries(Object.entries(q).map(([k, v]) => [k, Number(v)])); const { error } = await supabase.rpc("decide_indent", { _indent: ind.id, _approve: ok, _qtys: qtys, _note: note }); if (error) setErr(friendlyError(error)); else onClose(); }
  async function issue() { const qtys = Object.fromEntries(Object.entries(q).map(([k, v]) => [k, Number(v)])); const { error } = await supabase.rpc("issue_indent", { _indent: ind.id, _qtys: qtys }); if (error) setErr(friendlyError(error)); else onClose(); }
  const canDecide = ind.status === "submitted" && a.can("inventory", "approve"); const canIssue = ["approved", "partly_issued"].includes(ind.status) && a.can("inventory", "edit");
  return <Modal title={`Indent ${ind.indent_no} · ${ind.departments.name}`} onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <table className="table"><thead><tr><th>Item</th><th className="text-right">Requested</th><th className="text-right">Approved</th><th className="text-right">Issued</th>{(canDecide || canIssue) && <th>{canDecide ? "Approve qty" : "Issue now"}</th>}</tr></thead>
      <tbody>{ind.indent_items.map((x: any) => <tr key={x.id}><td>{x.store_items.name}</td><td className="text-right">{x.qty_requested}</td><td className="text-right">{x.qty_approved ?? "—"}</td><td className="text-right">{x.qty_issued}</td>
        {(canDecide || canIssue) && <td><input className="input w-24 py-1" inputMode="decimal" aria-label="Quantity" placeholder={String(canDecide ? x.qty_requested : (x.qty_approved ?? 0) - x.qty_issued)} value={q[x.id] ?? ""} onChange={(e) => setQ({ ...q, [x.id]: e.target.value })} /></td>}</tr>)}</tbody></table>
    {ind.decision_note && <p className="mt-2 text-sm text-slate-600">Decision note: {ind.decision_note}</p>}
    {canDecide && <div className="mt-3"><Field label="Note (required to reject)" htmlFor="dn"><input id="dn" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field><div className="mt-3 flex justify-end gap-2"><button className="btn-secondary" onClick={() => decide(false)}>Reject</button><button className="btn-primary" onClick={() => decide(true)}>Approve</button></div></div>}
    {canIssue && <div className="mt-3 flex justify-end"><button className="btn-primary" onClick={issue}>Issue from store</button></div>}
    {!canDecide && !canIssue && <p className="mt-3 text-sm text-slate-500">Raised {fmtDate(ind.requested_at)}. Approvers cannot approve their own indents.</p>}
  </Modal>;
}

function Pos() {
  const a = useAuth(); const [add, setAdd] = useState(false); const [rec, setRec] = useState<any>(null); const [err, setErr] = useState(""); const [n, setN] = useState(0); const items = useItems();
  const d = useLoad(async () => { const r = await supabase.from("store_pos").select("*, suppliers(name)").eq("branch_id", a.branchId!).order("created_at", { ascending: false }).limit(100); if (r.error) throw r.error; return r.data as any[]; }, [a.branchId, n]);
  const nm = (id: string) => (items.data ?? []).find((i) => i.id === id)?.name ?? "item";
  async function approve(po: any, ok: boolean) { setErr(""); const { error } = await supabase.rpc("approve_store_po", { _po: po.id, _approve: ok }); if (error) setErr(friendlyError(error)); else setN(n + 1); }
  return <div>{err && <Alert kind="error">{err}</Alert>}{a.can("inventory", "create") && <button className="btn-primary mb-3" onClick={() => setAdd(true)}>New purchase order</button>}
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No purchase orders yet">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>PO</th><th>Supplier</th><th>Items</th><th className="text-right">Total</th><th>Status</th><th /></tr></thead>
        <tbody>{(d.data ?? []).map((p) => <tr key={p.id}><td>{p.po_no}<p className="text-xs text-slate-500">{fmtDate(p.created_at)}</p></td><td>{p.suppliers.name}</td><td className="text-sm">{p.items.map((x: any) => `${nm(x.item_id)} ${x.received}/${x.qty}`).join(", ")}</td><td className="text-right">{fmtINR(p.total_paise)}</td><td><StatusBadge s={p.status} /></td>
          <td className="space-x-1 whitespace-nowrap">{p.status === "draft" && a.can("inventory", "approve") && <><button className="btn-secondary py-1 text-xs" onClick={() => approve(p, true)}>Approve</button><button className="btn-ghost py-1 text-xs" onClick={() => approve(p, false)}>Cancel</button></>}
            {["approved", "partly_received"].includes(p.status) && a.can("inventory", "edit") && <button className="btn-secondary py-1 text-xs" onClick={() => setRec(p)}>Receive</button>}</td></tr>)}</tbody></table></div></Loadable>
    {add && <NewPo onClose={() => { setAdd(false); setN(n + 1); }} />}
    {rec && <Receive po={rec} name={nm} onClose={() => { setRec(null); setN(n + 1); }} />}
  </div>;
}

function NewPo({ onClose }: { onClose: () => void }) {
  const a = useAuth(); const items = useItems(); const [sup, setSup] = useState(""); const [lines, setLines] = useState([{ item_id: "", qty: "", rate: "" }]); const [err, setErr] = useState("");
  const sups = useLoad(async () => ((await supabase.from("suppliers").select("id, name").eq("org_id", a.orgId!).eq("is_active", true).order("name")).data ?? []) as any[], [a.orgId]);
  async function save() { const ls = lines.filter((l) => l.item_id && Number(l.qty) > 0).map((l) => ({ item_id: l.item_id, qty: Number(l.qty), rate_paise: toPaise(l.rate || "0") })); if (ls.some((l) => !Number.isFinite(l.rate_paise))) return setErr("Check the rates"); const { error } = await supabase.rpc("create_store_po", { _branch: a.branchId, _supplier: sup, _items: ls }); if (error) setErr(friendlyError(error)); else onClose(); }
  const upd = (i: number, k: string, v: string) => setLines(lines.map((x, j) => j === i ? { ...x, [k]: v } : x));
  return <Modal title="New purchase order" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <Field label="Supplier" htmlFor="su"><select id="su" className="input" value={sup} onChange={(e) => setSup(e.target.value)}><option value="">Choose…</option>{(sups.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    <div className="mt-3 space-y-2">{lines.map((l, i) => <div key={i} className="flex gap-2"><select className="input" aria-label="Item" value={l.item_id} onChange={(e) => { const it = (items.data ?? []).find((x) => x.id === e.target.value); setLines(lines.map((x, j) => j === i ? { ...x, item_id: e.target.value, rate: it ? String(it.rate_paise / 100) : x.rate } : x)); }}><option value="">Item…</option>{(items.data ?? []).filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <input className="input w-24" aria-label="Quantity" placeholder="Qty" inputMode="decimal" value={l.qty} onChange={(e) => upd(i, "qty", e.target.value)} /><input className="input w-28" aria-label="Rate" placeholder="Rate ₹" inputMode="decimal" value={l.rate} onChange={(e) => upd(i, "rate", e.target.value)} /></div>)}
      <button className="btn-ghost text-sm" onClick={() => setLines([...lines, { item_id: "", qty: "", rate: "" }])}>+ Add line</button></div>
    <p className="mt-2 text-xs text-slate-500">A purchase order needs approval by someone other than its author before goods can be received.</p>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!sup} onClick={save}>Save draft</button></div></Modal>;
}

function Receive({ po, name, onClose }: { po: any; name: (id: string) => string; onClose: () => void }) {
  const [inv, setInv] = useState(""); const [date, setDate] = useState(todayIST()); const [q, setQ] = useState<Record<string, string>>({}); const [err, setErr] = useState("");
  async function save() { const qtys = Object.fromEntries(Object.entries(q).filter(([, v]) => v).map(([k, v]) => [k, Number(v)])); const { error } = await supabase.rpc("receive_store_po", { _po: po.id, _invoice: inv, _invoice_date: date, _qtys: qtys }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title={`Receive ${po.po_no}`} onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Supplier invoice no." htmlFor="iv"><input id="iv" className="input" value={inv} onChange={(e) => setInv(e.target.value)} /></Field><Field label="Invoice date" htmlFor="id"><input id="id" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
    <table className="table mt-3"><thead><tr><th>Item</th><th className="text-right">Pending</th><th>Received now</th></tr></thead><tbody>{po.items.map((x: any) => <tr key={x.item_id}><td>{name(x.item_id)}</td><td className="text-right">{x.qty - x.received}</td><td><input className="input w-24 py-1" aria-label="Received" inputMode="decimal" value={q[x.item_id] ?? ""} onChange={(e) => setQ({ ...q, [x.item_id]: e.target.value })} /></td></tr>)}</tbody></table>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!inv.trim()} onClick={save}>Post receipt</button></div></Modal>;
}

function Consumption() {
  const a = useAuth(); const [from, setFrom] = useState(addDays(todayIST(), -29)); const [to, setTo] = useState(todayIST());
  const d = useLoad(async () => { const r = await supabase.rpc("dept_consumption", { _branch: a.branchId, _from: from, _to: to }); if (r.error) throw r.error; return r.data as any[]; }, [a.branchId, from, to]);
  const total = (d.data ?? []).reduce((s, r) => s + Number(r.value_paise ?? 0), 0);
  return <div><div className="mb-3 flex flex-wrap items-end gap-3"><Field label="From" htmlFor="cf"><input id="cf" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To" htmlFor="ct"><input id="ct" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No issues to departments in this period">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Department</th><th>Item</th><th className="text-right">Issued</th><th className="text-right">Returned</th><th className="text-right">Net consumed</th><th className="text-right">Value</th><th>Ledger check</th></tr></thead>
        <tbody>{(d.data ?? []).map((r) => <tr key={r.department_id + r.item_id}><td>{r.department}</td><td>{r.item}</td><td className="text-right">{r.issued ?? 0} {r.unit}</td><td className="text-right">{r.returned}</td><td className="text-right font-medium">{r.net}</td><td className="text-right">{fmtINR(r.value_paise ?? 0)}</td>
          <td>{Number(r.issued ?? 0) === Number(r.indent_issued) ? <span className="text-green-700">Matches indents</span> : <span className="text-amber-700">Indents show {r.indent_issued}</span>}</td></tr>)}
          <tr className="font-semibold"><td colSpan={5}>Total value consumed</td><td className="text-right">{fmtINR(total)}</td><td /></tr></tbody></table>
        <p className="p-3 text-xs text-slate-500">Figures come straight from the stock ledger; the check compares each line with the quantities issued against indents.</p></div></Loadable></div>;
}

function Items() {
  const a = useAuth(); const items = useItems(); const [f, setF] = useState({ code: "", name: "", category: "consumable", unit: "nos", reorder: "0", rate: "" }); const [err, setErr] = useState("");
  async function add() { setErr(""); const rate = toPaise(f.rate || "0"); if (!Number.isFinite(rate)) return setErr("Check the rate"); const { error } = await supabase.from("store_items").insert({ org_id: a.orgId, code: f.code.trim().toUpperCase(), name: f.name.trim(), category: f.category, unit: f.unit.trim() || "nos", reorder_level: Number(f.reorder) || 0, rate_paise: rate }); if (error) setErr(friendlyError(error)); else { setF({ ...f, code: "", name: "", rate: "" }); items.reload(); } }
  async function toggle(i: any) { const { error } = await supabase.from("store_items").update({ is_active: !i.is_active }).eq("id", i.id); if (error) setErr(friendlyError(error)); else items.reload(); }
  const can = a.can("inventory", "edit");
  return <Loadable loading={items.loading} error={items.error}>{err && <Alert kind="error">{err}</Alert>}
    {can && <div className="card mb-3 grid gap-2 p-3 sm:grid-cols-7"><input className="input" placeholder="Code" aria-label="Code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /><input className="input sm:col-span-2" placeholder="Name" aria-label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <select className="input" aria-label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATS.map((c) => <option key={c}>{c}</option>)}</select><input className="input" placeholder="Unit" aria-label="Unit" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
      <input className="input" placeholder="Reorder at" aria-label="Reorder level" inputMode="numeric" value={f.reorder} onChange={(e) => setF({ ...f, reorder: e.target.value })} /><div className="flex gap-2"><input className="input" placeholder="Rate ₹" aria-label="Rate" inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /><button className="btn-primary" disabled={!f.code.trim() || !f.name.trim()} onClick={add}>Add</button></div></div>}
    <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Unit</th><th className="text-right">Rate</th><th /></tr></thead>
      <tbody>{(items.data ?? []).map((i) => <tr key={i.id} className={i.is_active ? "" : "opacity-50"}><td className="font-mono text-xs">{i.code}</td><td>{i.name}</td><td>{i.category}</td><td>{i.unit}</td><td className="text-right">{fmtINR(i.rate_paise)}</td><td>{can && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => toggle(i)}>{i.is_active ? "Deactivate" : "Restore"}</button>}</td></tr>)}</tbody></table></div>
  </Loadable>;
}
