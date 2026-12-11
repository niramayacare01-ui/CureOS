import { useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth";
import { PageHeader, Spinner, Tabs } from "../../../components/ui";
import MasterTable, { type MasterConfig, type Opt } from "./MasterTable";

const CATS: Opt[] = ["cash", "insurance", "scheme", "corporate"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));
const WEEKDAYS: Opt[] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((l, i) => ({ value: String(i), label: l }));
const KINDS: Opt[] = ["consultation", "lab", "radiology", "procedure", "room", "pharmacy", "package", "other"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));
const FORMS: Opt[] = ["tablet", "capsule", "syrup", "suspension", "injection", "drops", "cream", "ointment", "inhaler", "other"].map((v) => ({ value: v, label: v }));
const SCHED: Opt[] = [["unclassified", "Not classified"], ["otc", "OTC"], ["G", "Schedule G"], ["H", "Schedule H"], ["H1", "Schedule H1"], ["X", "Schedule X"], ["NDPS", "NDPS (narcotic)"]].map(([value, label]) => ({ value, label }));
const SEV: Opt[] = ["minor", "moderate", "major", "contraindicated"].map((v) => ({ value: v, label: v }));

export const CONFIGS: Record<string, MasterConfig> = {
  doctors: { table: "doctors", title: "Doctors", scope: "branch", search: ["name", "registration_no", "specialty"], order: "name", importable: true, cols: [
    { key: "name", label: "Name", required: true }, { key: "registration_no", label: "Registration no.", required: true }, { key: "council", label: "Medical council", list: false },
    { key: "qualification", label: "Qualification" }, { key: "specialty", label: "Specialty" },
    { key: "department_id", label: "Department", type: "select", options: "departments", csv: false },
    { key: "consult_service_id", label: "Consultation service", type: "select", options: "consultServices", csv: false, hint: "Charged automatically at check-in" },
    { key: "user_id", label: "Login (user)", type: "select", options: "members", list: false, csv: false, hint: "Link the doctor to their CureOS login so 'My queue' works" } ] },
  schedules: { table: "doctor_schedules", title: "Schedules", scope: "branch", order: "weekday", filterCol: "doctor_id", cols: [
    { key: "doctor_id", label: "Doctor", type: "select", options: "doctors", required: true }, { key: "weekday", label: "Day", type: "select", options: WEEKDAYS, required: true },
    { key: "start_time", label: "From", type: "time", required: true }, { key: "end_time", label: "To", type: "time", required: true },
    { key: "slot_minutes", label: "Slot (min)", type: "number", required: true, def: 15 }, { key: "room", label: "Room" } ] },
  leaves: { table: "doctor_leaves", title: "Doctor leave", scope: "branch", order: "-from_date", filterCol: "doctor_id", cols: [
    { key: "doctor_id", label: "Doctor", type: "select", options: "doctors", required: true }, { key: "from_date", label: "From", type: "date", required: true },
    { key: "to_date", label: "To", type: "date", required: true }, { key: "reason", label: "Reason" } ] },
  services: { table: "services", title: "Services", scope: "org", search: ["code", "name"], order: "code", importable: true, filterCol: "kind", cols: [
    { key: "code", label: "Code", required: true }, { key: "name", label: "Name", required: true }, { key: "kind", label: "Type", type: "select", options: KINDS, required: true },
    { key: "gst_rate_id", label: "GST", type: "select", options: "gst" }, { key: "department_id", label: "Department", type: "select", options: "departments", list: false, csv: false } ] },
  tariffs: { table: "tariffs", title: "Tariffs", scope: "org", order: "-effective_from", versioned: true, importable: true, filterCol: "service_id",
    help: "Prices by patient category and room class. Adding a version closes the previous one the day before; bills keep the price they were charged at.", cols: [
    { key: "service_id", label: "Service", type: "select", options: "services", required: true }, { key: "patient_category", label: "Category", type: "select", options: CATS, required: true },
    { key: "room_class_id", label: "Room class", type: "select", options: "roomClasses", hint: "Leave blank for OPD / any class" },
    { key: "price_paise", label: "Price", type: "money", required: true }, { key: "effective_from", label: "Effective from", type: "date", required: true },
    { key: "effective_to", label: "Effective to", type: "date", form: false }, { key: "version", label: "Version", type: "number", form: false } ] },
  gst: { table: "gst_rates", title: "GST rates", scope: "org", order: "rate_bp", cols: [
    { key: "name", label: "Name", required: true }, { key: "rate_bp", label: "Rate", type: "percent", required: true }, { key: "hsn_sac", label: "HSN / SAC" } ] },
  discounts: { table: "discount_limits", title: "Discount limits", scope: "org", order: "id", help: "The most a role can discount on a bill without approval. Larger discounts wait for someone with billing approval rights.", cols: [
    { key: "role_id", label: "Role", type: "select", options: "roles", required: true }, { key: "max_percent_bp", label: "Max % of bill", type: "percent", required: true },
    { key: "max_amount_paise", label: "Max amount", type: "money", required: true } ] },
  roomClasses: { table: "room_classes", title: "Room classes", scope: "org", order: "name", cols: [{ key: "name", label: "Name", required: true }, { key: "code", label: "Code", required: true }] },
  wards: { table: "wards", title: "Wards", scope: "branch", order: "name", cols: [
    { key: "name", label: "Name", required: true }, { key: "floor", label: "Floor" }, { key: "room_class_id", label: "Room class", type: "select", options: "roomClasses" } ] },
  rooms: { table: "rooms", title: "Rooms", scope: "branch", order: "name", filterCol: "ward_id", cols: [
    { key: "ward_id", label: "Ward", type: "select", options: "wards", required: true }, { key: "name", label: "Room", required: true } ] },
  beds: { table: "beds", title: "Beds", scope: "branch", order: "code", filterCol: "ward_id", search: ["code"], cols: [
    { key: "code", label: "Bed", required: true }, { key: "ward_id", label: "Ward", type: "select", options: "wards", required: true },
    { key: "room_id", label: "Room", type: "select", options: "rooms" },
    { key: "status", label: "Status", type: "select", options: ["vacant", "occupied", "cleaning", "blocked"].map((v) => ({ value: v, label: v })), def: "vacant" } ] },
  print: { table: "print_settings", title: "Print header", scope: "branch", order: "id", cols: [
    { key: "title", label: "Hospital name on prints", required: true }, { key: "address", label: "Address" }, { key: "phone", label: "Phone" },
    { key: "email", label: "Email", list: false }, { key: "gstin", label: "GSTIN" }, { key: "registration", label: "Registration / licence", list: false }, { key: "footer", label: "Footer", list: false } ] },
  series: { table: "number_series", title: "Number series", scope: "branch", order: "kind", noEdit: false, help: "Prefix tokens: {BR} branch code, {YYYY} year, {YY} short year. Yearly series restart at 1 each calendar year.", cols: [
    { key: "kind", label: "Series", editable: false, required: true }, { key: "prefix", label: "Prefix" }, { key: "pad", label: "Digits", type: "number", required: true },
    { key: "next_value", label: "Next number", type: "number", required: true, hint: "Never lower this: numbers must not repeat" },
    { key: "reset", label: "Reset", type: "select", options: [{ value: "never", label: "Never" }, { value: "yearly", label: "Yearly" }] } ] },
  drugs: { table: "drugs", title: "Drugs", scope: "org", search: ["generic_name", "brand_name"], order: "generic_name", importable: true, filterCol: "schedule",
    help: "Enter drug facts from your formulary only. Dose limits, classes and schedules drive the safety checks; blank limits mean no dose check.", cols: [
    { key: "generic_name", label: "Generic", required: true }, { key: "brand_name", label: "Brand" }, { key: "strength", label: "Strength", required: true },
    { key: "strength_mg", label: "mg per unit", type: "number", list: false }, { key: "form", label: "Form", type: "select", options: FORMS, required: true },
    { key: "route", label: "Route", def: "oral", list: false }, { key: "schedule", label: "Schedule", type: "select", options: SCHED, def: "unclassified" },
    { key: "drug_class", label: "Class (duplicate check)" }, { key: "max_single_dose_mg", label: "Max single dose (mg)", type: "number", list: false },
    { key: "max_daily_dose_mg", label: "Max daily dose (mg)", type: "number" }, { key: "paed_max_mg_per_kg_day", label: "Paediatric max (mg/kg/day)", type: "number", list: false },
    { key: "gst_rate_bp", label: "GST", type: "percent", def: 12, list: false } ] },
  interactions: { table: "drug_interactions", title: "Interactions", scope: "org", search: ["generic_a", "generic_b"], order: "generic_a", importable: true,
    help: "Upload your approved interaction table. Major and contraindicated pairs block prescribing until a reason is given.", cols: [
    { key: "generic_a", label: "Generic A", required: true }, { key: "generic_b", label: "Generic B", required: true },
    { key: "severity", label: "Severity", type: "select", options: SEV, required: true }, { key: "note", label: "Note" } ] },
  suppliers: { table: "suppliers", title: "Suppliers", scope: "org", search: ["name"], order: "name", importable: true, cols: [
    { key: "name", label: "Name", required: true }, { key: "gstin", label: "GSTIN" }, { key: "phone", label: "Phone" }, { key: "drug_licence", label: "Drug licence" } ] },
  labTests: { table: "lab_tests", title: "Lab tests", scope: "org", search: ["code", "name"], order: "code", importable: true, cols: [
    { key: "code", label: "Code", required: true }, { key: "name", label: "Name", required: true }, { key: "sample_type", label: "Sample", def: "Blood" },
    { key: "container", label: "Container" }, { key: "tat_minutes", label: "Target TAT (min)", type: "number", def: 240 },
    { key: "service_id", label: "Billing service", type: "select", options: "labServices", csv: false } ] },
  labParams: { table: "lab_parameters", title: "Lab parameters", scope: "org", order: "sort", filterCol: "test_id", cols: [
    { key: "test_id", label: "Test", type: "select", options: "labTests", required: true }, { key: "name", label: "Parameter", required: true }, { key: "unit", label: "Unit" },
    { key: "kind", label: "Type", type: "select", options: [{ value: "numeric", label: "Numeric" }, { value: "text", label: "Text" }], def: "numeric" },
    { key: "sort", label: "Order", type: "number", def: 1 }, { key: "delta_percent", label: "Delta check %", type: "number" } ] },
  labRanges: { table: "lab_ref_ranges", title: "Reference ranges", scope: "org", order: "parameter_id", filterCol: "parameter_id", help: "Age and sex specific. The most specific matching range is used.", cols: [
    { key: "parameter_id", label: "Parameter", type: "select", options: "labParams", required: true },
    { key: "sex", label: "Sex", type: "select", options: [{ value: "any", label: "Any" }, { value: "male", label: "Male" }, { value: "female", label: "Female" }], def: "any" },
    { key: "age_min_years", label: "Age from (y)", type: "number", def: 0 }, { key: "age_max_years", label: "Age below (y)", type: "number", def: 150 },
    { key: "low", label: "Low", type: "number" }, { key: "high", label: "High", type: "number" },
    { key: "critical_low", label: "Critical low", type: "number" }, { key: "critical_high", label: "Critical high", type: "number" } ] },
};

const GROUPS: { key: string; label: string; tabs: [string, string][] }[] = [
  { key: "clinical", label: "Doctors", tabs: [["doctors", "Doctors"], ["schedules", "Schedules"], ["leaves", "Leave"]] },
  { key: "tariff", label: "Services & tariffs", tabs: [["services", "Services"], ["tariffs", "Tariffs"], ["gst", "GST rates"], ["discounts", "Discount limits"]] },
  { key: "beds", label: "Wards & beds", tabs: [["roomClasses", "Room classes"], ["wards", "Wards"], ["rooms", "Rooms"], ["beds", "Beds"]] },
  { key: "pharmacy", label: "Drugs", tabs: [["drugs", "Drug master"], ["interactions", "Interactions"], ["suppliers", "Suppliers"]] },
  { key: "lab", label: "Lab", tabs: [["labTests", "Tests"], ["labParams", "Parameters"], ["labRanges", "Reference ranges"]] },
  { key: "settings", label: "Prints & numbering", tabs: [["print", "Print header"], ["series", "Number series"]] },
];

export default function Masters() {
  const a = useAuth();
  const [group, setGroup] = useState("clinical");
  const [tab, setTab] = useState("doctors");
  const [lookups, setLookups] = useState<Record<string, Opt[]> | null>(null);
  const [ver, setVer] = useState(0);

  useEffect(() => {
    if (!a.orgId || !a.branchId) return;
    (async () => {
      const org = a.orgId!, br = a.branchId!;
      const orBr = `branch_id.is.null,branch_id.eq.${br}`;
      const [dep, svc, gst, rc, wd, rm, doc, rl, mem, lt, lp] = await Promise.all([
        supabase.from("departments").select("id, name").eq("branch_id", br).eq("is_active", true).order("name"),
        supabase.from("services").select("id, code, name, kind").eq("org_id", org).or(orBr).eq("is_active", true).order("code"),
        supabase.from("gst_rates").select("id, name").eq("org_id", org).eq("is_active", true),
        supabase.from("room_classes").select("id, name").eq("org_id", org).eq("is_active", true),
        supabase.from("wards").select("id, name").eq("branch_id", br),
        supabase.from("rooms").select("id, name").eq("branch_id", br),
        supabase.from("doctors").select("id, name").eq("org_id", org).or(orBr).order("name"),
        supabase.from("roles").select("id, name").eq("org_id", org).eq("is_active", true).order("name"),
        supabase.from("memberships").select("user_id, profiles(full_name, email)").eq("org_id", org).eq("is_active", true),
        supabase.from("lab_tests").select("id, name").eq("org_id", org).order("name"),
        supabase.from("lab_parameters").select("id, name, lab_tests(name)").eq("org_id", org).order("name"),
      ]);
      const o = (rows: any, lab = (r: any) => r.name) => ((rows.data ?? []) as any[]).map((r) => ({ value: r.id, label: lab(r) }));
      setLookups({
        departments: o(dep), services: o(svc, (r) => `${r.code} · ${r.name}`), consultServices: o({ data: (svc.data ?? []).filter((s: any) => s.kind === "consultation") }, (r) => r.name),
        labServices: o({ data: (svc.data ?? []).filter((s: any) => s.kind === "lab") }, (r) => r.name),
        gst: o(gst), roomClasses: o(rc), wards: o(wd), rooms: o(rm), doctors: o(doc), roles: o(rl),
        members: ((mem.data ?? []) as any[]).map((m) => ({ value: m.user_id, label: m.profiles?.full_name || m.profiles?.email || m.user_id })),
        labTests: o(lt), labParams: o(lp, (r) => `${r.lab_tests?.name ?? ""} · ${r.name}`),
      });
    })();
  }, [a.orgId, a.branchId, ver]);

  const g = GROUPS.find((x) => x.key === group)!;
  return (
    <div>
      <PageHeader title="Masters & settings" subtitle={`${a.currentBranch?.name ?? ""} · ${a.can("admin", "edit") ? "You can edit" : "Read only"}`} />
      <div className="mb-3 flex flex-wrap gap-2">
        {GROUPS.map((x) => <button key={x.key} className={x.key === group ? "btn-primary py-1.5" : "btn-secondary py-1.5"} onClick={() => { setGroup(x.key); setTab(x.tabs[0][0]); setVer((v) => v + 1); }}>{x.label}</button>)}
      </div>
      <Tabs tabs={g.tabs.map(([key, label]) => ({ key, label }))} value={tab} onChange={(k) => { setTab(k); setVer((v) => v + 1); }} />
      {!lookups ? <Spinner /> : <MasterTable key={tab} cfg={CONFIGS[tab]} lookups={lookups} />}
    </div>
  );
}
