import { useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDate, fmtDateTime, fmtDay, friendlyError, todayIST } from "../../lib/format";
import { Alert, Badge, Field, Loadable, Modal, PageHeader, StatusBadge, Tabs } from "../../components/ui";

const DIETS: Record<string, string> = { normal: "Normal", soft: "Soft", liquid: "Liquid", clear_liquid: "Clear liquid", diabetic: "Diabetic", renal: "Renal", low_salt: "Low salt", high_protein: "High protein", nil_by_mouth: "Nil by mouth", ryles_tube: "Ryle's tube feed" };

export default function Support() {
  const a = useAuth();
  const tabs = [a.can("inventory") && { key: "assets", label: "Biomedical assets" }, a.can("support") && { key: "cssd", label: "CSSD" }, a.can("support") && { key: "hk", label: "Housekeeping" },
    a.can("support") && { key: "linen", label: "Linen" }, (a.can("support") || a.can("ipd")) && { key: "diet", label: "Diet" }, a.can("support") && { key: "bmw", label: "Biomedical waste" }].filter(Boolean) as { key: string; label: string }[];
  const [tab, setTab] = useState(tabs[0]?.key ?? "assets");
  return <div><PageHeader title="Support services" subtitle={a.currentBranch?.name} />
    <Tabs value={tab} onChange={setTab} tabs={tabs} />
    {tab === "assets" && <Assets />}{tab === "cssd" && <Cssd />}{tab === "hk" && <Housekeeping />}{tab === "linen" && <Linen />}{tab === "diet" && <Diet />}{tab === "bmw" && <Waste />}
  </div>;
}

function dueBadge(d: string | null) {
  if (!d) return <span className="text-slate-400">—</span>;
  const days = Math.round((new Date(d).getTime() - new Date(todayIST()).getTime()) / 86400000);
  return <span className="whitespace-nowrap">{fmtDay(d)} {days < 0 ? <Badge kind="red">overdue {-days} d</Badge> : days <= 15 ? <Badge kind="amber">in {days} d</Badge> : null}</span>;
}

function Assets() {
  const a = useAuth(); const [n, setN] = useState(0); const [ev, setEv] = useState<any>(null); const [add, setAdd] = useState(false);
  const d = useLoad(async () => { const r = await supabase.from("assets").select("*, departments(name)").eq("branch_id", a.branchId!).order("tag"); if (r.error) throw r.error; return r.data as any[]; }, [a.branchId, n]);
  const today = todayIST(); const soon = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
  const alerts = (d.data ?? []).filter((x) => x.status !== "condemned" && ((x.next_maintenance_due && x.next_maintenance_due <= soon) || (x.next_calibration_due && x.next_calibration_due <= soon)));
  return <Loadable loading={d.loading} error={d.error} onRetry={d.reload}>
    {alerts.length > 0 && <Alert kind="warn"><b>{alerts.length} asset{alerts.length > 1 ? "s" : ""}</b> due or overdue for maintenance or calibration in the next 15 days: {alerts.map((x) => x.name + " (" + x.tag + ")").join(", ")}.</Alert>}
    <div className="my-3">{a.can("inventory", "create") && <button className="btn-primary" onClick={() => setAdd(true)}>Add asset</button>}</div>
    <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Tag</th><th>Asset</th><th>Status</th><th>Maintenance due</th><th>Calibration due</th><th>AMC / warranty</th><th /></tr></thead>
      <tbody>{(d.data ?? []).map((x) => <tr key={x.id} className={x.status === "condemned" ? "opacity-50" : ""}><td className="font-mono text-xs">{x.tag}</td><td>{x.name}<p className="text-xs text-slate-500">{[x.make, x.model, x.serial_no].filter(Boolean).join(" · ")}{x.departments ? ` · ${x.departments.name}` : ""}</p></td>
        <td><StatusBadge s={x.status} /></td><td>{dueBadge(x.next_maintenance_due)}</td><td>{dueBadge(x.next_calibration_due)}</td><td className="text-sm">{x.amc_until ? `AMC ${fmtDay(x.amc_until)}` : x.warranty_until ? `Warranty ${fmtDay(x.warranty_until)}` : "—"}</td>
        <td>{a.can("inventory", "edit") && x.status !== "condemned" && <button className="btn-secondary py-1 text-xs" onClick={() => setEv(x)}>Log service</button>}</td></tr>)}</tbody></table>
      <p className="p-3 text-xs text-slate-500">Logging a maintenance or calibration visit moves the next due date forward by the asset's interval. Today: {fmtDay(today)}.</p></div>
    {ev && <AssetEvent asset={ev} onClose={() => { setEv(null); setN(n + 1); }} />}
    {add && <AddAsset onClose={() => { setAdd(false); setN(n + 1); }} />}
  </Loadable>;
}

function AddAsset({ onClose }: { onClose: () => void }) {
  const a = useAuth(); const [err, setErr] = useState("");
  const [f, setF] = useState({ tag: "", name: "", make: "", model: "", serial: "", vendor: "", me: "90", ce: "365", md: "", cd: "", amc: "" });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save() { const { error } = await supabase.from("assets").insert({ org_id: a.orgId, branch_id: a.branchId, tag: f.tag.trim(), name: f.name.trim(), make: f.make || null, model: f.model || null, serial_no: f.serial || null, vendor: f.vendor || null, maintenance_every_days: Number(f.me) || null, calibration_every_days: Number(f.ce) || null, next_maintenance_due: f.md || null, next_calibration_due: f.cd || null, amc_until: f.amc || null }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title="Add biomedical asset" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Asset tag" htmlFor="t"><input id="t" className="input" value={f.tag} onChange={set("tag")} /></Field><div className="sm:col-span-2"><Field label="Name" htmlFor="n"><input id="n" className="input" value={f.name} onChange={set("name")} /></Field></div>
      <Field label="Make" htmlFor="mk"><input id="mk" className="input" value={f.make} onChange={set("make")} /></Field><Field label="Model" htmlFor="md2"><input id="md2" className="input" value={f.model} onChange={set("model")} /></Field><Field label="Serial no." htmlFor="sn"><input id="sn" className="input" value={f.serial} onChange={set("serial")} /></Field>
      <Field label="Maintenance every (days)" htmlFor="me"><input id="me" className="input" inputMode="numeric" value={f.me} onChange={set("me")} /></Field><Field label="Next maintenance" htmlFor="nm"><input id="nm" type="date" className="input" value={f.md} onChange={set("md")} /></Field><Field label="Vendor" htmlFor="vd"><input id="vd" className="input" value={f.vendor} onChange={set("vendor")} /></Field>
      <Field label="Calibration every (days)" htmlFor="ce"><input id="ce" className="input" inputMode="numeric" value={f.ce} onChange={set("ce")} /></Field><Field label="Next calibration" htmlFor="nc"><input id="nc" type="date" className="input" value={f.cd} onChange={set("cd")} /></Field><Field label="AMC until" htmlFor="am"><input id="am" type="date" className="input" value={f.amc} onChange={set("amc")} /></Field></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.tag.trim() || !f.name.trim()} onClick={save}>Save</button></div></Modal>;
}

function AssetEvent({ asset, onClose }: { asset: any; onClose: () => void }) {
  const [f, setF] = useState({ kind: "maintenance", on: todayIST(), vendor: asset.vendor ?? "", result: "", cert: "", note: "" }); const [err, setErr] = useState("");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const h = useLoad(async () => ((await supabase.from("asset_events").select("*").eq("asset_id", asset.id).order("done_on", { ascending: false }).limit(20)).data ?? []) as any[], [asset.id]);
  async function save() { const { error } = await supabase.rpc("record_asset_event", { _asset: asset.id, _kind: f.kind, _on: f.on, _vendor: f.vendor, _result: f.result, _cert: f.cert, _note: f.note }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title={`${asset.name} (${asset.tag})`} onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <div className="grid gap-3 sm:grid-cols-3"><Field label="Type" htmlFor="k"><select id="k" className="input" value={f.kind} onChange={set("kind")}><option value="maintenance">Preventive maintenance</option><option value="calibration">Calibration</option><option value="breakdown">Breakdown</option><option value="repair">Repaired, back in use</option><option value="condemned">Condemned</option></select></Field>
      <Field label="Date" htmlFor="o"><input id="o" type="date" className="input" value={f.on} onChange={set("on")} /></Field><Field label="Done by" htmlFor="v"><input id="v" className="input" value={f.vendor} onChange={set("vendor")} /></Field>
      <Field label="Result" htmlFor="r"><input id="r" className="input" value={f.result} onChange={set("result")} /></Field>{f.kind === "calibration" && <Field label="Certificate no." htmlFor="c"><input id="c" className="input" value={f.cert} onChange={set("cert")} /></Field>}<Field label="Note" htmlFor="nt"><input id="nt" className="input" value={f.note} onChange={set("note")} /></Field></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Close</button><button className="btn-primary" onClick={save}>Save</button></div>
    <h3 className="mt-4 font-medium">History</h3><Loadable loading={h.loading} error={h.error} empty={(h.data ?? []).length === 0} emptyTitle="No service history yet"><ul className="text-sm">{(h.data ?? []).map((e) => <li key={e.id} className="border-b border-slate-100 py-1">{fmtDay(e.done_on)} · {e.kind}{e.result ? ` · ${e.result}` : ""}{e.certificate_no ? ` · cert ${e.certificate_no}` : ""}{e.by_vendor ? ` · ${e.by_vendor}` : ""}</li>)}</ul></Loadable></Modal>;
}

function Cssd() {
  const a = useAuth(); const [n, setN] = useState(0); const [f, setF] = useState({ st: "Autoclave 1", method: "steam", load: "" }); const [fin, setFin] = useState<any>(null); const [err, setErr] = useState("");
  const d = useLoad(async () => ((await supabase.from("cssd_cycles").select("*").eq("branch_id", a.branchId!).order("started_at", { ascending: false }).limit(100)).data ?? []) as any[], [a.branchId, n]);
  async function start() { setErr(""); const { error } = await supabase.rpc("cssd_start", { _branch: a.branchId, _sterilizer: f.st, _method: f.method, _load: f.load }); if (error) setErr(friendlyError(error)); else { setF({ ...f, load: "" }); setN(n + 1); } }
  return <div>{err && <Alert kind="error">{err}</Alert>}
    {a.can("support", "create") && <div className="card mb-3 flex flex-wrap items-end gap-2 p-3"><Field label="Sterilizer" htmlFor="s"><input id="s" className="input" value={f.st} onChange={(e) => setF({ ...f, st: e.target.value })} /></Field>
      <Field label="Method" htmlFor="m"><select id="m" className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="steam">Steam</option><option value="eto">ETO</option><option value="plasma">Plasma</option><option value="dry_heat">Dry heat</option></select></Field>
      <div className="min-w-[16rem] flex-1"><Field label="Load (sets / items)" htmlFor="l"><input id="l" className="input" value={f.load} onChange={(e) => setF({ ...f, load: e.target.value })} /></Field></div><button className="btn-primary" disabled={!f.load.trim()} onClick={start}>Start cycle</button></div>}
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No sterilisation cycles yet">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Cycle</th><th>Sterilizer</th><th>Load</th><th>Parameters</th><th>Indicators</th><th>Status</th><th /></tr></thead>
        <tbody>{(d.data ?? []).map((c) => <tr key={c.id}><td>{c.cycle_no}<p className="text-xs text-slate-500">{fmtDateTime(c.started_at)}</p></td><td>{c.sterilizer} · {c.method}</td><td className="text-sm">{c.load_items}</td>
          <td className="text-sm">{c.temperature_c ? `${c.temperature_c} °C` : ""}{c.pressure ? ` · ${c.pressure}` : ""}{c.exposure_min ? ` · ${c.exposure_min} min` : ""}</td><td className="text-sm">{c.chemical_indicator ? `CI ${c.chemical_indicator}` : ""}{c.biological_indicator ? ` · BI ${c.biological_indicator}` : ""}</td>
          <td>{c.status === "failed" ? <Badge kind="red">failed: do not use</Badge> : c.status === "released" ? <Badge kind="green">released</Badge> : <Badge kind="amber">running</Badge>}</td>
          <td>{c.status === "running" && a.can("support", "edit") && <button className="btn-secondary py-1 text-xs" onClick={() => setFin(c)}>Finish</button>}</td></tr>)}</tbody></table>
        <p className="p-3 text-xs text-slate-500">A load is released only when the chemical indicator passes and the biological indicator has not failed. Failed loads must be reprocessed.</p></div></Loadable>
    {fin && <CssdFinish c={fin} onClose={() => { setFin(null); setN(n + 1); }} />}
  </div>;
}

function CssdFinish({ c, onClose }: { c: any; onClose: () => void }) {
  const [f, setF] = useState({ t: "134", p: "2.1 bar", m: "18", ci: "", bi: "pending", note: "" }); const [err, setErr] = useState("");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save() { const { error } = await supabase.rpc("cssd_finish", { _cycle: c.id, _temp: Number(f.t) || null, _pressure: f.p, _minutes: Number(f.m) || null, _ci: f.ci, _bi: f.bi, _note: f.note }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title={`Finish cycle ${c.cycle_no}`} onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <div className="grid gap-3 sm:grid-cols-3"><Field label="Temp (°C)" htmlFor="t"><input id="t" className="input" value={f.t} onChange={set("t")} /></Field><Field label="Pressure" htmlFor="p"><input id="p" className="input" value={f.p} onChange={set("p")} /></Field><Field label="Exposure (min)" htmlFor="m"><input id="m" className="input" value={f.m} onChange={set("m")} /></Field>
      <Field label="Chemical indicator" htmlFor="ci"><select id="ci" className="input" value={f.ci} onChange={set("ci")}><option value="">Choose…</option><option value="pass">Pass</option><option value="fail">Fail</option></select></Field>
      <Field label="Biological indicator" htmlFor="bi"><select id="bi" className="input" value={f.bi} onChange={set("bi")}><option value="pending">Pending</option><option value="pass">Pass</option><option value="fail">Fail</option><option value="not_done">Not done</option></select></Field><Field label="Note" htmlFor="n"><input id="n" className="input" value={f.note} onChange={set("note")} /></Field></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.ci} onClick={save}>Save</button></div></Modal>;
}

function Housekeeping() {
  const a = useAuth(); const [n, setN] = useState(0); const [show, setShow] = useState("open"); const [f, setF] = useState({ area: "", task: "", priority: "routine" }); const [err, setErr] = useState("");
  const d = useLoad(async () => { let q = supabase.from("housekeeping_tasks").select("*").eq("branch_id", a.branchId!).order("created_at", { ascending: false }).limit(200); if (show === "open") q = q.eq("status", "open"); return ((await q).data ?? []) as any[]; }, [a.branchId, n, show]);
  async function add() { setErr(""); const { error } = await supabase.from("housekeeping_tasks").insert({ org_id: a.orgId, branch_id: a.branchId, area: f.area.trim(), task: f.task.trim(), priority: f.priority }); if (error) setErr(friendlyError(error)); else { setF({ area: "", task: "", priority: "routine" }); setN(n + 1); } }
  async function done(t: any) { setErr(""); const { error } = await supabase.rpc("complete_housekeeping", { _task: t.id }); if (error) setErr(friendlyError(error)); else setN(n + 1); }
  return <div>{err && <Alert kind="error">{err}</Alert>}
    {a.can("support", "create") && <div className="card mb-3 flex flex-wrap items-end gap-2 p-3"><Field label="Area" htmlFor="ar"><input id="ar" className="input" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} /></Field><div className="min-w-[14rem] flex-1"><Field label="Task" htmlFor="tk"><input id="tk" className="input" value={f.task} onChange={(e) => setF({ ...f, task: e.target.value })} /></Field></div>
      <Field label="Priority" htmlFor="pr"><select id="pr" className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="routine">Routine</option><option value="urgent">Urgent</option></select></Field><button className="btn-primary" disabled={!f.area.trim() || !f.task.trim()} onClick={add}>Add task</button></div>}
    <div className="mb-2 flex gap-2">{[["open", "Open"], ["all", "All"]].map(([k, l]) => <button key={k} className={show === k ? "btn-primary py-1" : "btn-secondary py-1"} onClick={() => setShow(k)}>{l}</button>)}</div>
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No housekeeping tasks">
      <ul className="card divide-y divide-slate-100">{(d.data ?? []).map((t) => <li key={t.id} className="flex items-center justify-between gap-3 p-3"><div><p className="font-medium">{t.area} {t.priority === "urgent" && <Badge kind="red">urgent</Badge>}</p><p className="text-sm text-slate-600">{t.task}</p><p className="text-xs text-slate-500">{fmtDateTime(t.created_at)}{t.done_at ? ` · done ${fmtDateTime(t.done_at)}` : ""}</p></div>
        {t.status === "open" ? a.can("support", "edit") && <button className="btn-secondary py-1" onClick={() => done(t)}>Mark done</button> : <Badge kind="green">done</Badge>}</li>)}</ul>
      <p className="mt-2 text-xs text-slate-500">Beds released after discharge or transfer appear here automatically; marking the task done makes the bed available again.</p></Loadable></div>;
}

function Linen() {
  const a = useAuth(); const [n, setN] = useState(0); const [f, setF] = useState({ ward: "", item: "Bed sheet", qty: "", movement: "to_laundry", soiled: false }); const [err, setErr] = useState("");
  const wards = useLoad(async () => ((await supabase.from("wards").select("id, name").eq("branch_id", a.branchId!).eq("is_active", true).order("name")).data ?? []) as any[], [a.branchId]);
  const d = useLoad(async () => ((await supabase.from("linen_log").select("*, wards(name)").eq("branch_id", a.branchId!).order("at", { ascending: false }).limit(200)).data ?? []) as any[], [a.branchId, n]);
  async function add() { setErr(""); const { error } = await supabase.from("linen_log").insert({ org_id: a.orgId, branch_id: a.branchId, ward_id: f.ward || null, item: f.item.trim(), qty: Number(f.qty), movement: f.movement, soiled: f.soiled }); if (error) setErr(friendlyError(error)); else { setF({ ...f, qty: "" }); setN(n + 1); } }
  const out = (d.data ?? []).reduce((s, l) => s + (l.movement === "to_laundry" ? l.qty : l.movement === "from_laundry" ? -l.qty : 0), 0);
  return <div>{err && <Alert kind="error">{err}</Alert>}
    <Alert kind="info">Pieces currently at the laundry (sent minus received, last 200 entries): <b>{out}</b></Alert>
    {a.can("support", "create") && <div className="card my-3 flex flex-wrap items-end gap-2 p-3"><Field label="Ward" htmlFor="w"><select id="w" className="input" value={f.ward} onChange={(e) => setF({ ...f, ward: e.target.value })}><option value="">—</option>{(wards.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Item" htmlFor="i"><input id="i" className="input" value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} /></Field><Field label="Qty" htmlFor="q"><input id="q" className="input w-20" inputMode="numeric" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
      <Field label="Movement" htmlFor="mv"><select id="mv" className="input" value={f.movement} onChange={(e) => setF({ ...f, movement: e.target.value })}><option value="to_laundry">Sent to laundry</option><option value="from_laundry">Received from laundry</option><option value="new_issue">New stock issued</option><option value="condemned">Condemned</option></select></Field>
      <label className="flex items-center gap-1 pb-2 text-sm"><input type="checkbox" checked={f.soiled} onChange={(e) => setF({ ...f, soiled: e.target.checked })} /> Infected / soiled</label><button className="btn-primary" disabled={!(Number(f.qty) > 0) || !f.item.trim()} onClick={add}>Log</button></div>}
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No linen movements yet"><div className="card overflow-x-auto"><table className="table"><thead><tr><th>When</th><th>Ward</th><th>Item</th><th className="text-right">Qty</th><th>Movement</th></tr></thead>
      <tbody>{(d.data ?? []).map((l) => <tr key={l.id}><td>{fmtDateTime(l.at)}</td><td>{l.wards?.name ?? "—"}</td><td>{l.item}{l.soiled && <> <Badge kind="red">soiled</Badge></>}</td><td className="text-right">{l.qty}</td><td>{l.movement.replace(/_/g, " ")}</td></tr>)}</tbody></table></div></Loadable></div>;
}

function Diet() {
  const a = useAuth(); const [n, setN] = useState(0); const [edit, setEdit] = useState<any>(null);
  const d = useLoad(async () => {
    const r = await supabase.from("admissions").select("id, admission_no, patients(full_name, uhid), bed_stays(to_at, beds(code)), diet_orders(id, diet, instructions, status, ordered_at)").eq("branch_id", a.branchId!).in("status", ["admitted", "discharge_ordered"]).order("admitted_at");
    if (r.error) throw r.error; return r.data as any[];
  }, [a.branchId, n]);
  const counts: Record<string, number> = {}; (d.data ?? []).forEach((x) => { const o = x.diet_orders.find((y: any) => y.status === "active"); const k = o?.diet ?? "none"; counts[k] = (counts[k] ?? 0) + 1; });
  const canOrder = a.can("ipd", "edit") || a.can("nursing", "edit");
  return <Loadable loading={d.loading} error={d.error} onRetry={d.reload} empty={(d.data ?? []).length === 0} emptyTitle="No admitted patients">
    <div className="mb-3 flex flex-wrap gap-2">{Object.entries(counts).map(([k, v]) => <Badge key={k} kind={k === "none" ? "amber" : "blue"}>{k === "none" ? "No diet ordered" : DIETS[k]}: {v}</Badge>)}</div>
    <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Bed</th><th>Patient</th><th>Diet</th><th>Instructions</th><th /></tr></thead>
      <tbody>{(d.data ?? []).map((x) => { const o = x.diet_orders.find((y: any) => y.status === "active"); const bed = x.bed_stays.find((s: any) => !s.to_at)?.beds?.code; return <tr key={x.id}><td>{bed ?? "—"}</td><td><Link className="text-blue-700 underline" to={`/ipd/${x.id}`}>{x.patients.full_name}</Link><p className="text-xs text-slate-500">{x.admission_no}</p></td>
        <td>{o ? <Badge kind={o.diet === "nil_by_mouth" ? "red" : "blue"}>{DIETS[o.diet]}</Badge> : <span className="text-amber-700">Not ordered</span>}</td><td className="text-sm">{o?.instructions ?? ""}</td><td>{canOrder && <button className="btn-secondary py-1 text-xs" onClick={() => setEdit(x)}>{o ? "Change" : "Order"}</button>}</td></tr>; })}</tbody></table>
      <p className="p-3 text-xs text-slate-500">The kitchen list shows only patients currently admitted. Diets stop automatically on discharge.</p></div>
    {edit && <DietOrder adm={edit} onClose={() => { setEdit(null); setN(n + 1); }} />}
  </Loadable>;
}

function DietOrder({ adm, onClose }: { adm: any; onClose: () => void }) {
  const [diet, setDiet] = useState("normal"); const [ins, setIns] = useState(""); const [err, setErr] = useState("");
  async function save() { const { error } = await supabase.rpc("order_diet", { _adm: adm.id, _diet: diet, _instructions: ins }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title={`Diet · ${adm.patients.full_name}`} onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <div className="space-y-3"><Field label="Diet" htmlFor="d"><select id="d" className="input" value={diet} onChange={(e) => setDiet(e.target.value)}>{Object.entries(DIETS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Instructions (allergies, consistency, timing)" htmlFor="i"><input id="i" className="input" value={ins} onChange={(e) => setIns(e.target.value)} /></Field></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save</button></div></Modal>;
}

function Waste() {
  const a = useAuth(); const [n, setN] = useState(0); const [f, setF] = useState({ date: todayIST(), dept: "", category: "yellow", bags: "1", kg: "", to: "", manifest: "" }); const [err, setErr] = useState("");
  const depts = useLoad(async () => ((await supabase.from("departments").select("id, name").eq("org_id", a.orgId!).eq("is_active", true).order("name")).data ?? []) as any[], [a.orgId]);
  const d = useLoad(async () => ((await supabase.from("bmw_logs").select("*, departments(name)").eq("branch_id", a.branchId!).order("log_date", { ascending: false }).order("at", { ascending: false }).limit(300)).data ?? []) as any[], [a.branchId, n]);
  async function add() { setErr(""); const kg = Number(f.kg); if (!(kg > 0)) return setErr("Enter the weight in kg"); const { error } = await supabase.from("bmw_logs").insert({ org_id: a.orgId, branch_id: a.branchId, log_date: f.date, department_id: f.dept || null, category: f.category, bags: Number(f.bags) || 1, weight_kg: kg, handed_to: f.to || null, manifest_no: f.manifest || null }); if (error) setErr(friendlyError(error)); else { setF({ ...f, kg: "", bags: "1" }); setN(n + 1); } }
  const month = todayIST().slice(0, 7); const tot: Record<string, number> = {}; (d.data ?? []).filter((l) => l.log_date.startsWith(month)).forEach((l) => { tot[l.category] = (tot[l.category] ?? 0) + Number(l.weight_kg); });
  const colour: Record<string, string> = { yellow: "bg-yellow-300", red: "bg-red-500", white: "bg-white border", blue: "bg-blue-500" };
  return <div>{err && <Alert kind="error">{err}</Alert>}
    <div className="mb-3 grid gap-3 sm:grid-cols-4">{["yellow", "red", "white", "blue"].map((c) => <div key={c} className="card flex items-center gap-3 p-3"><span className={`h-6 w-6 rounded ${colour[c]}`} aria-hidden /><div><p className="text-xs uppercase text-slate-500">{c} · this month</p><p className="font-semibold">{(tot[c] ?? 0).toFixed(1)} kg</p></div></div>)}</div>
    {a.can("support", "create") && <div className="card mb-3 flex flex-wrap items-end gap-2 p-3"><Field label="Date" htmlFor="dt"><input id="dt" type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      <Field label="Department" htmlFor="dp"><select id="dp" className="input" value={f.dept} onChange={(e) => setF({ ...f, dept: e.target.value })}><option value="">—</option>{(depts.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Category" htmlFor="ct"><select id="ct" className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="yellow">Yellow</option><option value="red">Red</option><option value="white">White (sharps)</option><option value="blue">Blue (glass)</option></select></Field>
      <Field label="Bags" htmlFor="bg"><input id="bg" className="input w-16" inputMode="numeric" value={f.bags} onChange={(e) => setF({ ...f, bags: e.target.value })} /></Field><Field label="Weight (kg)" htmlFor="kg"><input id="kg" className="input w-24" inputMode="decimal" value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} /></Field>
      <Field label="Handed to (CBWTF)" htmlFor="to"><input id="to" className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field><Field label="Manifest no." htmlFor="mf"><input id="mf" className="input w-28" value={f.manifest} onChange={(e) => setF({ ...f, manifest: e.target.value })} /></Field><button className="btn-primary" onClick={add}>Log</button></div>}
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No waste logged yet"><div className="card overflow-x-auto"><table className="table"><thead><tr><th>Date</th><th>Department</th><th>Category</th><th className="text-right">Bags</th><th className="text-right">kg</th><th>Handed to</th><th>Manifest</th></tr></thead>
      <tbody>{(d.data ?? []).map((l) => <tr key={l.id}><td>{fmtDay(l.log_date)}</td><td>{l.departments?.name ?? "—"}</td><td>{l.category}</td><td className="text-right">{l.bags}</td><td className="text-right">{Number(l.weight_kg).toFixed(1)}</td><td>{l.handed_to ?? "—"}</td><td>{l.manifest_no ?? "—"}</td></tr>)}</tbody></table></div></Loadable>
    <p className="mt-2 text-xs text-slate-500">Categories follow the Bio-Medical Waste Management Rules colour coding. Logged {fmtDate(new Date())}.</p></div>;
}
