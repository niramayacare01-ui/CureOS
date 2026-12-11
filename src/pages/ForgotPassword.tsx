import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { Alert } from "../components/ui";
import { AuthLayout } from "./Login";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/set-password` });
    setBusy(false);
    if (error && !/rate limit/i.test(error.message)) setErr(error.message);
    else if (error) setErr("Too many requests. Please wait a few minutes and try again.");
    else setSent(true);
  }
  return (
    <AuthLayout title="Reset password">
      {sent ? (
        <Alert kind="success">If an account exists for that email, a reset link is on its way. Your administrator can also issue you a new set-password link.</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div><label className="label" htmlFor="email">Email</label>
            <input id="email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          {err && <Alert kind="error">{err}</Alert>}
          <button className="btn-primary w-full" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</button>
        </form>
      )}
      <Link to="/login" className="mt-4 block text-sm text-brand-700 hover:underline">Back to sign in</Link>
    </AuthLayout>
  );
}
