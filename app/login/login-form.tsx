"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Dict } from "@/lib/i18n";
import { fmtNumber } from "@/lib/format";
import { supabaseBrowser } from "@/lib/supabase/browser";

export function LoginForm({ d }: { d: Dict }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Item 24: a new code can be requested again after a short wait (the email provider limits how often).
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function request() {
    return supabaseBrowser().auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: true } });
  }

  async function resend() {
    if (wait > 0 || busy) return;
    setBusy(true); setError(null); setNotice(null);
    const { error } = await request();
    setBusy(false);
    if (error) return setError(/rate|seconds|too many/i.test(error.message) ? d.loginResendIn.replace("{n}", fmtNumber(60, d.lang)) : d.loginGenericError);
    setNotice(d.loginResent);
    setWait(60);
  }

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    // Our own check, in the page's language (no browser bubble): item 12.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError(d.loginBadEmail);
    setBusy(true); setError(null);
    // Invite-only: the database refuses to create accounts for emails without an invitation.
    const { error } = await request();
    setBusy(false);
    if (!error) { setWait(60); return setStep("code"); }
    setError(/database error|not_invited|signups not allowed/i.test(error.message) ? d.loginNotInvited : d.loginGenericError);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[0-9٠-٩]{6,10}$/.test(code.trim())) return setError(d.loginBadCode);
    setBusy(true); setError(null);
    const { error } = await supabaseBrowser().auth.verifyOtp({
      email: email.trim().toLowerCase(), token: code.trim().replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)), type: "email",
    });
    if (error) { setBusy(false); return setError(d.loginBadCode); }
    router.replace("/");
    router.refresh();
  }

  if (step === "email") {
    return (
      <form onSubmit={sendCode} noValidate className="login" style={{ margin: 0, padding: 0 }}>
        <h2 style={{ margin: 0 }}>{d.loginTitle}</h2>
        <label className="field">
          {d.loginEmail}
          <input className="input" type="email" dir="ltr" required autoComplete="email"
            value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn" disabled={busy}>{d.loginSendCode}</button>
      </form>
    );
  }
  return (
    <form onSubmit={verify} noValidate className="login" style={{ margin: 0, padding: 0 }}>
      <p>{d.loginCodeSent} <span dir="ltr">({email})</span></p>
      <label className="field">
        {d.loginCode}
        <input className="input" inputMode="numeric" autoComplete="one-time-code" dir="ltr" required
          pattern="[0-9]{6,10}" value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && !error && <p role="status" data-testid="resent">{notice}</p>}
      <button className="btn" disabled={busy}>{d.loginVerify}</button>
      <button type="button" className="btn ghost" onClick={resend} disabled={busy || wait > 0} data-testid="resend">
        {wait > 0 ? d.loginResendIn.replace("{n}", fmtNumber(wait, d.lang)) : d.loginResend}
      </button>
      <button type="button" className="btn ghost" onClick={() => { setStep("email"); setCode(""); setError(null); setNotice(null); }}>
        {d.loginChangeEmail}
      </button>
    </form>
  );
}
