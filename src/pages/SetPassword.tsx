import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { Alert, Spinner } from "../components/ui";
import { AuthLayout } from "./Login";

export default function SetPassword() {
  const { session, loading, refresh } = useAuth();
  const nav = useNavigate();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const linkError = new URLSearchParams(window.location.hash.slice(1)).get("error_description");

  if (loading) return <Spinner />;
  if (!session) return (
    <AuthLayout title="Set your password">
      <Alert kind="error">{linkError ?? "This link is invalid or has expired."} Ask your administrator for a new set-password link.</Alert>
    </AuthLayout>
  );

  async function submit(e: FormEvent) {
    e.preventDefault(); setErr("");
    if (pw.length < 10) return setErr("Use at least 10 characters.");
    if (pw !== pw2) return setErr("Passwords do not match.");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (!error && name.trim()) await supabase.from("profiles").update({ full_name: name.trim() }).eq("id", session!.user.id);
    setBusy(false);
    if (error) return setErr(error.message);
    await refresh();
    nav("/", { replace: true });
  }

  return (
    <AuthLayout title="Set your password">
      <p className="mb-4 text-sm text-slate-600">Signed in as {session.user.email}</p>
      <form onSubmit={submit} className="space-y-4">
        <div><label className="label" htmlFor="name">Full name (optional)</label>
          <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div><label className="label" htmlFor="pw">New password</label>
          <input id="pw" className="input" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></div>
        <div><label className="label" htmlFor="pw2">Confirm password</label>
          <input id="pw2" className="input" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /></div>
        {err && <Alert kind="error">{err}</Alert>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
      </form>
    </AuthLayout>
  );
}
