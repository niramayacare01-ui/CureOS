import { supabase } from "../../lib/supabase";

export type Slot = { time: string; taken: boolean };
// Free slots for a doctor on a date: schedule minus leave minus live bookings
export async function slotsFor(doctorId: string, date: string): Promise<{ slots: Slot[]; onLeave: boolean }> {
  const dow = new Date(date + "T00:00:00Z").getUTCDay();
  const [s, l, b] = await Promise.all([
    supabase.from("doctor_schedules").select("start_time, end_time, slot_minutes").eq("doctor_id", doctorId).eq("weekday", dow).eq("is_active", true).order("start_time"),
    supabase.from("doctor_leaves").select("id").eq("doctor_id", doctorId).eq("is_active", true).lte("from_date", date).gte("to_date", date),
    supabase.from("appointments").select("slot_start").eq("doctor_id", doctorId).eq("appt_date", date).not("status", "in", "(cancelled,no_show)").not("slot_start", "is", null),
  ]);
  if (s.error) throw s.error;
  if ((l.data ?? []).length) return { slots: [], onLeave: true };
  const taken = new Set((b.data ?? []).map((x: any) => String(x.slot_start).slice(0, 5)));
  const out: Slot[] = [];
  for (const r of (s.data ?? []) as any[]) {
    const [sh, sm] = r.start_time.split(":").map(Number); const [eh, em] = r.end_time.split(":").map(Number);
    for (let m = sh * 60 + sm; m + r.slot_minutes <= eh * 60 + em; m += r.slot_minutes) {
      const t = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      out.push({ time: t, taken: taken.has(t) });
    }
  }
  return { slots: out, onLeave: false };
}
