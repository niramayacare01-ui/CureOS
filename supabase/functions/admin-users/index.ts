// CureOS admin-users: server-side onboarding and invite-only user creation.
// Permissions are checked here on the server, never only in the UI.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SITE = "https://cureos-eight.vercel.app";
const allowedOrigin = (o: string | null) =>
  !!o && (o === SITE || /^https:\/\/[a-z0-9-]+-cure-os\.vercel\.app$/.test(o) || o === "http://localhost:5173");

const emailOk = (e: unknown) => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service, { auth: { persistSession: false } });

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u, error: uErr } = await admin.auth.getUser(token);
  if (uErr || !u?.user) return json({ error: "Not signed in" }, 401);
  const caller = u.user;

  const origin = req.headers.get("origin");
  const redirectTo = `${allowedOrigin(origin) ? origin : SITE}/set-password`;

  const { data: pa } = await admin.from("platform_admins").select("user_id").eq("user_id", caller.id).maybeSingle();
  const isPlatform = !!pa;

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

  // create or find a user, returning a one-time set-password link for new users
  async function ensureUser(email: string, fullName: string) {
    const { data, error } = await admin.auth.admin.generateLink({
      type: "invite", email, options: { redirectTo, data: { full_name: fullName } },
    });
    if (!error && data?.user) {
      await admin.from("profiles").upsert({ id: data.user.id, email, full_name: fullName });
      return { userId: data.user.id, link: data.properties?.action_link ?? null, isNew: true };
    }
    // existing user: look up by email through profiles
    const { data: prof } = await admin.from("profiles").select("id").ilike("email", email).maybeSingle();
    if (prof) return { userId: prof.id as string, link: null, isNew: false };
    throw new Error(error?.message ?? "Could not create user");
  }

  try {
    if (body.action === "onboard_org") {
      if (!isPlatform) return json({ error: "Only platform super admins can onboard organisations" }, 403);
      const org = body.org ?? {}, br = body.branch ?? {}, ad = body.admin ?? {};
      const depts: string[] = Array.isArray(body.departments) ? body.departments.map((d: unknown) => str(d, 80)).filter(Boolean) : [];
      if (!str(org.name)) return json({ error: "Organisation name is required" }, 400);
      if (!str(br.name) || !/^[A-Z0-9]{2,8}$/.test(str(br.code, 8).toUpperCase())) return json({ error: "Branch name and a 2–8 character code are required" }, 400);
      if (!emailOk(ad.email)) return json({ error: "A valid admin email is required" }, 400);

      const { data: o, error: oe } = await admin.from("organisations").insert({
        name: str(org.name), legal_name: str(org.legal_name) || null, gstin: str(org.gstin, 15).toUpperCase() || null,
        city: str(org.city) || null, state: str(org.state) || null, phone: str(org.phone, 20) || null,
        email: emailOk(org.email) ? org.email : null, created_by: caller.id,
      }).select().single();
      if (oe) throw oe;
      const { data: b, error: be } = await admin.from("branches").insert({
        org_id: o.id, name: str(br.name), code: str(br.code, 8).toUpperCase(), address: str(br.address, 400) || null,
        city: str(br.city) || null, state: str(br.state) || null, pincode: str(br.pincode, 6) || null,
        phone: str(br.phone, 20) || null, bed_count: Number.isInteger(br.bed_count) ? br.bed_count : null,
      }).select().single();
      if (be) throw be;
      if (depts.length) {
        const { error: de } = await admin.from("departments").insert(
          [...new Set(depts)].map((name) => ({ org_id: o.id, branch_id: b.id, name })));
        if (de) throw de;
      }
      const usr = await ensureUser(ad.email.toLowerCase(), str(ad.full_name));
      const { error: me } = await admin.from("memberships").insert({
        user_id: usr.userId, org_id: o.id, branch_id: null, is_org_admin: true, created_by: caller.id,
      });
      if (me) throw me;
      return json({ org_id: o.id, branch_id: b.id, admin_is_new: usr.isNew, set_password_link: usr.link });
    }

    if (body.action === "invite_member") {
      const orgId = str(body.org_id, 36);
      if (!orgId) return json({ error: "org_id is required" }, 400);
      if (!isPlatform) {
        const { data: m } = await admin.from("memberships").select("id")
          .eq("user_id", caller.id).eq("org_id", orgId).eq("is_active", true).eq("is_org_admin", true).limit(1);
        if (!m?.length) return json({ error: "Only organisation admins can invite users" }, 403);
      }
      if (!emailOk(body.email)) return json({ error: "A valid email is required" }, 400);
      const branchId = body.branch_id ? str(body.branch_id, 36) : null;
      if (branchId) {
        const { data: b } = await admin.from("branches").select("id").eq("id", branchId).eq("org_id", orgId).maybeSingle();
        if (!b) return json({ error: "Branch does not belong to this organisation" }, 400);
      }
      const usr = await ensureUser(body.email.toLowerCase(), str(body.full_name));
      const { error: me } = await admin.from("memberships").insert({
        user_id: usr.userId, org_id: orgId, branch_id: branchId, is_org_admin: !!body.is_org_admin, created_by: caller.id,
      });
      if (me) {
        if ((me as any).code === "23505") return json({ error: "This user already has that access" }, 409);
        throw me;
      }
      return json({ user_is_new: usr.isNew, set_password_link: usr.link });
    }

    if (body.action === "new_set_password_link") {
      // re-issue a link for a member who has not set a password yet
      const orgId = str(body.org_id, 36), userId = str(body.user_id, 36);
      if (!isPlatform) {
        const { data: m } = await admin.from("memberships").select("id")
          .eq("user_id", caller.id).eq("org_id", orgId).eq("is_active", true).eq("is_org_admin", true).limit(1);
        if (!m?.length) return json({ error: "Only organisation admins can do this" }, 403);
      }
      const { data: target } = await admin.from("memberships").select("id").eq("user_id", userId).eq("org_id", orgId).limit(1);
      if (!target?.length) return json({ error: "User is not in this organisation" }, 404);
      const { data: prof } = await admin.from("profiles").select("email").eq("id", userId).single();
      const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email: prof!.email, options: { redirectTo } });
      if (error) throw error;
      return json({ set_password_link: data.properties?.action_link });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error("admin-users error", (e as Error).message);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
