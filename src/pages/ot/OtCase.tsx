import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDateTime, fmtINR, friendlyError, toPaise } from "../../lib/format";
import { Alert, Field, Loadable, Modal, PageHeader, StatusBadge } from "../../components/ui";
import PatientBanner from "../../components/PatientBanner";

const PHASES = [["sign_in", "Sign In", "before induction of anaesthesia"], ["time_out", "Time Out", "before skin incision"], ["sign_out", "Sign Out", "before the patient leaves the theatre"]];

export default function OtCase() {
  const { id } = useParams(); const a = useAuth();
  const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null); const [modal, setModal] = useState<"" | "pac" | "consent" | "item" | string>("");
  const d = useLoad(async () => {
    const r = await supabase.from("ot_cases").select("*, ot_rooms(name), surgeon:surgeon_id(name), anaes:anaesthetist_id(name)").eq("id", id!).single(); if (r.error) throw r.error;
    const [cl, it] = await Promise.all([supabase.from("ot_checklists").select("*").eq("case_id", id!), supabase.from("ot_items").select("*").eq("case_id", id!).order("at")]);
    return { c: r.data as any, cl: (cl.data ?? []) as any[], items: (it.data ?? []) as any[] };
  }, [id]);
  useEffect(() => { if (d.data) supabase.rpc("log_event", { _org: d.data.c.org_id, _branch: d.data.c.branch_id, _action: "view", _entity: "ot_cases", _entity_id: id, _summary: "Opened OT case" }); }, [d.data?.c.id]);
  const c = d.data?.c; const edit = a.can("ot", "edit") && c && !["closed", "cancelled"].includes(c.status);
  const has = (p: string) => d.data?.cl.some((x) => x.phase === p);
  async function step(s: string, data: any = {}, ok = "Saved") { setMsg(null); const { error } = await supabase.rpc("ot_step", { _case: id, _step: s, _data: data }); setMsg(error ? { k: "error", t: friendlyError(error) } : { k: "success", t: ok }); d.reload(); return !error; }
  const done = (t: string) => { setModal(""); setMsg({ k: "success", t }); d.reload(); };
  return <Loadable loading={d.loading} error={d.error} onRetry={d.reload}>{c && <div>
    <PageHeader title={`${c.procedure_name}${c.side && c.side !== "na" ? ` (${c.side})` : ""}`} subtitle={`${c.case_no} · ${c.ot_rooms?.name} · ${fmtDateTime(c.start_at)} · ${c.surgeon?.name}${c.anaes ? ` · anaesthetist ${c.anaes.name}` : ""} · ${c.anaesthesia ?? ""}`}
      actions={<div className="flex flex-wrap gap-2">
        {c.admission_id && <Link className="btn-secondary" to={`/ipd/${c.admission_id}`}>Admission</Link>}
        {c.status === "booked" && a.can("ot", "edit") && <button className="btn-ghost" onClick={() => { const r = window.prompt("Reason for cancelling?"); if (r) step("cancel", { reason: r }, "Cancelled"); }}>Cancel case</button>}
      </div>} />
    {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
    <PatientBanner patientId={c.patient_id} />
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm"><StatusBadge s={c.status} />{c.priority === "emergency" && <span className="rounded bg-red-600 px-2 text-xs text-white">Emergency</span>}
      {[["in_room_at", "In theatre"], ["incision_at", "Incision"], ["closure_at", "Closure"], ["out_at", "Out to recovery"]].map(([k, l]) => c[k] && <span key={k} className="text-slate-600">· {l} {fmtDateTime(c[k])}</span>)}</div>
    <div className="mt-4 grid gap-4 lg:grid-cols-3">
      <section className="card p-4"><h2 className="mb-2 font-semibold">Before surgery</h2>
        <div className="mb-3 text-sm"><b>Pre-anaesthetic check</b>{c.pac ? <p>ASA {c.pac.asa} · {c.pac.fit === "fit" ? "Fit" : c.pac.fit === "fit_with_risk" ? "Fit with risk" : "Not fit"}{c.pac.airway ? ` · airway ${c.pac.airway}` : ""}{c.pac.npo ? ` · NPO since ${c.pac.npo}` : ""}{c.pac.notes ? ` · ${c.pac.notes}` : ""}<br /><span className="text-xs text-slate-500">{fmtDateTime(c.pac_at)}</span></p> : <p className="text-amber-700">Not done</p>}
          {edit && c.status === "booked" && a.can("ot", "approve") && <button className="btn-secondary mt-1 px-2 py-0.5 text-xs" onClick={() => setModal("pac")}>{c.pac ? "Update" : "Record"}</button>}</div>
        <div className="text-sm"><b>Surgical consent</b>{c.consent_at ? <p>Given by {c.consent_by} ({c.consent_relation}){c.consent_witness ? `, witness ${c.consent_witness}` : ""}<br /><span className="text-xs text-slate-500">{fmtDateTime(c.consent_at)}</span></p> : <p className="text-amber-700">Not recorded</p>}
          {edit && c.status === "booked" && <button className="btn-secondary mt-1 px-2 py-0.5 text-xs" onClick={() => setModal("consent")}>Record consent</button>}</div>
      </section>
      <section className="card p-4 lg:col-span-2"><h2 className="mb-2 font-semibold">WHO Surgical Safety Checklist</h2>
        <div className="grid gap-2 sm:grid-cols-3">{PHASES.map(([k, l, when], i) => { const row = d.data!.cl.find((x) => x.phase === k); const ready = i === 0 || has(PHASES[i - 1][0]);
          return <div key={k} className={`rounded border p-3 text-sm ${row ? "border-green-300 bg-green-50" : ""}`}><b>{l}</b><p className="text-xs text-slate-500">{when}</p>
            {row ? <p className="mt-1 text-xs text-green-800">Done {fmtDateTime(row.completed_at)}</p> : edit && ready ? <button className="btn-primary mt-2 px-2 py-1 text-xs" onClick={() => setModal(k)}>Complete {l}</button> : <p className="mt-1 text-xs text-slate-500">Waiting</p>}</div>; })}</div>
        {edit && <div className="mt-4 flex flex-wrap gap-2">
          {c.status === "booked" && <button className="btn-primary" onClick={() => step("in_room", {}, "Patient in theatre")}>Patient into theatre</button>}
          {c.status === "in_progress" && !c.incision_at && <button className="btn-primary" onClick={() => step("incision", {}, "Incision time recorded")}>Record incision</button>}
          {c.status === "in_progress" && c.incision_at && !c.closure_at && <button className="btn-secondary" onClick={() => step("closure", {}, "Closure time recorded")}>Record closure</button>}
          {c.status === "in_progress" && <button className="btn-primary" onClick={() => step("to_recovery", {}, "Moved to recovery")}>Move to recovery</button>}
          {c.status === "recovery" && <button className="btn-primary" onClick={() => step("close", {}, "Case closed")}>Close case</button>}
        </div>}
        <p className="mt-2 text-xs text-slate-500">The case cannot move on or close until each checklist stage is complete.</p>
      </section>
      <Notes c={c} edit={!!edit} onSave={step} />
      <section className="card p-4 lg:col-span-2"><div className="mb-2 flex justify-between"><h2 className="font-semibold">Implants and consumables</h2>{edit && ["in_progress", "recovery"].includes(c.status) && <button className="btn-secondary px-3 py-1 text-sm" onClick={() => setModal("item")}>Add item</button>}</div>
        {d.data!.items.length === 0 ? <p className="text-sm text-slate-500">None recorded.</p> : <table className="table"><thead><tr><th>Item</th><th>Serial / lot</th><th>Qty</th><th>Amount</th></tr></thead>
          <tbody>{d.data!.items.map((x) => <tr key={x.id}><td>{x.description}<p className="text-xs text-slate-500">{x.kind}{x.manufacturer ? ` · ${x.manufacturer}` : ""}</p></td><td className="text-sm">{[x.serial_no, x.lot_no].filter(Boolean).join(" / ") || "—"}</td><td>{x.qty}</td><td>{fmtINR(x.qty * x.unit_price_paise)}</td></tr>)}</tbody></table>}
        <p className="mt-2 text-xs text-slate-500">Each item goes on the patient's bill. Consumables are also taken out of pharmacy stock.</p></section>
    </div>
    {modal === "pac" && <Pac c={c} onClose={() => setModal("")} onDone={() => done("Pre-anaesthetic check recorded")} />}
    {modal === "consent" && <Consent c={c} onClose={() => setModal("")} onDone={() => done("Consent recorded")} />}
    {modal === "item" && <Item c={c} onClose={() => setModal("")} onDone={() => done("Item added and charged")} />}
    {PHASES.some(([k]) => k === modal) && <Checklist c={c} phase={modal} onClose={() => setModal("")} onDone={() => done("Checklist stage complete")} />}
  </div>}</Loadable>;
}

function Notes({ c, edit, onSave }: { c: any; edit: boolean; onSave: (s: string, d: any, ok: string) => Promise<boolean> }) {
  const [io, setIo] = useState(c.intraop_notes ?? ""); const [rec, setRec] = useState(c.recovery_notes ?? ""); const [al, setAl] = useState(c.aldrete?.toString() ?? "");
  return <section className="card p-4"><h2 className="mb-2 font-semibold">Notes</h2>
    <Field label="Operation notes" htmlFor="io"><textarea id="io" className="input min-h-[100px]" disabled={!edit || c.status !== "in_progress"} value={io} onChange={(e) => setIo(e.target.value)} placeholder="Findings, procedure, blood loss, specimens, complications" /></Field>
    {edit && c.status === "in_progress" && <button className="btn-secondary mt-1 px-2 py-0.5 text-xs" onClick={() => onSave("notes", { intraop: io }, "Operation notes saved")}>Save notes</button>}
    {["recovery", "closed"].includes(c.status) && <>
      <Field label="Recovery notes" htmlFor="rn"><textarea id="rn" className="input" disabled={!edit} value={rec} onChange={(e) => setRec(e.target.value)} /></Field>
      <Field label="Aldrete score (0–10)" htmlFor="al" hint="9 or more to leave recovery"><input id="al" type="number" min={0} max={10} className="input" disabled={!edit} value={al} onChange={(e) => setAl(e.target.value)} /></Field>
      {edit && <button className="btn-secondary mt-1 px-2 py-0.5 text-xs" onClick={() => onSave("notes", { recovery: rec, aldrete: al === "" ? null : Number(al) }, "Recovery notes saved")}>Save recovery notes</button>}</>}
  </section>;
}

function Checklist({ c, phase, onClose, onDone }: { c: any; phase: string; onClose: () => void; onDone: () => void }) {
  const [items, setItems] = useState<string[]>([]); const [ok, setOk] = useState<Record<string, boolean>>({}); const [err, setErr] = useState("");
  useEffect(() => { supabase.rpc("who_checklist", { _phase: phase }).then((r) => setItems((r.data as string[]) ?? [])); }, [phase]);
  async function save() { const { error } = await supabase.rpc("ot_checklist_complete", { _case: c.id, _phase: phase, _items: ok }); if (error) setErr(friendlyError(error)); else onDone(); }
  const all = items.length > 0 && items.every((i) => ok[i]);
  return <Modal title={`WHO checklist · ${PHASES.find((p) => p[0] === phase)?.[1]}`} onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <ul className="space-y-2">{items.map((i) => <li key={i}><label className="flex gap-2 text-sm"><input type="checkbox" checked={!!ok[i]} onChange={(e) => setOk({ ...ok, [i]: e.target.checked })} />{i}</label></li>)}</ul>
    <p className="mt-2 text-xs text-slate-500">Read each item aloud with the team. Every item must be confirmed. Once saved it cannot be changed.</p>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!all} onClick={save}>Confirm stage</button></div></Modal>;
}

function Pac({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ asa: c.pac?.asa ?? "", fit: c.pac?.fit ?? "", airway: c.pac?.airway ?? "", npo: c.pac?.npo ?? "", notes: c.pac?.notes ?? "" }); const [err, setErr] = useState("");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save() { const { error } = await supabase.rpc("ot_step", { _case: c.id, _step: "pac", _data: f }); if (error) setErr(friendlyError(error)); else onDone(); }
  return <Modal title="Pre-anaesthetic check" onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <Field label="ASA grade" htmlFor="asa"><select id="asa" className="input" value={f.asa} onChange={set("asa")}><option value="">Choose…</option>{["I", "II", "III", "IV", "V", "VI"].flatMap((g) => [g, `${g}E`]).map((g) => <option key={g}>{g}</option>)}</select></Field>
    <Field label="Fitness" htmlFor="fit"><select id="fit" className="input" value={f.fit} onChange={set("fit")}><option value="">Choose…</option><option value="fit">Fit for anaesthesia</option><option value="fit_with_risk">Fit with high risk</option><option value="not_fit">Not fit</option></select></Field>
    <Field label="Airway (Mallampati)" htmlFor="aw"><input id="aw" className="input" value={f.airway} onChange={set("airway")} /></Field>
    <Field label="Nil by mouth since" htmlFor="npo"><input id="npo" className="input" placeholder="e.g. 22:00" value={f.npo} onChange={set("npo")} /></Field>
    <Field label="Notes" htmlFor="pn"><textarea id="pn" className="input" value={f.notes} onChange={set("notes")} /></Field>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.asa || !f.fit} onClick={save}>Save</button></div></Modal>;
}

function Consent({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ given_by: "", relation: "self", witness: "" }); const [err, setErr] = useState("");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save() { const { error } = await supabase.rpc("ot_step", { _case: c.id, _step: "consent", _data: f }); if (error) setErr(friendlyError(error)); else onDone(); }
  return <Modal title={`Consent for ${c.procedure_name}`} onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    <p className="mb-2 text-sm text-slate-600">Confirm the procedure, risks, alternatives and anaesthesia were explained in a language the patient understands, and the signed form is on file.</p>
    <Field label="Given by" htmlFor="gb"><input id="gb" className="input" value={f.given_by} onChange={set("given_by")} /></Field>
    <Field label="Relation" htmlFor="rl"><input id="rl" className="input" value={f.relation} onChange={set("relation")} /></Field>
    <Field label="Witness" htmlFor="wt"><input id="wt" className="input" value={f.witness} onChange={set("witness")} /></Field>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.given_by.trim()} onClick={save}>Save</button></div></Modal>;
}

function Item({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState("consumable"); const [q, setQ] = useState(""); const [res, setRes] = useState<any[]>([]); const [batch, setBatch] = useState<any>(null);
  const [f, setF] = useState({ desc: "", serial: "", lot: "", maker: "", qty: "1", price: "" }); const [err, setErr] = useState("");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  useEffect(() => { const s = q.trim().replace(/[%,()]/g, ""); if (s.length < 2) { setRes([]); return; }
    const t = setTimeout(async () => { const r = await supabase.from("drug_batches").select("id, batch_no, expiry_date, mrp_paise, drugs!inner(generic_name, strength, brand_name)").eq("branch_id", c.branch_id).gte("expiry_date", new Date().toISOString().slice(0, 10)).or(`generic_name.ilike.%${s}%,brand_name.ilike.%${s}%`, { referencedTable: "drugs" }).limit(10); setRes(r.data ?? []); }, 200);
    return () => clearTimeout(t); }, [q, c.branch_id]);
  async function save() {
    setErr(""); const { error } = await supabase.rpc("ot_add_item", { _case: c.id, _kind: kind, _batch: batch?.id ?? null, _desc: f.desc, _serial: f.serial, _lot: f.lot, _maker: f.maker, _qty: Number(f.qty), _price: f.price ? toPaise(f.price) : null, _gst_bp: 1200 });
    if (error) setErr(friendlyError(error)); else onDone();
  }
  return <Modal title="Add implant or consumable" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <Field label="Type" htmlFor="k"><select id="k" className="input" value={kind} onChange={(e) => { setKind(e.target.value); setBatch(null); }}><option value="consumable">Consumable from stock</option><option value="implant">Implant</option></select></Field>
    {(kind === "consumable" || batch) ? <div className="relative">
      {batch ? <p className="text-sm">{batch.drugs.generic_name} {batch.drugs.strength} · batch {batch.batch_no} · {fmtINR(batch.mrp_paise)} <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setBatch(null)}>Change</button></p> :
        <Field label="Find in stock" htmlFor="sq"><input id="sq" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name of item" /></Field>}
      {!batch && res.length > 0 && <ul className="absolute z-20 w-full rounded-lg border bg-white shadow-lg">{res.map((b) => <li key={b.id}><button className="w-full px-3 py-1.5 text-left text-sm hover:bg-brand-50" onClick={() => setBatch(b)}>{b.drugs.generic_name} {b.drugs.strength} · batch {b.batch_no} · exp {b.expiry_date}</button></li>)}</ul>}
    </div> : <><Field label="Implant description" htmlFor="id"><input id="id" className="input" value={f.desc} onChange={set("desc")} /></Field>
      <Field label="Price (₹, per unit, before GST)" htmlFor="pp"><input id="pp" type="number" min={0} className="input" value={f.price} onChange={set("price")} /></Field></>}
    {kind === "implant" && !batch && <div className="relative"><Field label="Or pick from stock" htmlFor="sq2"><input id="sq2" className="input" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
      {res.length > 0 && <ul className="absolute z-20 w-full rounded-lg border bg-white shadow-lg">{res.map((b) => <li key={b.id}><button className="w-full px-3 py-1.5 text-left text-sm hover:bg-brand-50" onClick={() => setBatch(b)}>{b.drugs.generic_name} {b.drugs.strength} · batch {b.batch_no}</button></li>)}</ul>}</div>}
    <div className="mt-2 grid gap-3 sm:grid-cols-4">
      {kind === "implant" && <><Field label="Serial no." htmlFor="sn"><input id="sn" className="input" value={f.serial} onChange={set("serial")} /></Field>
        <Field label="Lot no." htmlFor="ln"><input id="ln" className="input" value={f.lot} onChange={set("lot")} /></Field>
        <Field label="Manufacturer" htmlFor="mk"><input id="mk" className="input" value={f.maker} onChange={set("maker")} /></Field></>}
      <Field label="Quantity" htmlFor="q"><input id="q" type="number" min={1} className="input" value={f.qty} onChange={set("qty")} /></Field></div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={kind === "consumable" ? !batch : !(batch || (f.desc.trim() && f.price))} onClick={save}>Add and charge</button></div></Modal>;
}
