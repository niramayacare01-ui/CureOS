import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { ageOf, friendlyError, todayIST, fmtTime } from "../../lib/format";
import { Alert, PageHeader } from "../../components/ui";

type Dup = { id: string; uhid: string; full_name: string; sex: string; dob: string | null; mobile: string | null };
const empty = { full_name: "", sex: "", dob: "", age: "", mobile: "", address: "", city: "", state: "", pincode: "", id_type: "", id_last4: "", abha_number: "", abha_address: "",
  emergency_name: "", emergency_phone: "", emergency_relation: "", category: "cash", allergies: "", nkda: false, consent: true, consent_purpose: "Treatment and record keeping" };

export default function Register() {
  const a = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const emergency = sp.get("emergency") === "1";
  const [f, setF] = useState({ ...empty });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [dups, setDups] = useState<Dup[] | null>(null);
  const set = (k: keyof typeof empty) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  function dobFrom(): { dob: string | null; est: boolean } {
    if (f.dob) return { dob: f.dob, est: false };
    if (f.age) { const y = Number(todayIST().slice(0, 4)) - Number(f.age); return { dob: `${y}-07-01`, est: true }; }
    return { dob: null, est: false };
  }
  async function findDups(): Promise<Dup[]> {
    const { dob } = dobFrom();
    const ors: string[] = [];
    if (f.mobile) ors.push(`mobile.eq.${f.mobile}`);
    const first = f.full_name.trim().split(/\s+/)[0]?.replace(/[%,()]/g, "");
    if (first && first.length >= 3) ors.push(`full_name.ilike.${first}%`);
    if (!ors.length) return [];
    const { data } = await supabase.from("patients").select("id, uhid, full_name, sex, dob, mobile").eq("org_id", a.orgId!).eq("status", "active").or(ors.join(",")).limit(20);
    const y = dob ? Number(dob.slice(0, 4)) : null;
    return ((data ?? []) as Dup[]).filter((p) => p.mobile === f.mobile || (!y || !p.dob || Math.abs(Number(p.dob.slice(0, 4)) - y) <= 2) && p.full_name.toLowerCase().includes(first!.toLowerCase()));
  }
  async function save(skipDupCheck = false) {
    setErr("");
    if (!emergency) {
      if (f.full_name.trim().length < 2) return setErr("Enter the patient's name.");
      if (!f.sex) return setErr("Choose sex.");
      if (!f.dob && !f.age) return setErr("Enter date of birth or age.");
      if (f.mobile && !/^[6-9]\d{9}$/.test(f.mobile)) return setErr("Mobile must be a 10-digit Indian number.");
      if (f.id_last4 && !/^[A-Za-z0-9]{4}$/.test(f.id_last4)) return setErr("Keep only the last 4 characters of the ID.");
      if (f.abha_number && !/^\d{2}-\d{4}-\d{4}-\d{4}$/.test(f.abha_number)) return setErr("ABHA number format is 12-3456-7890-1234.");
      if (!f.nkda && !f.allergies.trim()) return setErr("Record allergies, or tick 'No known allergies'.");
    } else if (!f.sex) return setErr("Choose sex (or Unknown).");
    setBusy(true);
    try {
      if (!emergency && !skipDupCheck) {
        const d = await findDups();
        if (d.length) { setDups(d); setBusy(false); return; }
      }
      const { dob, est } = dobFrom();
      const now = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
      const name = emergency ? `Unknown ${f.sex === "unknown" ? "person" : f.sex}${f.age ? " ~" + f.age + "y" : ""} (ER ${fmtTime(now)})` : f.full_name.trim();
      const row: any = {
        org_id: a.orgId, branch_id: a.branchId, full_name: name, sex: f.sex, dob, dob_estimated: est, is_unknown: emergency,
        mobile: f.mobile || null, address: f.address || null, city: f.city || null, state: f.state || null, pincode: f.pincode || null,
        id_type: f.id_type || null, id_last4: f.id_last4 || null, abha_number: f.abha_number || null, abha_address: f.abha_address || null,
        emergency_name: f.emergency_name || null, emergency_phone: f.emergency_phone || null, emergency_relation: f.emergency_relation || null, category: f.category,
      };
      const { data, error } = await supabase.from("patients").insert(row).select("id").single();
      if (error) throw error;
      const pid = data.id as string;
      const allergies = f.allergies.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
      if (allergies.length) await supabase.from("patient_allergies").insert(allergies.map((s) => ({ org_id: a.orgId, branch_id: a.branchId, patient_id: pid, substance: s })));
      if (!emergency) await supabase.from("patient_consents").insert({ org_id: a.orgId, branch_id: a.branchId, patient_id: pid, purpose: f.consent_purpose, granted: f.consent });
      nav(`/patients/${pid}?new=1`);
    } catch (e) { setErr(friendlyError(e)); setBusy(false); }
  }
  const onSubmit = (e: FormEvent) => { e.preventDefault(); save(false); };

  return (
    <div className="max-w-4xl">
      <PageHeader title={emergency ? "Emergency registration" : "Register patient"} subtitle={emergency ? "For unidentified patients. Update details once known." : `UHID is issued for ${a.currentBranch?.name}`}
        actions={<Link to="/patients" className="btn-secondary">Back</Link>} />
      <form onSubmit={onSubmit} className="card space-y-6 p-6">
        {emergency ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <div><label className="label" htmlFor="sx">Sex *</label><select id="sx" className="input" autoFocus value={f.sex} onChange={set("sex")}><option value="">—</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option><option value="unknown">Unknown</option></select></div>
            <div><label className="label" htmlFor="ag">Approx. age</label><input id="ag" className="input" inputMode="numeric" value={f.age} onChange={(e) => setF({ ...f, age: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></div>
            <div><label className="label" htmlFor="ad">Brought by / found at</label><input id="ad" className="input" value={f.address} onChange={set("address")} /></div>
            <div className="sm:col-span-3"><label className="label" htmlFor="al">Known allergies</label><input id="al" className="input" value={f.allergies} onChange={set("allergies")} placeholder="Leave blank if unknown" /></div>
          </div>
        ) : (<>
          <fieldset className="grid gap-4 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold text-slate-900">Patient</legend>
            <div className="sm:col-span-2"><label className="label" htmlFor="nm">Full name *</label><input id="nm" className="input" autoFocus value={f.full_name} onChange={set("full_name")} /></div>
            <div><label className="label" htmlFor="sx">Sex *</label><select id="sx" className="input" value={f.sex} onChange={set("sex")}><option value="">—</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></div>
            <div><label className="label" htmlFor="dob">Date of birth</label><input id="dob" type="date" max={todayIST()} className="input" value={f.dob} onChange={set("dob")} /></div>
            <div><label className="label" htmlFor="age">or Age (years)</label><input id="age" className="input" inputMode="numeric" disabled={!!f.dob} value={f.age} onChange={(e) => setF({ ...f, age: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></div>
            <div><label className="label" htmlFor="mob">Mobile</label><input id="mob" className="input" inputMode="numeric" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value.replace(/\D/g, "").slice(0, 10) })} /></div>
            <div><label className="label" htmlFor="cat">Patient category</label><select id="cat" className="input" value={f.category} onChange={set("category")}><option value="cash">Cash</option><option value="insurance">Insurance</option><option value="scheme">Scheme</option><option value="corporate">Corporate</option></select></div>
            <div className="sm:col-span-2"><label className="label" htmlFor="adr">Address</label><input id="adr" className="input" value={f.address} onChange={set("address")} /></div>
            <div><label className="label" htmlFor="city">City</label><input id="city" className="input" value={f.city} onChange={set("city")} /></div>
            <div><label className="label" htmlFor="st">State</label><input id="st" className="input" value={f.state} onChange={set("state")} /></div>
            <div><label className="label" htmlFor="pin">PIN code</label><input id="pin" className="input" inputMode="numeric" value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) })} /></div>
          </fieldset>
          <fieldset className="grid gap-4 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold text-slate-900">Allergies *</legend>
            <div className="sm:col-span-2"><label className="label" htmlFor="alg">Allergies (comma separated)</label><input id="alg" className="input" disabled={f.nkda} value={f.allergies} onChange={set("allergies")} placeholder="e.g. Amoxicillin, Sulfa" /></div>
            <label className="mt-7 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.nkda} onChange={set("nkda")} /> No known allergies</label>
          </fieldset>
          <details className="rounded-lg border border-slate-200 p-4">
            <summary className="cursor-pointer text-sm font-semibold">ID, ABHA and emergency contact (optional)</summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div><label className="label" htmlFor="idt">ID type</label><select id="idt" className="input" value={f.id_type} onChange={set("id_type")}><option value="">—</option><option value="aadhaar">Aadhaar</option><option value="pan">PAN</option><option value="voter">Voter ID</option><option value="passport">Passport</option><option value="driving_licence">Driving licence</option><option value="other">Other</option></select></div>
              <div><label className="label" htmlFor="idl">Last 4 characters only</label><input id="idl" className="input" maxLength={4} value={f.id_last4} onChange={set("id_last4")} /><p className="mt-1 text-xs text-slate-500">The full number is never stored.</p></div>
              <div />
              <div><label className="label" htmlFor="abn">ABHA number</label><input id="abn" className="input" placeholder="12-3456-7890-1234" value={f.abha_number} onChange={set("abha_number")} /></div>
              <div><label className="label" htmlFor="aba">ABHA address</label><input id="aba" className="input" placeholder="name@abdm" value={f.abha_address} onChange={set("abha_address")} /></div>
              <p className="self-end text-xs text-slate-500">Stored only; ABDM verification comes later.</p>
              <div><label className="label" htmlFor="en">Emergency contact</label><input id="en" className="input" value={f.emergency_name} onChange={set("emergency_name")} /></div>
              <div><label className="label" htmlFor="ep">Contact phone</label><input id="ep" className="input" value={f.emergency_phone} onChange={set("emergency_phone")} /></div>
              <div><label className="label" htmlFor="er">Relation</label><input id="er" className="input" value={f.emergency_relation} onChange={set("emergency_relation")} /></div>
            </div>
          </details>
          <fieldset className="grid gap-4 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold text-slate-900">Consent</legend>
            <div className="sm:col-span-2"><label className="label" htmlFor="cp">Purpose</label><input id="cp" className="input" value={f.consent_purpose} onChange={set("consent_purpose")} /></div>
            <label className="mt-7 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.consent} onChange={set("consent")} /> Patient consented today</label>
          </fieldset>
        </>)}
        {dups && (
          <Alert kind="warn">
            <p className="font-medium">Possible existing patient{dups.length > 1 ? "s" : ""}. Check before creating a new record:</p>
            <ul className="mt-2 space-y-1">{dups.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{d.full_name} · {d.uhid} · {d.sex}/{ageOf(d.dob)} · {d.mobile ?? "no mobile"}</span>
                <Link className="btn-secondary px-2 py-1 text-xs" to={`/patients/${d.id}`}>Use this patient</Link>
              </li>))}</ul>
            <button type="button" className="mt-3 btn-secondary" disabled={busy} onClick={() => save(true)}>Not the same person – register new</button>
          </Alert>
        )}
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><button className="btn-primary" disabled={busy}>{busy ? "Saving…" : emergency ? "Register and issue UHID" : "Save and issue UHID"}</button></div>
      </form>
    </div>
  );
}
