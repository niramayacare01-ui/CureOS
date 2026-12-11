import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export type Org = { id: string; name: string; city: string | null; state: string | null; is_demo: boolean };
export type Branch = { id: string; org_id: string; name: string; code: string; city: string | null };
export type Membership = { id: string; org_id: string; branch_id: string | null; is_org_admin: boolean };
type Profile = { id: string; full_name: string; email: string };

type Ctx = {
  session: Session | null;
  loading: boolean;
  profile: Profile | null;
  isPlatformAdmin: boolean;
  memberships: Membership[];
  orgs: Org[];
  branches: Branch[];          // branches the user can access, across orgs
  orgId: string | null;
  branchId: string | null;
  currentOrg: Org | null;
  currentBranch: Branch | null;
  isOrgAdmin: boolean;
  perms: Set<string>;           // "module.action" for the current branch
  roleNames: string[];
  permsLoading: boolean;
  can: (module: string, action?: string) => boolean;
  setBranch: (branchId: string) => void;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthCtx = createContext<Ctx | null>(null);
const KEY = "cureos.branch";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isPlatformAdmin, setPA] = useState(false);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState<string | null>(() => localStorage.getItem(KEY));
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const [roleNames, setRoleNames] = useState<string[]>([]);
  const [permsKey, setPermsKey] = useState<string | null>(null);

  const [dataLoading, setDataLoading] = useState(false);
  const loadedUid = useRef<string | null>(null);

  const load = useCallback(async (s: Session | null) => {
    if (!s) { loadedUid.current = null; setProfile(null); setPA(false); setMemberships([]); setOrgs([]); setBranches([]); return; }
    const uid = s.user.id;
    // show a loader only when the signed-in person changes, not on hourly token refresh
    const firstLoad = loadedUid.current !== uid;
    if (firstLoad) setDataLoading(true);
    const [p, pa, m] = await Promise.all([
      supabase.from("profiles").select("id, full_name, email").eq("id", uid).maybeSingle(),
      supabase.from("platform_admins").select("user_id").eq("user_id", uid).maybeSingle(),
      supabase.from("memberships").select("id, org_id, branch_id, is_org_admin").eq("user_id", uid).eq("is_active", true),
    ]);
    setProfile(p.data as Profile | null);
    setPA(!!pa.data);
    const mem = (m.data ?? []) as Membership[];
    setMemberships(mem);
    const orgIds = [...new Set(mem.map((x) => x.org_id))];
    if (orgIds.length) {
      const [o, b] = await Promise.all([
        supabase.from("organisations").select("id, name, city, state, is_demo").in("id", orgIds).order("name"),
        supabase.from("branches").select("id, org_id, name, code, city").in("org_id", orgIds).eq("is_active", true).order("name"),
      ]);
      setOrgs((o.data ?? []) as Org[]);
      setBranches((b.data ?? []) as Branch[]);
    } else { setOrgs([]); setBranches([]); }
    loadedUid.current = uid;
    if (firstLoad) setDataLoading(false);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => { setSession(data.session); await load(data.session); setLoading(false); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      setTimeout(() => { load(s); }, 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [load]);

  // keep the selected branch valid
  useEffect(() => {
    if (!branches.length) return;
    if (!branchId || !branches.some((b) => b.id === branchId)) {
      setBranchId(branches[0].id); localStorage.setItem(KEY, branches[0].id);
    }
  }, [branches, branchId]);

  const currentBranch = branches.find((b) => b.id === branchId) ?? null;
  const currentOrg = orgs.find((o) => o.id === currentBranch?.org_id) ?? null;
  const orgId = currentOrg?.id ?? null;
  const flagAdmin = !!orgId && memberships.some((m) => m.org_id === orgId && m.is_org_admin);
  const isOrgAdmin = flagAdmin || roleNames.includes("Org admin");
  const curBranchId = currentBranch?.id ?? null;

  // permissions are enforced in the database; the app uses them only to choose what to show
  useEffect(() => {
    const key = `${orgId}|${curBranchId}`;
    if (!orgId || !curBranchId) { setPerms(new Set()); setRoleNames([]); setPermsKey(key); return; }
    let live = true;
    Promise.all([
      supabase.rpc("my_permissions", { _org: orgId, _branch: curBranchId }),
      supabase.rpc("my_roles", { _org: orgId, _branch: curBranchId }),
    ]).then(([p, r]) => {
      if (!live) return;
      setPerms(new Set(((p.data ?? []) as { module: string; action: string }[]).map((x) => `${x.module}.${x.action}`)));
      setRoleNames(((r.data ?? []) as { name: string }[]).map((x) => x.name));
      setPermsKey(key);
    });
    return () => { live = false; };
  }, [orgId, curBranchId, memberships]);
  // perms are "loading" until they match the branch on screen, so guards never act on stale perms
  const permsLoading = permsKey !== `${orgId}|${curBranchId}`;

  const value = useMemo<Ctx>(() => ({
    session, loading: loading || dataLoading, profile, isPlatformAdmin, memberships, orgs, branches,
    orgId, branchId: currentBranch?.id ?? null, currentOrg, currentBranch, isOrgAdmin,
    perms, roleNames, permsLoading: permsLoading || dataLoading,
    can: (module, action = "view") => perms.has(`${module}.${action}`),
    setBranch: (id) => { setBranchId(id); localStorage.setItem(KEY, id); },
    refresh: () => load(session),
    signOut: async () => { localStorage.removeItem(KEY); await supabase.auth.signOut(); },
  }), [session, loading, dataLoading, profile, isPlatformAdmin, memberships, orgs, branches, orgId, currentBranch, currentOrg, isOrgAdmin, perms, roleNames, permsLoading, load]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  const c = useContext(AuthCtx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}

// Sign out after 15 idle minutes (shared across tabs).
export function useIdleTimeout(active: boolean, minutes = 15) {
  useEffect(() => {
    if (!active) return;
    const KEY_T = "cureos.lastActive";
    const touch = () => localStorage.setItem(KEY_T, String(Date.now()));
    touch();
    const events = ["mousedown", "keydown", "scroll", "touchstart"];
    let last = 0;
    const onAct = () => { const n = Date.now(); if (n - last > 5000) { last = n; touch(); } };
    events.forEach((e) => window.addEventListener(e, onAct, { passive: true }));
    const iv = setInterval(async () => {
      const t = Number(localStorage.getItem(KEY_T) ?? Date.now());
      if (Date.now() - t > minutes * 60_000) {
        sessionStorage.setItem("cureos.timedOut", "1");
        await supabase.auth.signOut();
      }
    }, 15_000);
    return () => { events.forEach((e) => window.removeEventListener(e, onAct)); clearInterval(iv); };
  }, [active, minutes]);
}
