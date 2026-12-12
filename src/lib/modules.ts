// Module catalogue shown on role home pages. Keys match public.modules.
export type ModuleInfo = { key: string; name: string; blurb: string; stage: string; path?: string };
export const MODULES: ModuleInfo[] = [
  { key: "registration", name: "Patient registration", blurb: "Register patients, UHID cards, search", stage: "P04", path: "/patients" },
  { key: "appointments", name: "Appointments & queue", blurb: "Slots, tokens and the live queue", stage: "P05", path: "/appointments" },
  { key: "opd_emr", name: "Clinical notes (EMR)", blurb: "OPD consultation and notes", stage: "P06", path: "/queue" },
  { key: "prescriptions", name: "Prescriptions", blurb: "Generic-first prescribing with safety checks", stage: "P07", path: "/queue" },
  { key: "billing", name: "Billing", blurb: "Bills, receipts and the cash desk", stage: "P08", path: "/billing" },
  { key: "pharmacy", name: "Pharmacy", blurb: "Dispensing, batches and stock", stage: "P09", path: "/pharmacy" },
  { key: "lab", name: "Laboratory", blurb: "Samples, results and sign-off", stage: "P10", path: "/lab" },
  { key: "radiology", name: "Radiology", blurb: "Orders, worklist and reports", stage: "P11", path: "/radiology" },
  { key: "ipd", name: "Admissions & beds", blurb: "Bed board, admissions, transfers", stage: "P12", path: "/ipd" },
  { key: "ipd", name: "Ward rounds", blurb: "Progress notes, orders and consults", stage: "P14", path: "/rounds" },
  { key: "nursing", name: "Nursing station", blurb: "Vitals, NEWS2, MAR and handover", stage: "P13", path: "/nursing" },
  { key: "emergency", name: "Emergency", blurb: "Triage, tracking board, MLC and ambulance log", stage: "P16", path: "/emergency" },
  { key: "ot", name: "Operation theatre", blurb: "Bookings, WHO checklist, implants and utilisation", stage: "P17", path: "/ot" },
  { key: "insurance", name: "Insurance desk", blurb: "Pre-auth, queries and claims", stage: "P18", path: "/insurance" },
  { key: "inventory", name: "Central stores", blurb: "Indents, purchase and stock", stage: "P19", path: "/stores" },
  { key: "support", name: "Support services", blurb: "Assets, CSSD, housekeeping, linen, diet, waste", stage: "P19", path: "/support" },
  { key: "hr", name: "HR & rosters", blurb: "Staff, credentials and rosters", stage: "P20", path: "/hr" },
  { key: "quality", name: "Quality", blurb: "Incidents and NABH indicators", stage: "P21", path: "/quality" },
  { key: "mis", name: "Reports & MIS", blurb: "Census, revenue and turnaround", stage: "P21", path: "/mis" },
  { key: "medical_records", name: "Medical records", blurb: "Record requests and release", stage: "P15" },
  { key: "audit", name: "Audit log", blurb: "Every change, view, export and print", stage: "P02", path: "/admin/audit" },
];
export const ACTIONS = ["view", "create", "edit", "approve", "export", "print"] as const;
export const moduleName = (k: string) => (k === "admin" ? "Administration" : MODULES.find((m) => m.key === k)?.name ?? k);
