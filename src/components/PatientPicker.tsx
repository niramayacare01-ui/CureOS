import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { ageOf } from "../lib/format";

export type PatientLite = { id: string; uhid: string; full_name: string; sex: string; dob: string | null; mobile: string | null; category: string; branch_id: string };
export const PATIENT_COLS = "id, uhid, full_name, sex, dob, mobile, category, branch_id";

// Global patient search by UHID, mobile or name (active records only)
export async function searchPatients(orgId: string, q: string, limit = 10): Promise<PatientLite[]> {
  const s = q.trim().replace(/[%,()]/g, "");
  if (s.length < 2) return [];
  let query = supabase.from("patients").select(PATIENT_COLS).eq("org_id", orgId).eq("status", "active").limit(limit);
  if (/^\d{10}$/.test(s)) query = query.eq("mobile", s);
  else if (/^\d{3,9}$/.test(s)) query = query.or(`mobile.like.${s}%,uhid.ilike.%${s}`);
  else if (/-/.test(s)) query = query.ilike("uhid", `%${s}%`);
  else query = query.ilike("full_name", `%${s}%`);
  const { data, error } = await query.order("full_name");
  if (error) throw error;
  return data as PatientLite[];
}

export default function PatientPicker({ onSelect, autoFocus, label = "Find patient" }: { onSelect: (p: PatientLite) => void; autoFocus?: boolean; label?: string }) {
  const a = useAuth();
  const [q, setQ] = useState("");
  const [res, setRes] = useState<PatientLite[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [hi, setHi] = useState(0);
  useEffect(() => {
    if (!a.orgId) return;
    const t = setTimeout(async () => {
      if (q.trim().length < 2) { setRes([]); return; }
      setBusy(true); setErr("");
      try { setRes(await searchPatients(a.orgId!, q)); setHi(0); } catch { setErr("Search failed"); } finally { setBusy(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, a.orgId]);
  const pick = (p: PatientLite) => { onSelect(p); setQ(""); setRes([]); };
  return (
    <div className="relative">
      <label className="label" htmlFor="pp">{label}</label>
      <input id="pp" className="input" autoFocus={autoFocus} placeholder="UHID, mobile or name" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, res.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          if (e.key === "Enter" && res[hi]) { e.preventDefault(); pick(res[hi]); }
        }} autoComplete="off" role="combobox" aria-expanded={res.length > 0} />
      {(busy || err || (q.trim().length >= 2 && res.length === 0) || res.length > 0) && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg" role="listbox">
          {busy && <li className="px-3 py-2 text-sm text-slate-500">Searching…</li>}
          {err && <li className="px-3 py-2 text-sm text-red-700">{err}</li>}
          {!busy && !err && res.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">No patient found</li>}
          {res.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === hi}>
              <button type="button" className={`w-full px-3 py-2 text-left text-sm ${i === hi ? "bg-brand-50" : "hover:bg-slate-50"}`} onClick={() => pick(p)}>
                <span className="font-medium">{p.full_name}</span> <span className="text-slate-500">· {p.uhid} · {p.sex[0].toUpperCase()}/{ageOf(p.dob)} · {p.mobile ?? "no mobile"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
