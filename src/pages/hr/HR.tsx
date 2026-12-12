import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { addDays, fmtDay, fmtTime, friendlyError, todayIST } from "../../lib/format";
import { Alert, Badge, Field, Loadable, Modal, PageHeader, StatusBadge, Tabs } from "../../components/ui";
import CsvImport from "../../components/CsvImport";

const CAT: Record<string, string> = { doctor: "Doctor", nurse: "Nurse", technician: "Technician", pharmacist: "Pharmacist", admin: "Admin", support: "Support" };
const CRED: Record<string, string> = { registration: "Council registration", licence: "Licence", certification: "Certification", bls: "BLS", acls: "ACLS", other: "Other" };
const LEAVE: Record<string, string> = { casual: "Casual", sick: "Sick", earned: "Earned", maternity: "Maternity", paternity: "Paternity", unpaid: "Unpaid", other: "Other" };

export default function HR() {
  const a = useAuth(); const [tab, setTab] = useState("staff");
  return <div><PageHeader title="HR & rosters" subtitle={a.currentBranch?.name} />
    <Tabs value={tab} onChange={setTab} tabs={[{ key: "staff", label: "Staff" }, { key: "alerts", label: "Credential alerts" }, { key: "roster", label: "Roster" }, { key: "swaps", label: "Swap requests" }, { key: "attendance", label: "Attendance" }, { key: "leave", label: "Leave" }]} />
    {tab === "staff" && <Staff />}{tab === "alerts" && <Alerts />}{tab === "roster" && <Roster />}{tab === "swaps" && <Swaps />}{tab === "attendance" && <Attendance />}{tab === "leave" && <Leave />}</div>;
}

function useStaff(n = 0) { const a = useAuth(); return useLoad(async () => ((await supabase.from("staff").select("*, departments(name)").eq("branch_id", a.branchId!).order("full_name")).data ?? []) as any[], [a.branchId, n]); }

function Staff() {
  const a = useAuth(); const [n, setN] = useState(0); const s = useStaff(n); const [q, setQ] = useState(""); const [add, setAdd] = useState(false); const [open, setOpen] = useState<any>(null);
  const list = (s.data ?? []).filter((x) => !q || (x.full_name + x.employee_code).toLowerCase().includes(q.toLowerCase()));
  return <div><div className="mb-3 flex flex-wrap gap-2"><input className="input w-64" placeholder="Search name or code" aria-label="Search staff" value={q} onChange={(e) => setQ(e.target.value)} />{a.can("hr", "create") && <button className="btn-primary" onClick={() => setAdd(true)}>Add staff</button>}</div>
    <Loadable loading={s.loading} error={s.error} empty={list.length === 0} emptyTitle="No staff yet">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Department</th><th>Signing</th><th /></tr></thead>
        <tbody>{list.map((x) => <tr key={x.id} className={x.is_active ? "" : "opacity-50"}><td className="font-mono text-xs">{x.employee_code}</td><td>{x.full_name}<p className="text-xs text-slate-500">{x.designation}</p></td><td>{CAT[x.category]}</td><td>{x.departments?.name ?? "—"}</td>
          <td>{x.signing_suspended ? <Badge kind="red">suspended</Badge> : ["doctor", "nurse"].includes(x.category) ? <Badge kind="green">allowed if registration valid</Badge> : <span className="text-slate-400">—</span>}</td>
          <td><button className="btn-secondary py-1 text-xs" onClick={() => setOpen(x)}>Open</button></td></tr>)}</tbody></table></div></Loadable>
    {add && <AddStaff onClose={() => { setAdd(false); setN(n + 1); }} />}
    {open && <StaffDetail st={open} onClose={() => { setOpen(null); setN(n + 1); }} />}</div>;
}

function AddStaff({ onClose }: { onClose: () => void }) {
  const a = useAuth(); const [f, setF] = useState({ code: "", name: "", category: "nurse", designation: "", dept: "", phone: "", joined: "" }); const [err, setErr] = useState("");
  const depts = useLoad(async () => ((await supabase.from("departments").select("id, name").eq("org_id", a.orgId!).eq("is_active", true).order("name")).data ?? []) as any[], [a.orgId]);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save() { const { error } = await supabase.from("staff").insert({ org_id: a.orgId, branch_id: a.branchId, employee_code: f.code.trim().toUpperCase(), full_name: f.name.trim(), category: f.category, designation: f.designation || null, department_id: f.dept || null, phone: f.phone || null, joined_on: f.joined || null }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title="Add staff member" onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <div className="grid gap-3 sm:grid-cols-3"><Field label="Employee code" htmlFor="c"><input id="c" className="input" value={f.code} onChange={set("code")} /></Field><div className="sm:col-span-2"><Field label="Full name" htmlFor="n"><input id="n" className="input" value={f.name} onChange={set("name")} /></Field></div>
      <Field label="Category" htmlFor="ct"><select id="ct" className="input" value={f.category} onChange={set("category")}>{Object.entries(CAT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field><Field label="Designation" htmlFor="d"><input id="d" className="input" value={f.designation} onChange={set("designation")} /></Field>
      <Field label="Department" htmlFor="dp"><select id="dp" className="input" value={f.dept} onChange={set("dept")}><option value="">—</option>{(depts.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Mobile" htmlFor="p" hint="10 digits"><input id="p" className="input" inputMode="tel" value={f.phone} onChange={set("phone")} /></Field><Field label="Joined on" htmlFor="j"><input id="j" type="date" className="input" value={f.joined} onChange={set("joined")} /></Field></div>
    {["doctor", "nurse"].includes(f.category) && <p className="mt-2 text-xs text-amber-700">Doctors and nurses cannot sign clinical records until a valid council registration is added.</p>}
    <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.code.trim() || !f.name.trim()} onClick={save}>Save</button></div></Modal>;
}

function StaffDetail({ st, onClose }: { st: any; onClose: () => void }) {
  const a = useAuth(); const [n, setN] = useState(0); const [err, setErr] = useState(""); const can = a.can("hr", "edit");
  const c = useLoad(async () => ((await supabase.from("staff_credentials").select("*").eq("staff_id", st.id).order("valid_until", { nullsFirst: false })).data ?? []) as any[], [st.id, n]);
  const [f, setF] = useState({ kind: "registration", issuer: "", number: "", from: "", until: "", clinical: true }); const [susp, setSusp] = useState(st.suspension_note ?? "");
  async function addCred() { setErr(""); const { error } = await supabase.from("staff_credentials").insert({ org_id: st.org_id, branch_id: st.branch_id, staff_id: st.id, kind: f.kind, issuer: f.issuer || null, number: f.number.trim(), valid_from: f.from || null, valid_until: f.until || null, is_clinical_registration: f.kind === "registration" && f.clinical }); if (error) setErr(friendlyError(error)); else { setF({ ...f, number: "", until: "", from: "" }); setN(n + 1); } }
  async function retire(x: any) { const { error } = await supabase.from("staff_credentials").update({ is_active: false }).eq("id", x.id); if (error) setErr(friendlyError(error)); else setN(n + 1); }
  async function verify(x: any) { const { error } = await supabase.from("staff_credentials").update({ verified: true, verified_at: new Date().toISOString() }).eq("id", x.id); if (error) setErr(friendlyError(error)); else setN(n + 1); }
  async function suspend(on: boolean) { if (on && !susp.trim()) return setErr("Give a reason for suspending signing"); const { error } = await supabase.from("staff").update({ signing_suspended: on, suspension_note: on ? susp.trim() : null }).eq("id", st.id); if (error) setErr(friendlyError(error)); else onClose(); }
  async function active(on: boolean) { const { error } = await supabase.from("staff").update({ is_active: on }).eq("id", st.id); if (error) setErr(friendlyError(error)); else onClose(); }
  const today = todayIST();
  return <Modal title={`${st.full_name} · ${st.employee_code}`} onClose={onClose} wide>{err && <Alert kind="error">{err}</Alert>}
    <p className="text-sm text-slate-600">{CAT[st.category]}{st.designation ? ` · ${st.designation}` : ""}{st.phone ? ` · ${st.phone}` : ""}{st.joined_on ? ` · joined ${fmtDay(st.joined_on)}` : ""}{st.user_id ? " · has a CureOS login" : " · no login linked"}</p>
    <h3 className="mt-4 font-medium">Credentials</h3>
    <Loadable loading={c.loading} error={c.error} empty={(c.data ?? []).length === 0} emptyTitle="No credentials on file"><table className="table"><thead><tr><th>Type</th><th>Number</th><th>Issuer</th><th>Valid until</th><th /></tr></thead>
      <tbody>{(c.data ?? []).map((x) => <tr key={x.id} className={x.is_active ? "" : "opacity-50"}><td>{CRED[x.kind]}{x.is_clinical_registration && <> <Badge kind="blue">clinical</Badge></>}</td><td>{x.number}{x.verified && <> <Badge kind="green">verified</Badge></>}</td><td>{x.issuer ?? "—"}</td>
        <td>{x.valid_until ? <>{fmtDay(x.valid_until)} {x.valid_until < today && <Badge kind="red">expired</Badge>}</> : "No expiry"}</td>
        <td className="space-x-1 whitespace-nowrap">{can && x.is_active && !x.verified && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => verify(x)}>Mark verified</button>}{can && x.is_active && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => retire(x)}>Retire</button>}</td></tr>)}</tbody></table></Loadable>
    {can && <div className="mt-3 grid gap-2 rounded border border-slate-200 p-3 sm:grid-cols-6"><select className="input" aria-label="Type" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(CRED).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <input className="input" placeholder="Number" aria-label="Number" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /><input className="input" placeholder="Issuer (e.g. NMC, state council)" aria-label="Issuer" value={f.issuer} onChange={(e) => setF({ ...f, issuer: e.target.value })} />
      <input type="date" className="input" aria-label="Valid from" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /><input type="date" className="input" aria-label="Valid until" value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /><button className="btn-primary" disabled={!f.number.trim()} onClick={addCred}>Add</button>
      {f.kind === "registration" && <label className="flex items-center gap-1 text-sm sm:col-span-6"><input type="checkbox" checked={f.clinical} onChange={(e) => setF({ ...f, clinical: e.target.checked })} /> This is the registration that allows clinical signing</label>}</div>}
    {can && <><h3 className="mt-4 font-medium">Signing</h3>{st.signing_suspended ? <div className="flex items-center gap-2"><Alert kind="warn">Signing suspended: {st.suspension_note}</Alert><button className="btn-secondary" onClick={() => suspend(false)}>Lift suspension</button></div>
      : <div className="flex gap-2"><input className="input" placeholder="Reason for suspending signing" aria-label="Suspension reason" value={susp} onChange={(e) => setSusp(e.target.value)} /><button className="btn-secondary" onClick={() => suspend(true)}>Suspend signing</button></div>}
      <div className="mt-4 flex justify-end"><button className="btn-ghost text-sm" onClick={() => active(!st.is_active)}>{st.is_active ? "Mark as left / inactive" : "Restore"}</button></div></>}
  </Modal>;
}

function Alerts() {
  const a = useAuth();
  const d = useLoad(async () => ((await supabase.from("credential_alerts").select("*").eq("branch_id", a.branchId!).order("valid_until")).data ?? []) as any[], [a.branchId]);
  return <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No credentials expired or expiring in the next 60 days">
    <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Staff</th><th>Credential</th><th>Valid until</th><th>State</th></tr></thead>
      <tbody>{(d.data ?? []).map((x) => <tr key={x.id}><td>{x.full_name}<p className="text-xs text-slate-500">{x.employee_code} · {CAT[x.category]}</p></td><td>{CRED[x.kind]} {x.number}{x.is_clinical_registration && <p className="text-xs text-red-700">{x.state === "expired" ? "Clinical signing is blocked" : "Signing will be blocked on expiry"}</p>}</td>
        <td>{fmtDay(x.valid_until)}</td><td>{x.state === "expired" ? <Badge kind="red">expired {-x.days_left} d ago</Badge> : <Badge kind="amber">{x.days_left} days left</Badge>}</td></tr>)}</tbody></table></div></Loadable>;
}

function monday(d: string) { const x = new Date(d + "T00:00:00Z"); const wd = (x.getUTCDay() + 6) % 7; return addDays(d, -wd); }

function Roster() {
  const a = useAuth(); const [wk, setWk] = useState(monday(todayIST())); const [n, setN] = useState(0); const [cell, setCell] = useState<{ staff: any; date: string; entry?: any } | null>(null); const s = useStaff();
  const days = Array.from({ length: 7 }, (_, i) => addDays(wk, i));
  const shifts = useLoad(async () => ((await supabase.from("shifts").select("*").eq("branch_id", a.branchId!).eq("is_active", true).order("starts")).data ?? []) as any[], [a.branchId]);
  const r = useLoad(async () => ((await supabase.from("roster_entries").select("*, shifts(name, starts, ends)").eq("branch_id", a.branchId!).gte("duty_date", days[0]).lte("duty_date", days[6]).neq("status", "cancelled")).data ?? []) as any[], [a.branchId, wk, n]);
  const staff = (s.data ?? []).filter((x) => x.is_active);
  return <div><div className="mb-3 flex flex-wrap items-center gap-2"><button className="btn-secondary" onClick={() => setWk(addDays(wk, -7))}>← Previous</button><span className="font-medium">Week of {fmtDay(wk)}</span><button className="btn-secondary" onClick={() => setWk(addDays(wk, 7))}>Next →</button><button className="btn-ghost" onClick={() => setWk(monday(todayIST()))}>This week</button></div>
    <Loadable loading={s.loading || r.loading || shifts.loading} error={s.error || r.error || shifts.error} empty={staff.length === 0} emptyTitle="Add staff first">
      {(shifts.data ?? []).length === 0 && <Alert kind="warn">No shifts are set up for this branch yet.</Alert>}
      <div className="card overflow-x-auto"><table className="table text-sm"><thead><tr><th>Staff</th>{days.map((d) => <th key={d} className={d === todayIST() ? "bg-brand-50" : ""}>{new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" })}<br />{fmtDay(d).slice(0, 6)}</th>)}</tr></thead>
        <tbody>{staff.map((st) => <tr key={st.id}><td className="whitespace-nowrap">{st.full_name}<p className="text-xs text-slate-500">{CAT[st.category]}</p></td>
          {days.map((d) => { const e = (r.data ?? []).find((x) => x.staff_id === st.id && x.duty_date === d); return <td key={d} className="p-1">
            <button className={`w-full rounded px-1 py-1 text-xs ${e ? (e.status === "on_leave" ? "bg-amber-100" : "bg-blue-100") : "text-slate-300 hover:bg-slate-50"}`} disabled={!a.can("hr", "edit") && !e} onClick={() => setCell({ staff: st, date: d, entry: e })}>{e ? (e.status === "on_leave" ? "Leave" : e.shifts.name) : "+"}</button></td>; })}</tr>)}</tbody></table></div></Loadable>
    {cell && <RosterCell c={cell} shifts={shifts.data ?? []} staff={staff} onClose={() => { setCell(null); setN(n + 1); }} />}</div>;
}

function RosterCell({ c, shifts, staff, onClose }: { c: { staff: any; date: string; entry?: any }; shifts: any[]; staff: any[]; onClose: () => void }) {
  const a = useAuth(); const [shift, setShift] = useState(c.entry?.shift_id ?? shifts[0]?.id ?? ""); const [cover, setCover] = useState(""); const [reason, setReason] = useState(""); const [err, setErr] = useState("");
  async function save() { setErr(""); const r = c.entry ? await supabase.from("roster_entries").update({ shift_id: shift }).eq("id", c.entry.id) : await supabase.from("roster_entries").insert({ org_id: a.orgId, branch_id: a.branchId, staff_id: c.staff.id, duty_date: c.date, shift_id: shift }); if (r.error) setErr(friendlyError(r.error)); else onClose(); }
  async function remove() { const { error } = await supabase.from("roster_entries").update({ status: "cancelled" }).eq("id", c.entry.id); if (error) setErr(friendlyError(error)); else onClose(); }
  async function swap() { const { error } = await supabase.rpc("request_swap", { _entry_a: c.entry.id, _cover_staff: cover, _entry_b: null, _reason: reason }); if (error) setErr(friendlyError(error)); else onClose(); }
  return <Modal title={`${c.staff.full_name} · ${fmtDay(c.date)}`} onClose={onClose}>{err && <Alert kind="error">{err}</Alert>}
    {a.can("hr", "edit") && c.entry?.status !== "on_leave" && <><Field label="Shift" htmlFor="sh"><select id="sh" className="input" value={shift} onChange={(e) => setShift(e.target.value)}>{shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({fmtTime(s.starts)}–{fmtTime(s.ends)})</option>)}</select></Field>
      <div className="mt-3 flex justify-end gap-2">{c.entry && <button className="btn-ghost" onClick={remove}>Remove from roster</button>}<button className="btn-primary" disabled={!shift} onClick={save}>Save</button></div></>}
    {c.entry && c.entry.status === "scheduled" && <div className="mt-4 border-t border-slate-100 pt-3"><h3 className="mb-2 font-medium">Request cover</h3>
      <Field label="Colleague who will cover" htmlFor="cv"><select id="cv" className="input" value={cover} onChange={(e) => setCover(e.target.value)}><option value="">Choose…</option>{staff.filter((x) => x.id !== c.staff.id && x.category === c.staff.category).map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select></Field>
      <Field label="Reason" htmlFor="rs"><input id="rs" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="mt-3 flex justify-end"><button className="btn-secondary" disabled={!cover || !reason.trim()} onClick={swap}>Send for approval</button></div></div>}</Modal>;
}

function Swaps() {
  const a = useAuth(); const [n, setN] = useState(0); const [err, setErr] = useState("");
  const d = useLoad(async () => ((await supabase.from("shift_swaps").select("*, a:entry_a(duty_date, staff(full_name), shifts(name)), cover:cover_staff_id(full_name)").eq("branch_id", a.branchId!).order("requested_at", { ascending: false }).limit(100)).data ?? []) as any[], [a.branchId, n]);
  async function decide(s: any, ok: boolean) { setErr(""); const note = ok ? "" : prompt("Reason for rejecting") ?? ""; if (!ok && !note.trim()) return; const { error } = await supabase.rpc("decide_swap", { _swap: s.id, _approve: ok, _note: note }); if (error) setErr(friendlyError(error)); else setN(n + 1); }
  return <div>{err && <Alert kind="error">{err}</Alert>}<Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No swap requests">
    <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Shift</th><th>From</th><th>Covered by</th><th>Reason</th><th>Status</th><th /></tr></thead>
      <tbody>{(d.data ?? []).map((s) => <tr key={s.id}><td>{fmtDay(s.a?.duty_date)} · {s.a?.shifts?.name}</td><td>{s.a?.staff?.full_name}</td><td>{s.cover?.full_name}</td><td className="text-sm">{s.reason}{s.decision_note && <p className="text-xs text-slate-500">{s.decision_note}</p>}</td><td><StatusBadge s={s.status} /></td>
        <td className="space-x-1 whitespace-nowrap">{s.status === "pending" && a.can("hr", "approve") && <><button className="btn-secondary py-1 text-xs" onClick={() => decide(s, true)}>Approve</button><button className="btn-ghost py-1 text-xs" onClick={() => decide(s, false)}>Reject</button></>}</td></tr>)}</tbody></table></div></Loadable></div>;
}

function Attendance() {
  const a = useAuth(); const [day, setDay] = useState(todayIST()); const [imp, setImp] = useState(false); const [n, setN] = useState(0);
  const d = useLoad(async () => ((await supabase.from("attendance").select("*, staff(full_name, employee_code)").eq("branch_id", a.branchId!).eq("att_date", day).order("in_time")).data ?? []) as any[], [a.branchId, day, n]);
  const r = useLoad(async () => ((await supabase.from("roster_entries").select("staff_id, staff(full_name), shifts(name)").eq("branch_id", a.branchId!).eq("duty_date", day).eq("status", "scheduled")).data ?? []) as any[], [a.branchId, day]);
  const missing = (r.data ?? []).filter((x) => !(d.data ?? []).some((y) => y.staff_id === x.staff_id));
  return <div><div className="mb-3 flex flex-wrap items-end gap-2"><Field label="Date" htmlFor="ad"><input id="ad" type="date" className="input" value={day} max={todayIST()} onChange={(e) => setDay(e.target.value)} /></Field>{a.can("hr", "edit") && <button className="btn-primary" onClick={() => setImp(true)}>Import from biometric CSV</button>}</div>
    {missing.length > 0 && day <= todayIST() && <Alert kind="warn">Rostered but no attendance: {missing.map((x) => `${x.staff.full_name} (${x.shifts.name})`).join(", ")}</Alert>}
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No attendance recorded for this day">
      <div className="card mt-3 overflow-x-auto"><table className="table"><thead><tr><th>Staff</th><th>In</th><th>Out</th><th>Status</th><th>Source</th></tr></thead>
        <tbody>{(d.data ?? []).map((x) => <tr key={x.id}><td>{x.staff.full_name}<p className="text-xs text-slate-500">{x.staff.employee_code}</p></td><td>{fmtTime(x.in_time)}</td><td>{fmtTime(x.out_time)}</td><td>{x.status.replace("_", " ")}</td><td>{x.source}</td></tr>)}</tbody></table></div></Loadable>
    {imp && <CsvImport title="Attendance" onClose={() => { setImp(false); setN(n + 1); }}
      columns={[{ key: "employee_code", label: "Employee code", required: true }, { key: "date", label: "Date", required: true, validate: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) ? null : "Date must be YYYY-MM-DD" },
        { key: "in", label: "In time", validate: (v) => /^\d{1,2}:\d{2}$/.test(v) ? null : "Time must be HH:MM" }, { key: "out", label: "Out time", validate: (v) => /^\d{1,2}:\d{2}$/.test(v) ? null : "Time must be HH:MM" },
        { key: "status", label: "Status", validate: (v) => ["present", "absent", "half_day", "leave"].includes(v) ? null : "Status must be present, absent, half_day or leave" }]}
      onImport={async (row) => { const { data, error } = await supabase.rpc("import_attendance", { _branch: a.branchId, _rows: [row] }); if (error) throw error; const e = (data as any)?.errors?.[0]; if (e) throw new Error(e.error); }} />}
  </div>;
}

function Leave() {
  const a = useAuth(); const [n, setN] = useState(0); const s = useStaff(); const [f, setF] = useState({ staff: "", type: "casual", from: todayIST(), to: todayIST(), reason: "" }); const [err, setErr] = useState("");
  const d = useLoad(async () => ((await supabase.from("leave_requests").select("*, staff(full_name, employee_code)").eq("branch_id", a.branchId!).order("requested_at", { ascending: false }).limit(200)).data ?? []) as any[], [a.branchId, n]);
  async function req() { setErr(""); const { error } = await supabase.rpc("request_leave", { _staff: f.staff, _type: f.type, _from: f.from, _to: f.to, _reason: f.reason }); if (error) setErr(friendlyError(error)); else { setF({ ...f, reason: "" }); setN(n + 1); } }
  async function decide(l: any, ok: boolean) { setErr(""); const note = ok ? "" : prompt("Reason for rejecting") ?? ""; if (!ok && !note.trim()) return; const { error } = await supabase.rpc("decide_leave", { _leave: l.id, _approve: ok, _note: note }); if (error) setErr(friendlyError(error)); else setN(n + 1); }
  return <div>{err && <Alert kind="error">{err}</Alert>}
    <div className="card mb-3 flex flex-wrap items-end gap-2 p-3"><Field label="Staff" htmlFor="ls"><select id="ls" className="input" value={f.staff} onChange={(e) => setF({ ...f, staff: e.target.value })}><option value="">Choose…</option>{(s.data ?? []).filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select></Field>
      <Field label="Type" htmlFor="lt"><select id="lt" className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(LEAVE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="From" htmlFor="lf"><input id="lf" type="date" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field><Field label="To" htmlFor="lto"><input id="lto" type="date" className="input" value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
      <div className="min-w-[12rem] flex-1"><Field label="Reason" htmlFor="lr"><input id="lr" className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field></div><button className="btn-primary" disabled={!f.staff} onClick={req}>Request leave</button></div>
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No leave requests">
      <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Staff</th><th>Type</th><th>Dates</th><th>Reason</th><th>Status</th><th /></tr></thead>
        <tbody>{(d.data ?? []).map((l) => <tr key={l.id}><td>{l.staff.full_name}</td><td>{LEAVE[l.leave_type]}</td><td>{fmtDay(l.from_date)}{l.to_date !== l.from_date ? ` – ${fmtDay(l.to_date)}` : ""}</td><td className="text-sm">{l.reason}{l.decision_note && <p className="text-xs text-slate-500">{l.decision_note}</p>}</td><td><StatusBadge s={l.status} /></td>
          <td className="space-x-1 whitespace-nowrap">{l.status === "pending" && a.can("hr", "approve") && <><button className="btn-secondary py-1 text-xs" onClick={() => decide(l, true)}>Approve</button><button className="btn-ghost py-1 text-xs" onClick={() => decide(l, false)}>Reject</button></>}</td></tr>)}</tbody></table>
        <p className="p-3 text-xs text-slate-500">Approving leave marks the person's rostered shifts in that period as on leave.</p></div></Loadable></div>;
}
