import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useInterval, useLoad, must } from "../../lib/hooks";
import { ageOf, fmtDateTime, friendlyError } from "../../lib/format";
import { Alert, Field, Loadable, Modal, PageHeader, Pagination, StatusBadge, Tabs } from "../../components/ui";
import PatientPicker, { type PatientLite } from "../../components/PatientPicker";

const COLORS: Record<string, string> = { vacant: "border-green-300 bg-green-50", occupied: "border-blue-300 bg-blue-50", reserved: "border-amber-300 bg-amber-50", cleaning: "border-purple-300 bg-purple-50", blocked: "border-slate-300 bg-slate-100 text-slate-500" };

export default function Ipd() {
  const a = useAuth(); const [tab, setTab] = useState("board");
  return (
    <div>
      <PageHeader title="Admissions & beds" subtitle={a.currentBranch?.name} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: "board", label: "Bed board" }, { key: "list", label: "Admitted patients" }, ...(a.can("admin", "edit") ? [{ key: "settings", label: "Bed charge rule" }] : [])]} />
      {tab === "board" && <Board />}{tab === "list" && <AdmList />}{tab === "settings" && <Settings />}
    </div>
  );
}

function Board() {
  const a = useAuth(); const nav = useNavigate();
  const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null); const [sel, setSel] = useState<any>(null); const [admit, setAdmit] = useState<any>(null);
  const d = useLoad(async () => {
    const [w, b, s] = await Promise.all([
      supabase.from("wards").select("id, name, floor, room_classes(name)").eq("branch_id", a.branchId!).eq("is_active", true).order("name"),
      supabase.from("beds").select("id, code, status, status_note, status_at, ward_id").eq("branch_id", a.branchId!).eq("is_active", true).order("code"),
      supabase.from("bed_stays").select("bed_id, from_at, admissions(id, admission_no, status, patients(full_name, uhid, sex, dob))").eq("branch_id", a.branchId!).is("to_at", null),
    ]);
    if (w.error) throw w.error; if (b.error) throw b.error;
    const occ = new Map((s.data ?? []).map((x: any) => [x.bed_id, x]));
    return { wards: w.data as any[], beds: (b.data as any[]).map((x) => ({ ...x, stay: occ.get(x.id) })) };
  }, [a.branchId]);
  useInterval(() => d.reload(), 30_000);
  const counts = (d.data?.beds ?? []).reduce((m: any, b: any) => ({ ...m, [b.status]: (m[b.status] ?? 0) + 1 }), {});
  async function setStatus(b: any, status: string) {
    const note = ["reserved", "blocked"].includes(status) ? window.prompt(`Why is ${b.code} ${status}?`) : "";
    if (note === null) return;
    const { error } = await supabase.rpc("set_bed_status", { _bed: b.id, _status: status, _note: note });
    if (error) setMsg({ k: "error", t: friendlyError(error) }); else { setMsg({ k: "success", t: `${b.code} is now ${status}` }); setSel(null); d.reload(); }
  }
  return (
    <div className="mt-4">
      {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
      <div className="mb-3 flex flex-wrap gap-3 text-sm">{Object.keys(COLORS).map((k) => <span key={k} className={`rounded border px-2 py-0.5 ${COLORS[k]}`}>{k} {counts[k] ?? 0}</span>)}</div>
      <Loadable loading={d.loading} error={d.error} onRetry={d.reload} empty={(d.data?.wards ?? []).length === 0} emptyTitle="No wards set up. Add wards and beds in Masters & settings.">
        {(d.data?.wards ?? []).map((w) => (
          <section key={w.id} className="card mb-4 p-4"><h2 className="mb-2 font-semibold">{w.name} <span className="text-sm font-normal text-slate-500">{w.room_classes?.name}{w.floor ? ` · floor ${w.floor}` : ""}</span></h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">{d.data!.beds.filter((b) => b.ward_id === w.id).map((b) => (
              <button key={b.id} className={`rounded-lg border p-2 text-left text-sm ${COLORS[b.status]}`} onClick={() => b.stay ? nav(`/ipd/${b.stay.admissions.id}`) : setSel(b)} aria-label={`Bed ${b.code}, ${b.status}`}>
                <p className="font-semibold">{b.code}</p>
                {b.stay ? <><p className="truncate">{b.stay.admissions.patients.full_name}</p><p className="text-xs text-slate-500">{b.stay.admissions.admission_no}{b.stay.admissions.status === "discharge_ordered" ? " · discharging" : ""}</p></>
                  : <p className="text-xs capitalize">{b.status}{b.status_note ? `: ${b.status_note}` : ""}</p>}
              </button>))}</div>
          </section>))}
      </Loadable>
      {sel && <Modal title={`Bed ${sel.code}`} onClose={() => setSel(null)}>
        <p className="mb-3 text-sm">Status: <b>{sel.status}</b>{sel.status_note ? ` (${sel.status_note})` : ""} {sel.status_at && `since ${fmtDateTime(sel.status_at)}`}</p>
        <div className="flex flex-wrap gap-2">
          {a.can("ipd", "create") && ["vacant", "reserved"].includes(sel.status) && <button className="btn-primary" onClick={() => { setAdmit(sel); setSel(null); }}>Admit a patient here</button>}
          {a.can("ipd", "edit") && ["vacant", "reserved", "cleaning", "blocked"].filter((s) => s !== sel.status).map((s) => <button key={s} className="btn-secondary capitalize" onClick={() => setStatus(sel, s)}>Mark {s}</button>)}
        </div></Modal>}
      {admit && <Admit bed={admit} onClose={() => setAdmit(null)} onDone={(id) => nav(`/ipd/${id}`)} />}
    </div>
  );
}

function Admit({ bed, onClose, onDone }: { bed: any; onClose: () => void; onDone: (id: string) => void }) {
  const a = useAuth();
  const [p, setP] = useState<PatientLite | null>(null); const [doc, setDoc] = useState(""); const [dept, setDept] = useState(""); const [reason, setReason] = useState("");
  const [att, setAtt] = useState({ name: "", relation: "", mobile: "" }); const [cons, setCons] = useState({ given_by: "", relation: "self", witness: "" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const m = useLoad(async () => {
    const [d, dp] = await Promise.all([supabase.from("doctors").select("id, name").eq("org_id", a.orgId!).eq("is_active", true).order("name"), supabase.from("departments").select("id, name").eq("branch_id", a.branchId!).eq("is_active", true).order("name")]);
    return { docs: d.data ?? [], depts: dp.data ?? [] };
  }, [a.orgId, a.branchId]);
  async function save() {
    setErr(""); if (!p) return setErr("Choose the patient"); if (att.mobile && !/^\d{10}$/.test(att.mobile)) return setErr("Attendant mobile must be 10 digits");
    setBusy(true);
    const { data, error } = await supabase.rpc("admit_patient", { _branch: a.branchId, _patient: p.id, _bed: bed.id, _doctor: doc || null, _dept: dept || null, _reason: reason, _attendant: att, _consent: cons.given_by ? cons : null });
    setBusy(false); if (error) setErr(friendlyError(error)); else onDone(data as string);
  }
  return (
    <Modal title={`Admit to bed ${bed.code}`} onClose={onClose} wide>
      {err && <Alert kind="error">{err}</Alert>}
      {p ? <p className="mb-3 rounded bg-slate-50 p-2 text-sm"><b>{p.full_name}</b> · {p.uhid} · {p.sex}/{ageOf(p.dob)} <button className="btn-ghost px-2 text-xs" onClick={() => setP(null)}>Change</button></p> : <div className="mb-3"><PatientPicker onSelect={setP} autoFocus /></div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Admitting doctor" htmlFor="ad"><select id="ad" className="input" value={doc} onChange={(e) => setDoc(e.target.value)}><option value="">Choose…</option>{(m.data?.docs ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Department" htmlFor="adp"><select id="adp" className="input" value={dept} onChange={(e) => setDept(e.target.value)}><option value="">Choose…</option>{(m.data?.depts ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <div className="sm:col-span-2"><Field label="Reason for admission" htmlFor="ar"><input id="ar" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
        <Field label="Attendant name" htmlFor="an"><input id="an" className="input" value={att.name} onChange={(e) => setAtt({ ...att, name: e.target.value })} /></Field>
        <Field label="Relation" htmlFor="arl"><input id="arl" className="input" value={att.relation} onChange={(e) => setAtt({ ...att, relation: e.target.value })} /></Field>
        <Field label="Attendant mobile" htmlFor="am"><input id="am" className="input" inputMode="numeric" value={att.mobile} onChange={(e) => setAtt({ ...att, mobile: e.target.value })} /></Field>
        <Field label="General consent given by" htmlFor="cg" hint="Leave blank to record consent later"><input id="cg" className="input" value={cons.given_by} onChange={(e) => setCons({ ...cons, given_by: e.target.value })} /></Field>
        <Field label="Consent relation" htmlFor="cr"><input id="cr" className="input" value={cons.relation} onChange={(e) => setCons({ ...cons, relation: e.target.value })} /></Field>
        <Field label="Witness" htmlFor="cw"><input id="cw" className="input" value={cons.witness} onChange={(e) => setCons({ ...cons, witness: e.target.value })} /></Field>
      </div>
      <p className="mt-3 text-sm text-slate-500">Take the admission deposit at the cash desk once the IPD bill opens.</p>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Admit</button></div>
    </Modal>
  );
}

function AdmList() {
  const a = useAuth(); const [status, setStatus] = useState("active"); const [q, setQ] = useState(""); const [page, setPage] = useState(1); const PS = 25;
  const l = useLoad(async () => {
    let qy = supabase.from("admissions").select("id, admission_no, status, discharge_type, admitted_at, discharged_at, reason, patients!inner(full_name, uhid, sex, dob), doctors(name), bed_stays(to_at, beds(code))", { count: "exact" }).eq("branch_id", a.branchId!);
    qy = status === "active" ? qy.in("status", ["admitted", "discharge_ordered"]) : qy.eq("status", status);
    const s = q.trim().replace(/[%,()]/g, ""); if (s) qy = qy.or(`full_name.ilike.%${s}%,uhid.ilike.%${s}%`, { referencedTable: "patients" });
    const r = await qy.order("admitted_at", { ascending: false }).range((page - 1) * PS, page * PS - 1);
    if (r.error) throw r.error; return { rows: r.data as any[], total: r.count ?? 0 };
  }, [a.branchId, status, q, page]);
  return (
    <div className="card mt-4">
      <div className="flex flex-wrap gap-3 border-b p-4">
        <select className="input w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Status"><option value="active">In hospital</option><option value="discharged">Discharged</option><option value="cancelled">Cancelled</option></select>
        <input className="input w-64" placeholder="Name or UHID" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search" />
      </div>
      <Loadable loading={l.loading} error={l.error} onRetry={l.reload} empty={(l.data?.rows ?? []).length === 0} emptyTitle="No admissions">
        <table className="table"><thead><tr><th>Admission</th><th>Patient</th><th>Bed</th><th>Doctor</th><th>Admitted</th><th>Status</th></tr></thead>
          <tbody>{(l.data?.rows ?? []).map((r) => (
            <tr key={r.id}><td><Link className="text-blue-700 underline" to={`/ipd/${r.id}`}>{r.admission_no}</Link></td><td>{r.patients.full_name}<p className="text-xs text-slate-500">{r.patients.uhid}</p></td>
              <td>{r.bed_stays.find((s: any) => !s.to_at)?.beds?.code ?? "—"}</td><td>{r.doctors?.name ?? "—"}</td><td className="text-sm">{fmtDateTime(r.admitted_at)}</td><td><StatusBadge s={r.discharge_type && r.status === "discharged" ? r.discharge_type : r.status} /></td></tr>))}</tbody></table>
        <Pagination page={page} pageSize={PS} total={l.data?.total ?? 0} onPage={setPage} />
      </Loadable>
    </div>
  );
}

function Settings() {
  const a = useAuth(); const [msg, setMsg] = useState<{ k: "error" | "success"; t: string } | null>(null);
  const s = useLoad(async () => must(await supabase.from("ipd_settings").select("id, day_rule, grace_hours").eq("branch_id", a.branchId!).maybeSingle()) as { id: string; day_rule: string; grace_hours: number } | null, [a.branchId]);
  const [rule, setRule] = useState<string | null>(null); const [grace, setGrace] = useState<number | null>(null);
  async function save() {
    const v = { day_rule: rule ?? s.data?.day_rule ?? "midnight", grace_hours: grace ?? s.data?.grace_hours ?? 2 };
    const r = s.data ? await supabase.from("ipd_settings").update(v).eq("id", s.data.id) : await supabase.from("ipd_settings").insert({ ...v, org_id: a.orgId, branch_id: a.branchId });
    setMsg(r.error ? { k: "error", t: friendlyError(r.error) } : { k: "success", t: "Saved. New rule applies the next time bed charges are recalculated on open bills." }); s.reload();
  }
  const cur = rule ?? s.data?.day_rule ?? "midnight";
  return (
    <div className="card mt-4 max-w-2xl p-4">
      {msg && <Alert kind={msg.k}>{msg.t}</Alert>}
      <Loadable loading={s.loading} error={s.error}>
        <Field label="How bed days are counted" htmlFor="dr"><select id="dr" className="input" value={cur} onChange={(e) => setRule(e.target.value)}>
          <option value="midnight">Midnight census: one day per midnight spent in the bed</option><option value="hours24">24-hour blocks from admission time</option></select></Field>
        {cur === "hours24" && <Field label="Grace hours per block" htmlFor="gh"><input id="gh" type="number" min={0} max={12} className="input w-24" value={grace ?? s.data?.grace_hours ?? 2} onChange={(e) => setGrace(Number(e.target.value))} /></Field>}
        <div className="mt-3 rounded bg-slate-50 p-3 text-sm text-slate-600">
          <p className="font-semibold">The rule, as printed for patients</p>
          {cur === "midnight" ? <p>A bed day is charged for every midnight (IST) the patient spends in a bed, at that bed's room class. A stay with no midnight is charged one day. On transfer, each bed is charged for the midnights spent in it.</p>
            : <p>A bed day is charged for every started 24 hours from the time the patient entered the bed, ignoring the first {grace ?? s.data?.grace_hours ?? 2} hour(s) of each block. A stay under that is charged one day.</p>}
        </div>
        <button className="btn-primary mt-3" onClick={save}>Save</button>
      </Loadable>
    </div>
  );
}
