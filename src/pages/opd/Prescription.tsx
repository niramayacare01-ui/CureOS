import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { friendlyError } from "../../lib/format";
import { Alert, Badge, Loadable, StatusBadge } from "../../components/ui";

const FREQ = ["OD", "BD", "TDS", "QID", "HS", "SOS", "STAT", "Q4H", "Q6H", "Q8H", "WEEKLY"];
const LANGS = ["", "Hindi", "Marathi", "Bengali", "Tamil", "Telugu", "Kannada", "Gujarati", "Malayalam", "Punjabi", "Odia"];
type Warn = { type: string; level: string; message: string };

export default function Prescription({ visit, noteId, disabled }: { visit: any; noteId: string; disabled: boolean }) {
  const a = useAuth();
  const rx = useLoad(async () => {
    const r = await supabase.from("prescriptions").select("*, prescription_items(*)").eq("visit_id", visit.id).maybeSingle();
    if (r.error) throw r.error; return r.data as any;
  }, [visit.id]);
  const [q, setQ] = useState(""); const [res, setRes] = useState<any[]>([]); const [drug, setDrug] = useState<any>(null);
  const [f, setF] = useState({ dose: "1", frequency: "BD", duration_days: "5", route: "", instructions: "", instructions_regional: "" });
  const [warn, setWarn] = useState<Warn[] | null>(null); const [reason, setReason] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const doseRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const s = q.trim().replace(/[%,()]/g, ""); if (s.length < 2 || drug) { setRes([]); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase.from("drugs").select("id, generic_name, brand_name, strength, form, route, schedule").eq("org_id", a.orgId!).eq("is_active", true).or(`generic_name.ilike.%${s}%,brand_name.ilike.%${s}%`).order("generic_name").limit(10);
      setRes(data ?? []);
    }, 200);
    return () => clearTimeout(t);
  }, [q, drug, a.orgId]);
  // re-run safety checks whenever the drug, dose or frequency changes
  useEffect(() => {
    setWarn(null); if (!drug || !Number(f.dose)) return;
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc("rx_check", { _patient: visit.patient_id, _drug: drug.id, _dose: Number(f.dose), _frequency: f.frequency, _prescription: rx.data?.id ?? null });
      if (error) setErr(friendlyError(error)); else setWarn(data as Warn[]);
    }, 250);
    return () => clearTimeout(t);
  }, [drug, f.dose, f.frequency, rx.data?.id, visit.patient_id]);

  async function ensureRx(): Promise<string | null> {
    if (rx.data?.id) return rx.data.id;
    const { data, error } = await supabase.from("prescriptions").insert({ org_id: visit.org_id, branch_id: visit.branch_id, patient_id: visit.patient_id, visit_id: visit.id, note_id: noteId }).select("id").single();
    if (error) { setErr(friendlyError(error)); return null; }
    return data.id;
  }
  async function add() {
    setErr(""); if (!drug) return;
    if (warn && warn.length > 0 && reason.trim().length < 5) return setErr("Write a reason (at least 5 characters) to continue despite the safety warning.");
    setBusy(true);
    const id = await ensureRx(); if (!id) { setBusy(false); return; }
    const { error } = await supabase.from("prescription_items").insert({ org_id: visit.org_id, branch_id: visit.branch_id, prescription_id: id, drug_id: drug.id, generic_name: drug.generic_name,
      dose: Number(f.dose), route: f.route || drug.route, frequency: f.frequency, duration_days: Number(f.duration_days || 0), instructions: f.instructions || null, instructions_regional: f.instructions_regional || null,
      override_reason: warn && warn.length ? reason.trim() : null });
    setBusy(false);
    if (error) return setErr(error.message.startsWith("SAFETY") ? error.message.replace("SAFETY: ", "Safety check: ") + ". Add an override reason." : friendlyError(error));
    setDrug(null); setQ(""); setWarn(null); setReason(""); setF({ dose: "1", frequency: "BD", duration_days: "5", route: "", instructions: "", instructions_regional: "" }); rx.reload();
  }
  async function remove(i: any) { const { error } = await supabase.from("prescription_items").update({ is_active: false }).eq("id", i.id); if (error) setErr(friendlyError(error)); else rx.reload(); }
  async function setLang(l: string) { const id = await ensureRx(); if (!id) return; await supabase.from("prescriptions").update({ regional_language: l || null }).eq("id", id); rx.reload(); }
  const items = ((rx.data?.prescription_items ?? []) as any[]).filter((i) => i.is_active).sort((x, y) => x.created_at.localeCompare(y.created_at));
  const blocked = warn?.some((w) => w.level === "block");
  return (
    <section className="card p-4" aria-label="Prescription">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Prescription {rx.data && <StatusBadge s={rx.data.status} />} {rx.data?.rx_no && <span className="text-sm text-slate-500">{rx.data.rx_no}</span>}</h2>
        <label className="text-sm">Patient language <select className="input ml-1 inline-block w-auto py-1" disabled={disabled} value={rx.data?.regional_language ?? ""} onChange={(e) => setLang(e.target.value)}>{LANGS.map((l) => <option key={l} value={l}>{l || "English only"}</option>)}</select></label>
      </div>
      <Loadable loading={rx.loading} error={rx.error}>
        {items.length === 0 ? <p className="mb-3 text-sm text-slate-400">No medicines yet</p> : (
          <table className="mb-3 w-full text-sm"><thead><tr className="text-left text-xs uppercase text-slate-500"><th className="py-1">Medicine</th><th>Dose</th><th>Freq</th><th>Days</th><th>Qty</th><th /></tr></thead>
            <tbody className="divide-y divide-slate-100">{items.map((i) => (
              <tr key={i.id}><td className="py-1.5"><p className="font-medium">{i.generic_name}</p>{i.instructions && <p className="text-xs text-slate-500">{i.instructions}{i.instructions_regional ? ` · ${i.instructions_regional}` : ""}</p>}
                {(i.warnings as Warn[]).length > 0 && <p className="text-xs text-amber-700">⚠ Override: {i.override_reason}</p>}</td>
                <td>{i.dose} {i.dose_unit !== "unit" ? i.dose_unit : ""}</td><td>{i.frequency}</td><td>{i.duration_days}</td><td>{i.qty ?? "—"}</td>
                <td className="text-right">{!disabled && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => remove(i)} aria-label={`Remove ${i.generic_name}`}>Remove</button>}</td></tr>))}</tbody></table>)}
      </Loadable>
      {!disabled && (
        <div className="space-y-3 rounded-lg bg-slate-50 p-3">
          <div className="relative">
            {drug ? <p className="text-sm"><strong>{drug.generic_name}</strong> {drug.brand_name ? `(${drug.brand_name})` : ""} {drug.strength} · {drug.form} {drug.schedule !== "unclassified" && <Badge kind="amber">Sch. {drug.schedule}</Badge>} <button className="ml-2 underline" onClick={() => { setDrug(null); setQ(""); }}>change</button></p> :
              <input className="input" placeholder="Add medicine: type generic or brand name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search medicine"
                onKeyDown={(e) => { if (e.key === "Enter" && res[0]) { e.preventDefault(); setDrug(res[0]); setTimeout(() => doseRef.current?.focus(), 0); } }} />}
            {res.length > 0 && !drug && <ul className="absolute z-20 mt-1 w-full rounded-lg border bg-white shadow-lg">{res.map((d) => <li key={d.id}><button className="w-full px-3 py-1.5 text-left text-sm hover:bg-brand-50" onClick={() => { setDrug(d); setTimeout(() => doseRef.current?.focus(), 0); }}>{d.generic_name} {d.strength} <span className="text-xs text-slate-500">{d.brand_name} · {d.form}</span></button></li>)}</ul>}
          </div>
          {drug && (<>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
              <div><label className="label" htmlFor="rx-dose">Dose (units)</label><input id="rx-dose" ref={doseRef} className="input" inputMode="decimal" value={f.dose} onChange={(e) => setF({ ...f, dose: e.target.value })} /></div>
              <div><label className="label" htmlFor="rx-fr">Frequency</label><select id="rx-fr" className="input" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}>{FREQ.map((x) => <option key={x}>{x}</option>)}</select></div>
              <div><label className="label" htmlFor="rx-du">Days</label><input id="rx-du" className="input" inputMode="numeric" value={f.duration_days} onChange={(e) => setF({ ...f, duration_days: e.target.value })} /></div>
              <div><label className="label" htmlFor="rx-ro">Route</label><input id="rx-ro" className="input" placeholder={drug.route} value={f.route} onChange={(e) => setF({ ...f, route: e.target.value })} /></div>
              <div className="col-span-2"><label className="label" htmlFor="rx-in">Instructions</label><input id="rx-in" className="input" placeholder="After food" value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} /></div>
            </div>
            {rx.data?.regional_language && <div><label className="label" htmlFor="rx-reg">Instructions in {rx.data.regional_language} (typed by you)</label><input id="rx-reg" className="input" value={f.instructions_regional} onChange={(e) => setF({ ...f, instructions_regional: e.target.value })} /></div>}
            {warn && warn.length > 0 && (
              <div className={`rounded-lg border p-3 text-sm ${blocked ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-900"}`} role="alert">
                <p className="font-semibold">{blocked ? "Safety stop" : "Safety warning"}</p>
                <ul className="list-disc pl-5">{warn.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
                <label className="label mt-2" htmlFor="rx-ov">Reason to prescribe anyway (logged)</label><input id="rx-ov" className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>)}
            {warn && warn.length === 0 && <p className="text-xs text-green-700">No allergy, duplicate, interaction or dose-limit problems found in the configured masters.</p>}
            <div className="flex justify-end"><button className="btn-primary" disabled={busy} onClick={add}>Add to prescription</button></div>
          </>)}
        </div>)}
      {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}
      <p className="mt-2 text-xs text-slate-500">Checks use only the drug, interaction and dose limits in your masters. They do not replace clinical judgement.</p>
    </section>
  );
}
