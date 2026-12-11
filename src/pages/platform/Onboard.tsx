import { useState } from "react";
import { Link } from "react-router-dom";
import { callFunction } from "../../lib/supabase";
import { Alert, CopyLink, PageHeader } from "../../components/ui";

const DEFAULT_DEPTS = ["General Medicine","Paediatrics","Obstetrics & Gynaecology","Orthopaedics","General Surgery","Emergency","Laboratory","Radiology","Pharmacy","Billing","Front Office"];
const STATES = ["Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chhattisgarh","Goa","Gujarat","Haryana","Himachal Pradesh","Jharkhand","Karnataka","Kerala","Madhya Pradesh","Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Punjab","Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal","Andaman and Nicobar Islands","Chandigarh","Dadra and Nagar Haveli and Daman and Diu","Delhi","Jammu and Kashmir","Ladakh","Lakshadweep","Puducherry"];
const STEPS = ["Organisation", "First branch", "Departments", "First admin", "Review"];

export default function Onboard() {
  const [step, setStep] = useState(0);
  const [org, setOrg] = useState({ name: "", legal_name: "", gstin: "", city: "", state: "", phone: "", email: "" });
  const [branch, setBranch] = useState({ name: "", code: "", address: "", city: "", state: "", pincode: "", phone: "", bed_count: "" });
  const [depts, setDepts] = useState<string[]>(DEFAULT_DEPTS);
  const [newDept, setNewDept] = useState("");
  const [admin, setAdmin] = useState({ full_name: "", email: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<{ org_id: string; set_password_link: string | null; admin_is_new: boolean } | null>(null);

  const valid = [
    org.name.trim().length > 1 && (!org.gstin || /^[0-9]{2}[A-Z0-9]{13}$/i.test(org.gstin)),
    branch.name.trim().length > 1 && /^[A-Z0-9]{2,8}$/i.test(branch.code) && (!branch.pincode || /^\d{6}$/.test(branch.pincode)),
    depts.length > 0,
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin.email),
    true,
  ];

  async function submit() {
    setBusy(true); setErr("");
    try {
      const r = await callFunction("admin-users", {
        action: "onboard_org", org, departments: depts, admin,
        branch: { ...branch, code: branch.code.toUpperCase(), bed_count: branch.bed_count ? parseInt(branch.bed_count, 10) : null },
      });
      setDone(r);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  if (done) return (
    <div className="max-w-xl">
      <PageHeader title="Hospital onboarded" />
      <div className="card space-y-4 p-6">
        <Alert kind="success">{org.name} is set up with {branch.name} and {depts.length} departments.</Alert>
        {done.set_password_link ? (<>
          <p className="text-sm text-slate-700">Send this one-time link to <strong>{admin.email}</strong> so they can set their password. It works once and expires in 1 hour.</p>
          <CopyLink link={done.set_password_link} />
        </>) : <p className="text-sm text-slate-700">{admin.email} already had an account and now has admin access to this hospital.</p>}
        <div className="flex gap-2"><Link to={`/org/${done.org_id}`} className="btn-secondary">View organisation</Link><Link to="/platform" className="btn-primary">All organisations</Link></div>
      </div>
    </div>
  );

  const f = (label: string, value: string, set: (v: string) => void, opts: { id: string; type?: string; placeholder?: string; required?: boolean } ) => (
    <div><label className="label" htmlFor={opts.id}>{label}{opts.required && " *"}</label>
      <input id={opts.id} className="input" type={opts.type ?? "text"} placeholder={opts.placeholder} value={value} onChange={(e) => set(e.target.value)} /></div>
  );
  const stateSelect = (id: string, value: string, set: (v: string) => void) => (
    <div><label className="label" htmlFor={id}>State</label>
      <select id={id} className="input" value={value} onChange={(e) => set(e.target.value)}><option value="">Select</option>{STATES.map((s) => <option key={s}>{s}</option>)}</select></div>
  );

  return (
    <div className="max-w-2xl">
      <PageHeader title="Onboard a hospital" subtitle="Create the organisation, its first branch, departments and first admin." />
      <ol className="mb-6 flex flex-wrap gap-2 text-sm">
        {STEPS.map((s, i) => <li key={s} className={`rounded-full px-3 py-1 ${i === step ? "bg-brand-700 text-white" : i < step ? "bg-brand-100 text-brand-800" : "bg-slate-100 text-slate-500"}`}>{i + 1}. {s}</li>)}
      </ol>
      <div className="card space-y-4 p-6">
        {step === 0 && (<div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">{f("Organisation name", org.name, (v) => setOrg({ ...org, name: v }), { id: "on", required: true })}</div>
          {f("Legal name", org.legal_name, (v) => setOrg({ ...org, legal_name: v }), { id: "ol" })}
          {f("GSTIN", org.gstin, (v) => setOrg({ ...org, gstin: v.toUpperCase() }), { id: "og", placeholder: "15 characters" })}
          {f("City", org.city, (v) => setOrg({ ...org, city: v }), { id: "oc" })}
          {stateSelect("os", org.state, (v) => setOrg({ ...org, state: v }))}
          {f("Phone", org.phone, (v) => setOrg({ ...org, phone: v }), { id: "op", type: "tel" })}
          {f("Email", org.email, (v) => setOrg({ ...org, email: v }), { id: "oe", type: "email" })}
        </div>)}
        {step === 1 && (<div className="grid gap-4 sm:grid-cols-2">
          {f("Branch name", branch.name, (v) => setBranch({ ...branch, name: v }), { id: "bn", required: true })}
          {f("Branch code", branch.code, (v) => setBranch({ ...branch, code: v.toUpperCase().slice(0, 8) }), { id: "bc", required: true, placeholder: "2–8 letters/numbers, used in UHIDs" })}
          <div className="sm:col-span-2">{f("Address", branch.address, (v) => setBranch({ ...branch, address: v }), { id: "ba" })}</div>
          {f("City", branch.city, (v) => setBranch({ ...branch, city: v }), { id: "bci" })}
          {stateSelect("bs", branch.state, (v) => setBranch({ ...branch, state: v }))}
          {f("PIN code", branch.pincode, (v) => setBranch({ ...branch, pincode: v.replace(/\D/g, "").slice(0, 6) }), { id: "bp" })}
          {f("Beds", branch.bed_count, (v) => setBranch({ ...branch, bed_count: v.replace(/\D/g, "") }), { id: "bb" })}
        </div>)}
        {step === 2 && (<div>
          <p className="mb-3 text-sm text-slate-600">Remove any you don't need. You can add more later.</p>
          <ul className="flex flex-wrap gap-2">{depts.map((d) => (
            <li key={d} className="flex items-center gap-1 rounded-full bg-slate-100 py-1 pl-3 pr-1 text-sm">{d}
              <button className="rounded-full px-2 hover:bg-slate-200" onClick={() => setDepts(depts.filter((x) => x !== d))} aria-label={`Remove ${d}`}>✕</button></li>))}</ul>
          <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); const n = newDept.trim(); if (n && !depts.includes(n)) setDepts([...depts, n]); setNewDept(""); }}>
            <input className="input" placeholder="Add department" value={newDept} onChange={(e) => setNewDept(e.target.value)} aria-label="New department" />
            <button className="btn-secondary">Add</button>
          </form>
        </div>)}
        {step === 3 && (<div className="grid gap-4 sm:grid-cols-2">
          {f("Full name", admin.full_name, (v) => setAdmin({ ...admin, full_name: v }), { id: "an" })}
          {f("Email", admin.email, (v) => setAdmin({ ...admin, email: v }), { id: "ae", type: "email", required: true })}
          <p className="text-sm text-slate-500 sm:col-span-2">This person becomes the organisation admin for all branches. You'll get a one-time link to send them.</p>
        </div>)}
        {step === 4 && (<dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-slate-500">Organisation</dt><dd className="font-medium">{org.name}</dd></div>
          <div><dt className="text-slate-500">Branch</dt><dd className="font-medium">{branch.name} ({branch.code})</dd></div>
          <div className="sm:col-span-2"><dt className="text-slate-500">Departments</dt><dd>{depts.join(", ")}</dd></div>
          <div><dt className="text-slate-500">First admin</dt><dd className="font-medium">{admin.full_name || "—"} · {admin.email}</dd></div>
        </dl>)}
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-between border-t border-slate-100 pt-4">
          <button className="btn-secondary" disabled={step === 0 || busy} onClick={() => setStep(step - 1)}>Back</button>
          {step < 4 ? <button className="btn-primary" disabled={!valid[step]} onClick={() => setStep(step + 1)}>Next</button>
            : <button className="btn-primary" disabled={busy} onClick={submit}>{busy ? "Creating…" : "Create hospital"}</button>}
        </div>
      </div>
    </div>
  );
}
