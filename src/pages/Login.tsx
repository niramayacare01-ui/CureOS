import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { Alert } from "../components/ui";

export function AuthLayout({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm p-8">
        <p className="text-xl font-bold text-brand-800">CureOS</p>
        <h1 className="mb-6 mt-1 text-lg font-semibold">{title}</h1>
        {children}
      </div>
    </div>
  );
}

export default function Login() {
  const { session, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [timedOut] = useState(() => { const t = sessionStorage.getItem("cureos.timedOut"); sessionStorage.removeItem("cureos.timedOut"); return !!t; });

  if (!loading && session) return <Navigate to="/" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setErr(error.message === "Invalid login credentials" ? "Email or password is incorrect." : error.message);
  }

  return (
    <AuthLayout title="Sign in">
      {timedOut && <div className="mb-4"><Alert kind="warn">You were signed out after 15 minutes without activity.</Alert></div>}
      <form onSubmit={submit} className="space-y-4">
        <div><label className="label" htmlFor="email">Email</label>
          <input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div><label className="label" htmlFor="pw">Password</label>
          <input id="pw" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        {err && <Alert kind="error">{err}</Alert>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <Link to="/forgot-password" className="text-brand-700 hover:underline">Forgot password?</Link>
      </div>
      <p className="mt-6 text-xs text-slate-500">Access is by invitation only. Ask your hospital administrator for an invite.</p>
    </AuthLayout>
  );
}
