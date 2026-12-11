// Dates DD-MMM-YYYY in Asia/Kolkata. Money stored in paise.
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
export function fmtDate(v?: string | Date | null): string {
  if (!v) return "—";
  const d = new Date(v);
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "numeric", year: "numeric" }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${get("day")}-${MONTHS[Number(get("month")) - 1]}-${get("year")}`;
}
export function fmtDateTime(v?: string | Date | null): string {
  if (!v) return "—";
  const t = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date(v));
  return `${fmtDate(v)} ${t}`;
}
export function fmtINR(paise: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);
}
export function todayIST(): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return p; // YYYY-MM-DD
}
export function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
export function fmtDay(iso?: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}-${MONTHS[Number(m) - 1]}-${y}`;
}
export function fmtTime(t?: string | null): string {
  if (!t) return "—";
  const [h, m] = t.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM"; const hh = h % 12 || 12;
  return `${hh}:${String(m).padStart(2, "0")} ${ap}`;
}
export function ageOf(dob?: string | null): string {
  if (!dob) return "age ?";
  const t = todayIST(); const [y, m, d] = dob.split("-").map(Number); const [ty, tm, td] = t.split("-").map(Number);
  let yrs = ty - y; if (tm < m || (tm === m && td < d)) yrs--;
  if (yrs >= 2) return `${yrs} y`;
  const months = (ty - y) * 12 + (tm - m) - (td < d ? 1 : 0);
  return months >= 1 ? `${months} m` : "< 1 m";
}
export function toPaise(rupees: string | number): number {
  const n = typeof rupees === "number" ? rupees : parseFloat(String(rupees).replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
export const rupees = (paise: number) => (paise / 100).toFixed(2);
export function friendlyError(e: any): string {
  const m: string = e?.message ?? String(e ?? "Something went wrong");
  if (/row-level security|not allowed|permission denied/i.test(m)) return "You don't have permission to do that.";
  if (/appt_no_double_booking/.test(m)) return "That slot was just booked by someone else. Pick another slot.";
  if (/duplicate key/.test(m)) return "That already exists.";
  return m.replace(/^SAFETY: /, "Safety check: ");
}
