import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad, must } from "../../lib/hooks";
import { fmtDateTime, fmtDay, friendlyError, todayIST, addDays } from "../../lib/format";
import { Alert, Badge, Loadable, Modal, PageHeader, StatusBadge } from "../../components/ui";
import PatientBanner from "../../components/PatientBanner";
import { VitalsModal } from "../appointments/Queue";
import Prescription from "./Prescription";

type Dx = { code: string; title: string };
type Note = { id: string; status: string; complaints: string | null; history: string | null; examination: string | null; diagnoses: Dx[]; advice: string | null; follow_up_date: string | null; copied_from: string | null; copy_reviewed: boolean; signed_at: string | null; patient_id: string; visit_id: string; org_id: string; branch_id: string };
const FIELDS: [keyof Note, string][] = [["complaints", "Chief complaints"], ["history", "History"], ["examination", "Examination"], ["advice", "Advice"]];

export default function Consult() {
  const { visitId = "" } = useParams();
  const a = useAuth();
  const [note, setNote] = useState<Note | null>(null);
  const [visit, setVisit] = useState<any>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState<{ k: "error" | "success" | "warn"; t: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showVitals, setShowVitals] = useState(false);
  const [vbump, setVbump] = useState(0);
  const [rxKey, setRxKey] = useState(0);
  const dxRef = useRef<HTMLInputElement>(null);
  const canWrite = a.can("opd_emr", "create");

  const load = useCallback(async () => {
    setErr("");
    const v = await supabase.from("visits").select("*, doctors(name)").eq("id", visitId).single();
    if (v.error) return setErr(friendlyError(v.error));
    setVisit(v.data);
    let n = await supabase.from("encounter_notes").select("*").eq("visit_id", visitId).maybeSingle();
    if (!n.data && canWrite) { await supabase.rpc("start_consult", { _visit: visitId }); n = await supabase.from("encounter_notes").select("*").eq("visit_id", visitId).maybeSingle(); }
    setNote(n.data as Note | null); setDirty(false);
    supabase.rpc("log_event", { _org: v.data.org_id, _branch: v.data.branch_id, _action: "view", _entity: "encounter_notes", _entity_id: n.data?.id ?? visitId, _summary: "Opened OPD note" });
  }, [visitId, canWrite]);
  useEffect(() => { load(); }, [load]);

  const upd = (patch: Partial<Note>) => { setNote((n) => (n ? { ...n, ...patch } : n)); setDirty(true); };
  async function save(quiet = false): Promise<boolean> {
    if (!note || note.status === "signed") return true;
    setSaving(true);
    const { error } = await supabase.from("encounter_notes").update({ complaints: note.complaints, history: note.history, examination: note.examination, diagnoses: note.diagnoses, advice: note.advice, follow_up_date: note.follow_up_date, copied_from: note.copied_from, copy_reviewed: note.copy_reviewed }).eq("id", note.id);
    setSaving(false);
    if (error) { setMsg({ k: "error", t: friendlyError(error) }); return false; }
    setDirty(false); if (!quiet) setMsg({ k: "success", t: "Draft saved." }); return true;
  }
  async function sign() {
    if (!note) return;
    if (!(await save(true))) return;
    // sign the prescription first (if it has medicines), then lock the note
    const rx = await supabase.from("prescriptions").select("id, status, prescription_items(id, is_active)").eq("visit_id", visitId).maybeSingle();
    if (rx.data && rx.data.status === "draft" && (rx.data.prescription_items as any[]).some((i) => i.is_active)) {
      const r = await supabase.rpc("sign_prescription", { _rx: rx.data.id });
      if (r.error) return setMsg({ k: "error", t: friendlyError(r.error) });
    }
    const { error } = await supabase.rpc("sign_note", { _note: note.id });
    if (error) return setMsg({ k: "error", t: friendlyError(error) });
    setMsg({ k: "success", t: "Signed. The note is locked; use an addendum for changes." }); setRxKey((k) => k + 1); load();
  }
  // keyboard: Ctrl+S save, Ctrl+Enter sign, Alt+D diagnosis
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); sign(); }
      if (e.altKey && e.key.toLowerCase() === "d") { e.preventDefault(); dxRef.current?.focus(); }
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  });
  // warn before leaving with unsaved changes
  useEffect(() => { if (!dirty) return; const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; }; window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h); }, [dirty]);
  // autosave 5 s after the last edit
  useEffect(() => { if (!dirty) return; const t = setTimeout(() => save(true), 5_000); return () => clearTimeout(t); /* eslint-disable-next-line */ }, [dirty, note]);

  async function copyForward() {
    if (!note) return;
    const { data } = await supabase.from("encounter_notes").select("id, complaints, history, examination, diagnoses, advice, signed_at").eq("patient_id", note.patient_id).eq("status", "signed").neq("id", note.id).order("signed_at", { ascending: false }).limit(1).maybeSingle();
    if (!data) return setMsg({ k: "warn", t: "No earlier signed note to copy." });
    upd({ complaints: data.complaints, history: data.history, examination: data.examination, diagnoses: data.diagnoses as Dx[], advice: data.advice, copied_from: data.id, copy_reviewed: false });
    setMsg({ k: "warn", t: `Copied from the note of ${fmtDay(data.signed_at)}. Review every section and tick "reviewed" before signing.` });
  }

  if (err) return <Alert kind="error">{err}</Alert>;
  if (!visit) return <p className="text-sm text-slate-500">Loading…</p>;
  const locked = !note || note.status === "signed" || !canWrite;
  return (
    <div>
      <PageHeader title="OPD consultation" subtitle={`${fmtDay(visit.visit_date)} · ${visit.doctors?.name ?? ""} · ${visit.visit_no}`} actions={<>
        <Link to="/queue" className="btn-secondary">Queue</Link>
        {note?.status === "signed" && <Link to={`/rx/print/${visitId}`} className="btn-secondary">Print prescription</Link>}
        {!locked && <button className="btn-secondary" onClick={() => save()} disabled={saving} title="Ctrl+S">{saving ? "Saving…" : dirty ? "Save draft" : "Saved"}</button>}
        {!locked && a.can("opd_emr", "approve") && <button className="btn-primary" onClick={sign} title="Ctrl+Enter">Sign</button>}
      </>} />
      <PatientBanner key={vbump} patientId={visit.patient_id} compact />
      {msg && <div className="mb-4"><Alert kind={msg.k}>{msg.t}</Alert></div>}
      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {note && (
            <section className="card p-4" aria-label="Clinical note">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">Note <StatusBadge s={note.status} /></h2>
                {!locked && <div className="flex flex-wrap gap-2"><Templates note={note} onApply={upd} onOrders={() => setRxKey((k) => k + 1)} visit={visit} /><button className="btn-secondary px-2 py-1 text-xs" onClick={copyForward}>Copy from last visit</button></div>}
              </div>
              {note.copied_from && note.status !== "signed" && (
                <label className="mb-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm"><input type="checkbox" checked={note.copy_reviewed} onChange={(e) => upd({ copy_reviewed: e.target.checked })} /> I have reviewed the copied-forward content</label>)}
              <div className="grid gap-4 md:grid-cols-2">
                {FIELDS.slice(0, 3).map(([k, label]) => (
                  <div key={k} className={k === "complaints" ? "md:col-span-2" : ""}><label className="label" htmlFor={`n-${k}`}>{label}</label>
                    <textarea id={`n-${k}`} rows={k === "complaints" ? 2 : 3} className="input" disabled={locked} value={(note[k] as string) ?? ""} onChange={(e) => upd({ [k]: e.target.value } as any)} /></div>))}
                <div className="md:col-span-2"><Diagnoses value={note.diagnoses} disabled={locked} onChange={(d) => upd({ diagnoses: d })} inputRef={dxRef} /></div>
              </div>
            </section>
          )}
          {note && <Orders visit={visit} noteId={note.id} disabled={note.status === "signed" || !canWrite} />}
          {note && <Prescription key={rxKey} visit={visit} noteId={note.id} disabled={note.status === "signed" || !a.can("prescriptions", "create")} />}
          {note && (
            <section className="card grid gap-4 p-4 md:grid-cols-3">
              <div className="md:col-span-2"><label className="label" htmlFor="n-advice">Advice</label><textarea id="n-advice" rows={2} className="input" disabled={locked} value={note.advice ?? ""} onChange={(e) => upd({ advice: e.target.value })} /></div>
              <div><label className="label" htmlFor="n-fu">Follow-up date</label><input id="n-fu" type="date" min={todayIST()} className="input" disabled={locked} value={note.follow_up_date ?? ""} onChange={(e) => upd({ follow_up_date: e.target.value || null })} />
                {!locked && <div className="mt-2 flex gap-1">{[3, 7, 14, 30].map((d) => <button key={d} type="button" className="btn-ghost px-2 py-0.5 text-xs" onClick={() => upd({ follow_up_date: addDays(todayIST(), d) })}>{d}d</button>)}</div>}</div>
            </section>)}
          {note?.status === "signed" && <Addenda note={note} />}
          {!locked && <p className="text-xs text-slate-500">Keyboard: Ctrl+S save · Ctrl+Enter sign · Alt+D diagnosis · Tab moves between fields</p>}
        </div>
        <aside className="space-y-6">
          <Vitals patientId={visit.patient_id} visitId={visitId} bump={vbump} onAdd={a.can("nursing", "create") || canWrite ? () => setShowVitals(true) : undefined} />
          <MiniTimeline patientId={visit.patient_id} visitId={visitId} />
        </aside>
      </div>
      {showVitals && <VitalsModal appt={{ visit_id: visitId, patient_id: visit.patient_id }} onClose={() => setShowVitals(false)} onDone={() => { setShowVitals(false); setVbump((b) => b + 1); }} />}
    </div>
  );
}

function Diagnoses({ value, onChange, disabled, inputRef }: { value: Dx[]; onChange: (d: Dx[]) => void; disabled: boolean; inputRef: React.RefObject<HTMLInputElement> }) {
  const [q, setQ] = useState(""); const [res, setRes] = useState<Dx[]>([]); const [hi, setHi] = useState(0);
  useEffect(() => {
    const s = q.trim().replace(/[%,()]/g, ""); if (s.length < 2) { setRes([]); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase.from("icd10_codes").select("code, title").or(`code.ilike.${s}%,title.ilike.%${s}%`).order("code").limit(30);
      const lo = s.toLowerCase(); const rank = (d: Dx) => (d.code.toLowerCase().startsWith(lo) ? 0 : d.title.toLowerCase().startsWith(lo) ? 1 : 2);
      setRes(((data ?? []) as Dx[]).sort((x, y) => rank(x) - rank(y) || x.title.length - y.title.length).slice(0, 12)); setHi(0);
    }, 200);
    return () => clearTimeout(t);
  }, [q]);
  const add = (d: Dx) => { if (!value.some((x) => x.code === d.code)) onChange([...value, d]); setQ(""); setRes([]); };
  return (
    <div className="relative">
      <label className="label" htmlFor="dx">Diagnosis (ICD-10)</label>
      <div className="mb-2 flex flex-wrap gap-2">{value.map((d) => <span key={d.code} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-3 py-1 text-sm text-brand-800">{d.code} · {d.title}{!disabled && <button aria-label={`Remove ${d.code}`} onClick={() => onChange(value.filter((x) => x.code !== d.code))}>×</button>}</span>)}{value.length === 0 && <span className="text-sm text-slate-400">None yet</span>}</div>
      {!disabled && <input id="dx" ref={inputRef} className="input" placeholder="Search code or name (Alt+D)" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, res.length - 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); } if (e.key === "Enter" && res[hi]) { e.preventDefault(); add(res[hi]); } }} />}
      {res.length > 0 && <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border bg-white shadow-lg">{res.map((d, i) => <li key={d.code}><button className={`w-full px-3 py-1.5 text-left text-sm ${i === hi ? "bg-brand-50" : ""}`} onClick={() => add(d)}><span className="font-mono">{d.code}</span> {d.title}</button></li>)}</ul>}
    </div>
  );
}

function Orders({ visit, noteId, disabled }: { visit: any; noteId: string; disabled: boolean }) {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.from("orders").select("id, kind, description, status, priority, cancel_reason, ordered_at").eq("visit_id", visit.id).neq("kind", "consultation").order("ordered_at")), [visit.id]);
  const [q, setQ] = useState(""); const [res, setRes] = useState<any[]>([]); const [prio, setPrio] = useState("routine"); const [err, setErr] = useState("");
  useEffect(() => {
    const s = q.trim().replace(/[%,()]/g, ""); if (s.length < 2) { setRes([]); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase.from("services").select("id, code, name, kind").eq("org_id", a.orgId!).in("kind", ["lab", "radiology", "procedure"]).eq("is_active", true).or(`name.ilike.%${s}%,code.ilike.%${s}%`).limit(10);
      setRes(data ?? []);
    }, 200);
    return () => clearTimeout(t);
  }, [q, a.orgId]);
  async function add(s: any) {
    setErr("");
    const lt = s.kind === "lab" ? (await supabase.from("lab_tests").select("id").eq("service_id", s.id).maybeSingle()).data : null;
    const rxe = s.kind === "radiology" ? (await supabase.from("radiology_exams").select("id").eq("service_id", s.id).maybeSingle()).data : null;
    const { error } = await supabase.from("orders").insert({ org_id: visit.org_id, branch_id: visit.branch_id, patient_id: visit.patient_id, visit_id: visit.id, note_id: noteId, kind: s.kind, service_id: s.id, lab_test_id: lt?.id ?? null, radiology_exam_id: rxe?.id ?? null, description: s.name, priority: prio });
    if (error) setErr(friendlyError(error)); else { setQ(""); setRes([]); l.reload(); }
  }
  async function cancel(o: any) {
    const reason = window.prompt("Reason for cancelling this order?"); if (!reason) return;
    const { error } = await supabase.from("orders").update({ status: "cancelled", cancel_reason: reason }).eq("id", o.id);
    if (error) setErr(friendlyError(error)); else l.reload();
  }
  return (
    <section className="card p-4" aria-label="Investigations and procedures">
      <h2 className="mb-3 font-semibold">Investigations & procedures</h2>
      <Loadable loading={l.loading} error={l.error}>
        {(l.data as any[] ?? []).length === 0 ? <p className="mb-3 text-sm text-slate-400">No orders yet</p> :
          <ul className="mb-3 divide-y divide-slate-100">{(l.data as any[]).map((o) => (
            <li key={o.id} className="flex items-center justify-between py-1.5 text-sm"><span>{o.description} <span className="text-xs uppercase text-slate-500">{o.kind}</span> {o.priority !== "routine" && <Badge kind="red">{o.priority}</Badge>}</span>
              <span className="flex items-center gap-2"><StatusBadge s={o.status} />{!disabled && o.status === "ordered" && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => cancel(o)}>Cancel</button>}</span></li>))}</ul>}
      </Loadable>
      {!disabled && (
        <div className="relative flex gap-2">
          <input className="input" placeholder="Order a test or procedure (e.g. CBC)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search orders"
            onKeyDown={(e) => { if (e.key === "Enter" && res[0]) { e.preventDefault(); add(res[0]); } }} />
          <select className="input w-auto" value={prio} onChange={(e) => setPrio(e.target.value)} aria-label="Priority"><option value="routine">Routine</option><option value="urgent">Urgent</option><option value="stat">STAT</option></select>
          {res.length > 0 && <ul className="absolute top-full z-20 mt-1 w-full rounded-lg border bg-white shadow-lg">{res.map((s) => <li key={s.id}><button className="w-full px-3 py-1.5 text-left text-sm hover:bg-brand-50" onClick={() => add(s)}>{s.name} <span className="text-xs text-slate-500">{s.code} · {s.kind}</span></button></li>)}</ul>}
        </div>)}
      {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}
    </section>
  );
}

function Templates({ note, onApply, visit, onOrders }: { note: Note; onApply: (p: Partial<Note>) => void; visit: any; onOrders: () => void }) {
  const a = useAuth();
  const [open, setOpen] = useState(false);
  const l = useLoad(async () => must(await supabase.from("note_templates").select("*").eq("org_id", a.orgId!).eq("is_active", true).order("kind").order("name")), [a.orgId, open]);
  const [name, setName] = useState(""); const [err, setErr] = useState("");
  async function apply(t: any) {
    const b = t.body ?? {};
    const join = (x: string | null, y?: string) => (y ? (x ? x + "\n" + y : y) : x);
    onApply({ complaints: join(note.complaints, b.complaints), history: join(note.history, b.history), examination: join(note.examination, b.examination), advice: join(note.advice, b.advice),
      diagnoses: [...note.diagnoses, ...((b.diagnoses ?? []) as Dx[]).filter((d) => !note.diagnoses.some((x) => x.code === d.code))] });
    for (const sid of (b.service_ids ?? []) as string[]) {
      const s = (await supabase.from("services").select("id, name, kind").eq("id", sid).single()).data;
      if (!s) continue;
      const lt = s.kind === "lab" ? (await supabase.from("lab_tests").select("id").eq("service_id", s.id).maybeSingle()).data : null;
      const rxe = s.kind === "radiology" ? (await supabase.from("radiology_exams").select("id").eq("service_id", s.id).maybeSingle()).data : null;
      await supabase.from("orders").insert({ org_id: visit.org_id, branch_id: visit.branch_id, patient_id: visit.patient_id, visit_id: visit.id, note_id: note.id, kind: s.kind, service_id: s.id, lab_test_id: lt?.id ?? null, radiology_exam_id: rxe?.id ?? null, description: s.name });
    }
    if ((b.service_ids ?? []).length) onOrders();
    setOpen(false);
  }
  async function saveFav() {
    setErr(""); if (!name.trim()) return setErr("Name it first.");
    const orders = (await supabase.from("orders").select("service_id").eq("visit_id", visit.id).neq("kind", "consultation").neq("status", "cancelled")).data ?? [];
    const { error } = await supabase.from("note_templates").insert({ org_id: a.orgId, branch_id: null, owner_id: a.session?.user.id, kind: orders.length ? "order_set" : "favourite", name: name.trim(),
      body: { complaints: note.complaints, history: note.history, examination: note.examination, advice: note.advice, diagnoses: note.diagnoses, service_ids: orders.map((o: any) => o.service_id).filter(Boolean) } });
    if (error) setErr(friendlyError(error)); else { setName(""); l.reload(); }
  }
  return (<>
    <button className="btn-secondary px-2 py-1 text-xs" onClick={() => setOpen(true)}>Templates & favourites</button>
    {open && <Modal wide title="Templates, favourites and order sets" onClose={() => setOpen(false)}>
      <Loadable loading={l.loading} error={l.error} empty={(l.data as any[])?.length === 0} emptyTitle="No templates yet. Save this note as a favourite below.">
        <ul className="mb-4 divide-y divide-slate-100">{(l.data as any[] ?? []).map((t) => <li key={t.id} className="flex items-center justify-between py-2 text-sm"><span>{t.name} <Badge>{t.kind === "order_set" ? "order set" : t.owner_id ? "my favourite" : t.kind}</Badge> {t.specialty && <span className="text-xs text-slate-500">{t.specialty}</span>}</span><button className="btn-primary px-2 py-1 text-xs" onClick={() => apply(t)}>Apply</button></li>)}</ul>
      </Loadable>
      <div className="border-t border-slate-200 pt-3"><label className="label" htmlFor="fav">Save this note (and its orders) as my favourite</label><div className="flex gap-2"><input id="fav" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Viral fever – adult" /><button className="btn-secondary" onClick={saveFav}>Save</button></div>{err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}</div>
    </Modal>}
  </>);
}

function Vitals({ patientId, visitId, bump, onAdd }: { patientId: string; visitId: string; bump: number; onAdd?: () => void }) {
  const l = useLoad(async () => must(await supabase.from("vitals").select("*").eq("patient_id", patientId).order("recorded_at", { ascending: false }).limit(5)), [patientId, bump]);
  const v = (l.data as any[] ?? []);
  return (
    <section className="card p-4" aria-label="Vitals">
      <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold">Vitals</h2>{onAdd && <button className="btn-ghost px-2 py-1 text-xs" onClick={onAdd}>+ Record</button>}</div>
      <Loadable loading={l.loading} error={l.error} empty={v.length === 0} emptyTitle="No vitals recorded">
        <ul className="space-y-2 text-sm">{v.map((x) => <li key={x.id} className={x.visit_id === visitId ? "" : "text-slate-500"}>
          <p className="text-xs text-slate-500">{fmtDateTime(x.recorded_at)}{x.visit_id === visitId ? " · this visit" : ""}</p>
          <p>{[x.temp_c && `T ${x.temp_c}°C`, x.pulse && `P ${x.pulse}`, x.bp_sys && `BP ${x.bp_sys}/${x.bp_dia ?? "?"}`, x.resp_rate && `RR ${x.resp_rate}`, x.spo2 && `SpO₂ ${x.spo2}%`, x.weight_kg && `${x.weight_kg} kg`, x.height_cm && `${x.height_cm} cm`].filter(Boolean).join(" · ")}</p></li>)}</ul>
      </Loadable>
    </section>
  );
}

function MiniTimeline({ patientId, visitId }: { patientId: string; visitId: string }) {
  const l = useLoad(async () => {
    const ids = ((await supabase.rpc("patient_history_ids", { _patient: patientId })).data as string[] | null) ?? [patientId];
    const [n, rx, lab] = await Promise.all([
      supabase.from("encounter_notes").select("id, visit_id, complaints, diagnoses, signed_at, status").in("patient_id", ids).neq("visit_id", visitId).eq("status", "signed").order("signed_at", { ascending: false }).limit(10),
      supabase.from("prescriptions").select("visit_id, rx_no, prescription_items(generic_name, frequency, duration_days, is_active)").in("patient_id", ids).eq("status", "signed").neq("visit_id", visitId),
      supabase.from("lab_results").select("id, signed_at, vals, lab_requests!inner(patient_id, lab_tests(name))").eq("status", "signed").in("lab_requests.patient_id", ids).order("signed_at", { ascending: false }).limit(10),
    ]);
    return { n: n.data ?? [], rx: rx.data ?? [], lab: lab.data ?? [] } as any;
  }, [patientId, visitId]);
  const d = l.data;
  return (
    <section className="card p-4" aria-label="Timeline">
      <h2 className="mb-2 font-semibold">Timeline</h2>
      <Loadable loading={l.loading} error={l.error} empty={!!d && d.n.length === 0 && d.lab.length === 0} emptyTitle="First visit">
        {d && <ul className="space-y-3 text-sm">
          {d.lab.map((r: any) => <li key={r.id}><p className="text-xs text-slate-500">{fmtDay(r.signed_at)} · {r.lab_requests?.lab_tests?.name}</p><p>{(r.vals as any[]).map((x) => <span key={x.parameter_id} className={x.flag && x.flag !== "N" ? "font-semibold text-red-700" : ""}>{x.name} {x.value}{x.flag && x.flag !== "N" ? ` ${x.flag}` : ""}; </span>)}</p></li>)}
          {d.n.map((x: any) => { const rx = d.rx.find((r: any) => r.visit_id === x.visit_id); return (
            <li key={x.id}><p className="text-xs text-slate-500">{fmtDay(x.signed_at)} · <Link className="underline" to={`/opd/${x.visit_id}`}>visit</Link></p>
              <p>{x.complaints || "—"}</p><p className="text-slate-600">{(x.diagnoses ?? []).map((g: any) => g.title).join(", ")}</p>
              {rx && <p className="text-xs text-slate-500">Rx: {(rx.prescription_items ?? []).filter((i: any) => i.is_active).map((i: any) => i.generic_name).join(", ")}</p>}</li>); })}
        </ul>}
      </Loadable>
    </section>
  );
}

function Addenda({ note }: { note: Note }) {
  const a = useAuth();
  const l = useLoad(async () => must(await supabase.from("note_addenda").select("id, body, created_at, author_id").eq("note_id", note.id).order("created_at")), [note.id]);
  const [body, setBody] = useState(""); const [err, setErr] = useState("");
  async function add() {
    setErr(""); if (!body.trim()) return;
    const { error } = await supabase.from("note_addenda").insert({ org_id: note.org_id, branch_id: note.branch_id, note_id: note.id, body: body.trim() });
    if (error) setErr(friendlyError(error)); else { setBody(""); l.reload(); }
  }
  return (
    <section className="card p-4" aria-label="Addenda">
      <h2 className="mb-2 font-semibold">Addenda</h2>
      <p className="mb-2 text-xs text-slate-500">Signed {fmtDateTime(note.signed_at)}. The note is locked; corrections are added below with your name and time.</p>
      <Loadable loading={l.loading} error={l.error}>
        <ul className="mb-3 space-y-2 text-sm">{(l.data as any[] ?? []).map((x) => <li key={x.id} className="rounded bg-slate-50 p-2"><p className="text-xs text-slate-500">{fmtDateTime(x.created_at)}</p><p className="whitespace-pre-wrap">{x.body}</p></li>)}</ul>
      </Loadable>
      {a.can("opd_emr", "create") && <div className="flex gap-2"><textarea className="input" rows={2} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Addendum" placeholder="Addendum" /><button className="btn-secondary" onClick={add}>Add</button></div>}
      {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}
    </section>
  );
}
