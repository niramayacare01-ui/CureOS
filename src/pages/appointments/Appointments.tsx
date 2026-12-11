import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad, must } from "../../lib/hooks";
import { ageOf, addDays, fmtDay, fmtTime, friendlyError, todayIST } from "../../lib/format";
import { Alert, Loadable, Modal, PageHeader, StatusBadge, Pagination } from "../../components/ui";
import PatientPicker, { type PatientLite, PATIENT_COLS } from "../../components/PatientPicker";
import { slotsFor, type Slot } from "./slots";

export default function Appointments() {
  const a = useAuth();
  const [sp] = useSearchParams();
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [doctor, setDoctor] = useState("");
  const [date, setDate] = useState(todayIST());
  const [kind, setKind] = useState("scheduled");
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [onLeave, setOnLeave] = useState(false);
  const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [listDate, setListDate] = useState(todayIST());
  const [listDoc, setListDoc] = useState("");
  const [listStatus, setListStatus] = useState("");
  const [page, setPage] = useState(0);
  const [cancel, setCancel] = useState<any>(null);
  const [resched, setResched] = useState<any>(null);
  const canCreate = a.can("appointments", "create"); const canEdit = a.can("appointments", "edit");

  const docs = useLoad(async () => must(await supabase.from("doctors").select("id, name, specialty").eq("org_id", a.orgId!).or(`branch_id.is.null,branch_id.eq.${a.branchId}`).eq("is_active", true).order("name")), [a.orgId, a.branchId]);
  useEffect(() => { const pid = sp.get("patient"); if (pid) supabase.from("patients").select(PATIENT_COLS).eq("id", pid).single().then(({ data }) => data && setPatient(data as PatientLite)); }, [sp]);
  async function loadSlots() { if (!doctor) return setSlots(null); try { const r = await slotsFor(doctor, date); setSlots(r.slots); setOnLeave(r.onLeave); } catch (e) { setMsg({ k: "error", t: friendlyError(e) }); } }
  useEffect(() => { loadSlots(); /* eslint-disable-next-line */ }, [doctor, date]);

  const PAGE = 25;
  const list = useLoad(async () => {
    let q = supabase.from("appointments").select("id, appt_date, slot_start, kind, status, token_no, cancel_reason, visit_id, patient_id, doctor_id, patients(id, uhid, full_name, sex, dob, mobile), doctors(name)", { count: "exact" })
      .eq("branch_id", a.branchId!).eq("appt_date", listDate);
    if (listDoc) q = q.eq("doctor_id", listDoc);
    if (listStatus) q = q.eq("status", listStatus);
    const r = await q.order("slot_start", { ascending: true, nullsFirst: false }).order("token_no").range(page * PAGE, page * PAGE + PAGE - 1);
    if (r.error) throw r.error;
    return { rows: r.data as any[], total: r.count ?? 0 };
  }, [a.branchId, listDate, listDoc, listStatus, page]);

  async function book(t: string) {
    if (!patient) return setMsg({ k: "error", t: "Choose a patient first." });
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("appointments").insert({ org_id: a.orgId, branch_id: a.branchId, patient_id: patient.id, doctor_id: doctor, appt_date: date, slot_start: t, kind });
    setBusy(false);
    if (error) { setMsg({ k: "error", t: friendlyError(error) }); loadSlots(); return; }
    setMsg({ k: "success", t: `Booked ${patient.full_name} on ${fmtDay(date)} at ${fmtTime(t)}.` });
    loadSlots(); if (listDate === date) list.reload();
  }
  async function act(fn: () => PromiseLike<{ error: any; data?: any }>, ok: (d: any) => string) {
    setMsg(null); const { error, data } = await fn();
    if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setMsg({ k: "success", t: ok(data) }); list.reload(); loadSlots(); }
  }

  return (
    <div>
      <PageHeader title="Appointments" subtitle={a.currentBranch?.name} actions={<><Link to="/queue" className="btn-secondary">Live queue</Link><Link to="/appointments/displays" className="btn-secondary">Waiting-room screens</Link></>} />
      {msg && <div className="mb-4"><Alert kind={msg.k}>{msg.t}</Alert></div>}
      {canCreate && (
        <section className="card mb-6 p-4" aria-label="Book appointment">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="md:col-span-2">{patient ? (
              <div><p className="label">Patient</p><p className="text-sm"><strong>{patient.full_name}</strong> · {patient.uhid} · {patient.sex[0].toUpperCase()}/{ageOf(patient.dob)} <button className="ml-2 underline" onClick={() => setPatient(null)}>change</button></p></div>
            ) : <PatientPicker onSelect={setPatient} autoFocus />}</div>
            <div><label className="label" htmlFor="bd">Doctor</label><select id="bd" className="input" value={doctor} onChange={(e) => setDoctor(e.target.value)}><option value="">Choose…</option>{(docs.data as any[] ?? []).map((d) => <option key={d.id} value={d.id}>{d.name} · {d.specialty}</option>)}</select></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="label" htmlFor="bdt">Date</label><input id="bdt" type="date" min={todayIST()} className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
              <div><label className="label" htmlFor="bk">Type</label><select id="bk" className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="scheduled">New</option><option value="follow_up">Follow-up</option></select></div>
            </div>
          </div>
          {doctor && (
            <div className="mt-4">
              {onLeave ? <Alert kind="warn">The doctor is on leave on {fmtDay(date)}.</Alert> : !slots ? null : slots.length === 0 ? <Alert kind="info">No OPD session on {fmtDay(date)}.</Alert> : (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Slots">
                  {slots.map((s) => {
                    const past = date === todayIST() && s.time < new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
                    return <button key={s.time} disabled={s.taken || past || busy} onClick={() => book(s.time)} className={`rounded-lg border px-3 py-1.5 text-sm ${s.taken ? "border-slate-200 bg-slate-100 text-slate-400 line-through" : past ? "border-slate-200 text-slate-300" : "border-brand-600 text-brand-800 hover:bg-brand-50"}`}>{fmtTime(s.time)}</button>;
                  })}
                </div>)}
            </div>)}
        </section>
      )}
      <section className="card" aria-label="Appointments list">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
          <button className="btn-ghost px-2" onClick={() => { setListDate(addDays(listDate, -1)); setPage(0); }} aria-label="Previous day">‹</button>
          <input type="date" className="input w-auto" value={listDate} onChange={(e) => { setListDate(e.target.value); setPage(0); }} aria-label="List date" />
          <button className="btn-ghost px-2" onClick={() => { setListDate(addDays(listDate, 1)); setPage(0); }} aria-label="Next day">›</button>
          <select className="input w-auto" value={listDoc} onChange={(e) => { setListDoc(e.target.value); setPage(0); }} aria-label="Doctor filter"><option value="">All doctors</option>{(docs.data as any[] ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          <select className="input w-auto" value={listStatus} onChange={(e) => { setListStatus(e.target.value); setPage(0); }} aria-label="Status filter"><option value="">All statuses</option>{["booked", "checked_in", "in_consult", "completed", "cancelled", "no_show"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select>
        </div>
        <Loadable loading={list.loading && !list.data} error={list.error} onRetry={list.reload} empty={list.data?.rows.length === 0} emptyTitle={`No appointments on ${fmtDay(listDate)}`}>
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">Time</th><th className="th">Token</th><th className="th">Patient</th><th className="th">Doctor</th><th className="th">Status</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">{list.data?.rows.map((r) => (
              <tr key={r.id}>
                <td className="td">{r.slot_start ? fmtTime(r.slot_start) : "Walk-in"}{r.kind === "follow_up" && <span className="ml-1 text-xs text-slate-500">(F/U)</span>}</td>
                <td className="td font-semibold">{r.token_no ?? "—"}</td>
                <td className="td"><Link className="hover:underline" to={`/patients/${r.patients?.id}`}>{r.patients?.full_name}</Link><p className="text-xs text-slate-500">{r.patients?.uhid}</p></td>
                <td className="td">{r.doctors?.name}</td>
                <td className="td"><StatusBadge s={r.status} />{r.cancel_reason && <p className="text-xs text-slate-500">{r.cancel_reason}</p>}</td>
                <td className="td whitespace-nowrap text-right">
                  {canEdit && r.status === "booked" && r.appt_date === todayIST() && <button className="btn-primary px-2 py-1 text-xs" onClick={() => act(() => supabase.rpc("check_in", { _appt: r.id }), (t) => `Checked in. Token ${t}.`)}>Check in</button>}
                  {canEdit && r.status === "booked" && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setResched(r)}>Reschedule</button>}
                  {canEdit && r.status === "booked" && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setCancel(r)}>Cancel</button>}
                  {canEdit && r.status === "booked" && r.appt_date <= todayIST() && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => act(() => supabase.from("appointments").update({ status: "no_show" }).eq("id", r.id), () => "Marked as no-show.")}>No-show</button>}
                  {canCreate && r.status === "completed" && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => { setPatient(r.patients); setDoctor(r.doctor_id); setKind("follow_up"); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Book follow-up</button>}
                </td>
              </tr>))}</tbody></table></div>
        </Loadable>
        <Pagination page={page} pageSize={PAGE} total={list.data?.total ?? 0} onPage={setPage} />
      </section>
      {cancel && <CancelModal appt={cancel} onClose={() => setCancel(null)} onDone={() => { setCancel(null); list.reload(); loadSlots(); setMsg({ k: "success", t: "Appointment cancelled." }); }} />}
      {resched && <ReschedModal appt={resched} onClose={() => setResched(null)} onDone={(d, t) => { setResched(null); list.reload(); loadSlots(); setMsg({ k: "success", t: `Moved to ${fmtDay(d)} at ${fmtTime(t)}.` }); }} />}
    </div>
  );
}

function CancelModal({ appt, onClose, onDone }: { appt: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState(""); const [err, setErr] = useState("");
  async function go() {
    if (reason.trim().length < 3) return setErr("Give a reason.");
    const { error } = await supabase.from("appointments").update({ status: "cancelled", cancel_reason: reason.trim() }).eq("id", appt.id);
    if (error) setErr(friendlyError(error)); else onDone();
  }
  return (
    <Modal title="Cancel appointment" onClose={onClose}>
      <div className="space-y-3"><p className="text-sm">{appt.patients?.full_name} · {fmtDay(appt.appt_date)} {fmtTime(appt.slot_start)}</p>
        <label className="label" htmlFor="cr">Reason *</label><input id="cr" className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
        {err && <Alert kind="error">{err}</Alert>}<button className="btn-primary w-full" onClick={go}>Cancel appointment</button></div>
    </Modal>
  );
}
function ReschedModal({ appt, onClose, onDone }: { appt: any; onClose: () => void; onDone: (d: string, t: string) => void }) {
  const [date, setDate] = useState(appt.appt_date < todayIST() ? todayIST() : appt.appt_date); const [slots, setSlots] = useState<Slot[] | null>(null); const [err, setErr] = useState("");
  useEffect(() => { slotsFor(appt.doctor_id, date).then((r) => setSlots(r.slots)).catch((e) => setErr(friendlyError(e))); }, [date, appt.doctor_id]);
  async function pick(t: string) {
    const { error } = await supabase.rpc("reschedule_appointment", { _appt: appt.id, _date: date, _slot: t });
    if (error) setErr(friendlyError(error)); else onDone(date, t);
  }
  return (
    <Modal title="Reschedule" onClose={onClose}>
      <div className="space-y-3"><input type="date" min={todayIST()} className="input" value={date} onChange={(e) => setDate(e.target.value)} aria-label="New date" />
        {slots && (slots.length === 0 ? <p className="text-sm text-slate-500">No session that day.</p> : <div className="flex flex-wrap gap-2">{slots.map((s) => <button key={s.time} disabled={s.taken} onClick={() => pick(s.time)} className={`rounded border px-2 py-1 text-sm ${s.taken ? "text-slate-300 line-through" : "border-brand-600 hover:bg-brand-50"}`}>{fmtTime(s.time)}</button>)}</div>)}
        {err && <Alert kind="error">{err}</Alert>}</div>
    </Modal>
  );
}
