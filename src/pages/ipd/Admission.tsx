import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { fmtDateTime, fmtINR, friendlyError } from "../../lib/format";
import { Alert, Field, Loadable, Modal, PageHeader, StatusBadge } from "../../components/ui";
import PatientBanner from "../../components/PatientBanner";

export default function Admission() {
  const { id } = useParams(); const a = useAuth();
  const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null); const [xfer, setXfer] = useState(false); const [cons, setCons] = useState(false);
  const d = useLoad(async () => {
    const r = await supabase.from("admissions").select("*, doctors(name), departments(name)").eq("id", id!).single();
    if (r.error) throw r.error;
    await supabase.rpc("refresh_bed_charges", { _adm: id });
    const [st, c, b] = await Promise.all([
      supabase.from("bed_stays").select("id, from_at, to_at, reason, beds(code, wards(name)), room_classes(name)").eq("admission_id", id!).order("from_at"),
      supabase.from("admission_consents").select("id, kind, given_by, relation, witness, at").eq("admission_id", id!).order("at"),
      supabase.from("bills").select("id, bill_no, status, total_paise").eq("visit_id", r.data.visit_id).eq("bill_type", "ipd").order("created_at"),
    ]);
    let paid = 0;
    const ids = (b.data ?? []).map((x: any) => x.id);
    if (ids.length) { const p = await supabase.from("payments").select("kind, amount_paise").in("bill_id", ids); paid = (p.data ?? []).reduce((s: number, x: any) => s + (x.kind === "refund" ? -x.amount_paise : x.amount_paise), 0); }
    return { adm: r.data as any, stays: st.data as any[] ?? [], consents: c.data as any[] ?? [], bills: b.data as any[] ?? [], paid };
  }, [id]);
  useEffect(() => { if (d.data) supabase.rpc("log_event", { _org: d.data.adm.org_id, _branch: d.data.adm.branch_id, _action: "view", _entity: "admissions", _entity_id: id, _summary: "Opened admission" }); }, [d.data?.adm.id]);
  const adm = d.data?.adm; const active = adm && ["admitted", "discharge_ordered"].includes(adm.status);
  const running = (d.data?.bills ?? []).reduce((s: number, b: any) => s + b.total_paise, 0);
  async function cancel() {
    const reason = window.prompt("Reason for cancelling this admission (only within 24 hours, e.g. admitted in error)?"); if (!reason) return;
    const { error } = await supabase.rpc("cancel_admission", { _adm: id, _reason: reason });
    setMsg(error ? { k: "error", t: friendlyError(error) } : { k: "success", t: "Admission cancelled" }); d.reload();
  }
  return (
    <Loadable loading={d.loading} error={d.error} onRetry={d.reload}>
      {adm && <div>
        <PageHeader title={`Admission ${adm.admission_no}`} subtitle={`${adm.reason} · ${adm.doctors?.name ?? "No doctor"}${adm.departments ? ` · ${adm.departments.name}` : ""}`}
          actions={<div className="flex flex-wrap gap-2">
            {active && a.can("nursing", "view") && <Link className="btn-secondary" to={`/nursing/${id}`}>Nursing chart</Link>}
            {active && a.can("ipd", "view") && <Link className="btn-secondary" to={`/rounds/${id}`}>Rounds & orders</Link>}
            {active && a.can("ipd", "edit") && <button className="btn-secondary" onClick={() => setXfer(true)}>Transfer bed</button>}
            {adm.status !== "cancelled" && <Link className={adm.status === "discharge_ordered" ? "btn-primary" : "btn-secondary"} to={`/ipd/${id}/discharge`}>{adm.status === "discharged" ? "Discharge summary" : "Discharge"}</Link>}
            {adm.status === "admitted" && a.can("ipd", "approve") && <button className="btn-ghost" onClick={cancel}>Cancel admission</button>}
          </div>} />
        {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
        <PatientBanner patientId={adm.patient_id} />
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <section className="card p-4 lg:col-span-2"><h2 className="mb-2 font-semibold">Bed movements</h2>
            <table className="table"><thead><tr><th>Bed</th><th>Class</th><th>From</th><th>To</th><th>Reason</th></tr></thead>
              <tbody>{d.data!.stays.map((s) => <tr key={s.id}><td>{s.beds?.code} <span className="text-xs text-slate-500">{s.beds?.wards?.name}</span></td><td>{s.room_classes?.name ?? "—"}</td><td className="text-sm">{fmtDateTime(s.from_at)}</td><td className="text-sm">{s.to_at ? fmtDateTime(s.to_at) : <b>current</b>}</td><td className="text-sm">{s.reason}</td></tr>)}</tbody></table>
            <p className="mt-2 text-sm">Status: <StatusBadge s={adm.status} /> · admitted {fmtDateTime(adm.admitted_at)}{adm.discharged_at && ` · discharged ${fmtDateTime(adm.discharged_at)}`}</p>
          </section>
          <section className="card p-4"><h2 className="mb-2 font-semibold">Running bill</h2>
            <p className="text-2xl font-semibold">{fmtINR(running)}</p><p className="text-sm text-slate-500">Paid / deposits {fmtINR(d.data!.paid)} · balance {fmtINR(running - d.data!.paid)}</p>
            <p className="mt-1 text-xs text-slate-500">Bed charges are recalculated each time this page opens.</p>
            {d.data!.bills.map((b) => a.can("billing", "view") ? <Link key={b.id} className="mt-2 block text-sm text-blue-700 underline" to={`/billing/${b.id}`}>{b.bill_no ?? "Open IPD bill"} · {b.status}</Link> : null)}
          </section>
          <section className="card p-4"><h2 className="mb-2 font-semibold">Attendant</h2>
            <p className="text-sm">{adm.attendant_name ?? "—"} {adm.attendant_relation && `(${adm.attendant_relation})`}<br />{adm.attendant_mobile}</p></section>
          <section className="card p-4 lg:col-span-2"><div className="mb-2 flex justify-between"><h2 className="font-semibold">Consents</h2>{active && a.can("ipd", "create") && <button className="btn-secondary px-3 py-1 text-sm" onClick={() => setCons(true)}>Record consent</button>}</div>
            {d.data!.consents.length === 0 ? <p className="text-sm text-amber-700">No consent recorded yet.</p> :
              <ul className="text-sm">{d.data!.consents.map((c) => <li key={c.id} className="border-b py-1">{c.kind} · given by {c.given_by} ({c.relation}){c.witness && ` · witness ${c.witness}`} · {fmtDateTime(c.at)}</li>)}</ul>}</section>
        </div>
        {xfer && <Transfer adm={adm} onClose={() => setXfer(false)} onDone={() => { setXfer(false); setMsg({ k: "success", t: "Transferred" }); d.reload(); }} />}
        {cons && <Consent adm={adm} onClose={() => setCons(false)} onDone={() => { setCons(false); d.reload(); }} />}
      </div>}
    </Loadable>
  );
}

function Transfer({ adm, onClose, onDone }: { adm: any; onClose: () => void; onDone: () => void }) {
  const [bed, setBed] = useState(""); const [reason, setReason] = useState(""); const [err, setErr] = useState("");
  const beds = useLoad(async () => (await supabase.from("beds").select("id, code, status, wards(name, room_classes(name))").eq("branch_id", adm.branch_id).eq("is_active", true).in("status", ["vacant", "reserved"]).order("code")).data ?? [], [adm.branch_id]);
  async function save() { setErr(""); const { error } = await supabase.rpc("transfer_bed", { _adm: adm.id, _bed: bed, _reason: reason }); if (error) setErr(friendlyError(error)); else onDone(); }
  return (
    <Modal title="Transfer to another bed" onClose={onClose}>
      {err && <Alert kind="error">{err}</Alert>}
      <Field label="New bed" htmlFor="nb"><select id="nb" className="input" value={bed} onChange={(e) => setBed(e.target.value)}><option value="">Choose…</option>{(beds.data as any[] ?? []).map((b) => <option key={b.id} value={b.id}>{b.code} · {b.wards?.name} · {b.wards?.room_classes?.name}{b.status === "reserved" ? " (reserved)" : ""}</option>)}</select></Field>
      <Field label="Reason" htmlFor="tr"><input id="tr" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!bed || !reason} onClick={save}>Transfer</button></div>
    </Modal>
  );
}

function Consent({ adm, onClose, onDone }: { adm: any; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ kind: "General consent for admission and treatment", given_by: "", relation: "self", witness: "", notes: "" }); const [err, setErr] = useState("");
  async function save() {
    setErr(""); if (!v.given_by.trim()) return setErr("Who gave consent?");
    const { error } = await supabase.from("admission_consents").insert({ ...v, org_id: adm.org_id, branch_id: adm.branch_id, admission_id: adm.id });
    if (error) setErr(friendlyError(error)); else onDone();
  }
  return (
    <Modal title="Record consent" onClose={onClose}>
      {err && <Alert kind="error">{err}</Alert>}
      <Field label="Consent for" htmlFor="ck"><select id="ck" className="input" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>
        {["General consent for admission and treatment", "High-risk procedure", "Anaesthesia", "Blood transfusion", "Surgery", "Refusal of treatment / LAMA"].map((k) => <option key={k}>{k}</option>)}</select></Field>
      <Field label="Given by" htmlFor="cg2"><input id="cg2" className="input" value={v.given_by} onChange={(e) => setV({ ...v, given_by: e.target.value })} /></Field>
      <Field label="Relation to patient" htmlFor="cr2"><input id="cr2" className="input" value={v.relation} onChange={(e) => setV({ ...v, relation: e.target.value })} /></Field>
      <Field label="Witness" htmlFor="cw2"><input id="cw2" className="input" value={v.witness} onChange={(e) => setV({ ...v, witness: e.target.value })} /></Field>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save</button></div>
    </Modal>
  );
}
