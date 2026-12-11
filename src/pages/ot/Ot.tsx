import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { addDays, fmtDay, friendlyError, todayIST } from "../../lib/format";
import { Alert, Field, Loadable, Modal, PageHeader, StatusBadge, Tabs } from "../../components/ui";
import PatientPicker, { type PatientLite } from "../../components/PatientPicker";

const hm = (t: string) => new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

export default function Ot() {
  const a = useAuth(); const [tab, setTab] = useState("schedule"); const [book, setBook] = useState(false); const nav = useNavigate();
  return <div>
    <PageHeader title="Operation theatre" subtitle={a.currentBranch?.name} actions={a.can("ot", "create") && <button className="btn-primary" onClick={() => setBook(true)}>Book a case</button>} />
    <Tabs value={tab} onChange={setTab} tabs={[{ key: "schedule", label: "Schedule" }, { key: "util", label: "Utilisation" }]} />
    {tab === "schedule" ? <Schedule /> : <Utilisation />}
    {book && <Book onClose={() => setBook(false)} onDone={(id) => nav(`/ot/${id}`)} />}
  </div>;
}

function Schedule() {
  const a = useAuth(); const [day, setDay] = useState(todayIST());
  const d = useLoad(async () => {
    const from = new Date(`${day}T00:00:00+05:30`).toISOString(), to = new Date(`${addDays(day, 1)}T00:00:00+05:30`).toISOString();
    const [r, c] = await Promise.all([
      supabase.from("ot_rooms").select("id, name").eq("branch_id", a.branchId!).eq("is_active", true).order("name"),
      supabase.from("ot_cases").select("id, case_no, room_id, procedure_name, side, priority, start_at, end_at, status, patients(full_name, uhid), surgeon:surgeon_id(name), anaes:anaesthetist_id(name)").eq("branch_id", a.branchId!).gte("start_at", from).lt("start_at", to).order("start_at")]);
    if (c.error) throw c.error; return { rooms: (r.data ?? []) as any[], cases: (c.data ?? []) as any[] };
  }, [a.branchId, day]);
  return <div className="mt-4">
    <div className="mb-3 flex items-center gap-2"><button className="btn-secondary px-2" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</button><input type="date" className="input w-auto" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Day" /><button className="btn-secondary px-2" onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</button><span className="text-sm text-slate-600">{fmtDay(day)}</span></div>
    <Loadable loading={d.loading} error={d.error} onRetry={d.reload}>{d.data && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {d.data.rooms.map((r) => { const cs = d.data!.cases.filter((c) => c.room_id === r.id); return <section key={r.id} className="card p-3"><h2 className="mb-2 font-semibold">{r.name}</h2>
        {cs.length === 0 ? <p className="text-sm text-slate-500">Free all day</p> : <ul className="space-y-2">{cs.map((c) => <li key={c.id} className={`rounded border p-2 text-sm ${c.status === "cancelled" ? "opacity-50" : ""} ${c.priority === "emergency" ? "border-red-300" : ""}`}>
          <div className="flex justify-between"><b>{hm(c.start_at)}–{hm(c.end_at)}</b><StatusBadge s={c.status} /></div>
          <Link className="text-blue-700 underline" to={`/ot/${c.id}`}>{c.procedure_name}{c.side && c.side !== "na" ? ` (${c.side})` : ""}</Link>
          <p className="text-xs text-slate-600">{c.patients.full_name} · {c.surgeon?.name}{c.anaes ? ` · anaes. ${c.anaes.name}` : ""}</p></li>)}</ul>}
      </section>; })}</div>}</Loadable>
  </div>;
}

function Utilisation() {
  const a = useAuth(); const [from, setFrom] = useState(addDays(todayIST(), -6)); const [to, setTo] = useState(todayIST());
  const d = useLoad(async () => { const r = await supabase.rpc("ot_utilisation", { _branch: a.branchId, _from: from, _to: to, _hours_per_day: 10 }); if (r.error) throw r.error; return r.data as any[]; }, [a.branchId, from, to]);
  return <div className="mt-4">
    <div className="mb-3 flex flex-wrap items-end gap-3"><Field label="From" htmlFor="uf"><input id="uf" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To" htmlFor="ut"><input id="ut" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>
    <Loadable loading={d.loading} error={d.error}><div className="card"><table className="table"><thead><tr><th>Room</th><th>Cases done</th><th>Cancelled</th><th>Booked (h)</th><th>In use (h)</th><th>Utilisation</th><th>Avg turnover</th></tr></thead>
      <tbody>{(d.data ?? []).map((r) => <tr key={r.room}><td>{r.room}</td><td>{r.cases}</td><td>{r.cancelled}</td><td>{(r.booked_min / 60).toFixed(1)}</td><td>{(r.used_min / 60).toFixed(1)}</td><td>{r.utilisation_pct ?? 0}%</td><td>{r.avg_turnover_min != null ? `${r.avg_turnover_min} min` : "—"}</td></tr>)}</tbody></table>
      <p className="p-3 text-xs text-slate-500">Utilisation = time patients were in the room ÷ 10 working hours a day. Turnover = gap between one patient leaving and the next entering the same room on the same day.</p></div></Loadable>
  </div>;
}

function Book({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const a = useAuth(); const [pt, setPt] = useState<PatientLite | null>(null); const [err, setErr] = useState("");
  const [f, setF] = useState({ room: "", surgeon: "", anaes: "", procedure: "", side: "na", anaesthesia: "GA", priority: "elective", date: todayIST(), start: "09:00", dur: "60" });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const l = useLoad(async () => { const [r, d] = await Promise.all([supabase.from("ot_rooms").select("id, name").eq("branch_id", a.branchId!).eq("is_active", true).order("name"), supabase.from("doctors").select("id, name").eq("org_id", a.orgId!).eq("is_active", true).order("name")]); return { rooms: r.data ?? [], docs: d.data ?? [] } as any; }, [a.branchId]);
  const adm = useLoad(async () => pt ? (await supabase.from("admissions").select("id, admission_no").eq("patient_id", pt.id).in("status", ["admitted", "discharge_ordered"]).maybeSingle()).data : null, [pt?.id]);
  async function save() {
    setErr(""); const start = new Date(`${f.date}T${f.start}:00+05:30`); const end = new Date(start.getTime() + Number(f.dur) * 60000);
    const { data, error } = await supabase.rpc("ot_book", { _branch: a.branchId, _patient: pt!.id, _adm: (adm.data as any)?.id ?? null, _room: f.room, _surgeon: f.surgeon, _anaes: f.anaes || null, _procedure: f.procedure, _side: f.side, _anaesthesia: f.anaesthesia, _priority: f.priority, _start: start.toISOString(), _end: end.toISOString() });
    if (error) setErr(friendlyError(error)); else onDone(data as string);
  }
  const docs = (l.data?.docs ?? []) as any[];
  return <Modal title="Book an OT case" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    {pt ? <p className="mb-2 text-sm">{pt.full_name} · {pt.uhid}{adm.data ? ` · admitted (${(adm.data as any).admission_no})` : " · day case"} <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setPt(null)}>Change</button></p> : <PatientPicker onSelect={setPt} autoFocus />}
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      <div className="sm:col-span-2"><Field label="Procedure" htmlFor="pr"><input id="pr" className="input" value={f.procedure} onChange={set("procedure")} /></Field></div>
      <Field label="Side" htmlFor="sd"><select id="sd" className="input" value={f.side} onChange={set("side")}><option value="na">Not applicable</option><option value="left">Left</option><option value="right">Right</option><option value="bilateral">Bilateral</option></select></Field>
      <Field label="Room" htmlFor="rm"><select id="rm" className="input" value={f.room} onChange={set("room")}><option value="">Choose…</option>{(l.data?.rooms ?? []).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
      <Field label="Surgeon" htmlFor="su"><select id="su" className="input" value={f.surgeon} onChange={set("surgeon")}><option value="">Choose…</option>{docs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Anaesthetist" htmlFor="an"><select id="an" className="input" value={f.anaes} onChange={set("anaes")}><option value="">None (local)</option>{docs.filter((x) => x.id !== f.surgeon).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Anaesthesia" htmlFor="at"><select id="at" className="input" value={f.anaesthesia} onChange={set("anaesthesia")}><option>GA</option><option>Spinal</option><option>Epidural</option><option>Regional block</option><option>Local</option><option>Sedation</option></select></Field>
      <Field label="Priority" htmlFor="py"><select id="py" className="input" value={f.priority} onChange={set("priority")}><option value="elective">Elective</option><option value="emergency">Emergency</option></select></Field>
      <Field label="Date" htmlFor="dt"><input id="dt" type="date" className="input" value={f.date} onChange={set("date")} /></Field>
      <Field label="Start" htmlFor="st"><input id="st" type="time" className="input" value={f.start} onChange={set("start")} /></Field>
      <Field label="Duration (min)" htmlFor="du"><input id="du" type="number" min={15} step={15} className="input" value={f.dur} onChange={set("dur")} /></Field></div>
    <p className="mt-2 text-xs text-slate-500">Booking is refused if the room, surgeon or anaesthetist is already booked for an overlapping time.</p>
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!pt || !f.room || !f.surgeon || !f.procedure.trim()} onClick={save}>Book</button></div></Modal>;
}
