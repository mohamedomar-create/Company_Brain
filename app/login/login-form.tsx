"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Dict } from "@/lib/i18n";
import { supabaseBrowser } from "@/lib/supabase/browser";

export function LoginForm({ d }: { d: Dict }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    // Our own check, in the page's language (no browser bubble): item 12.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError(d.loginBadEmail);
    setBusy(true); setError(null);
    // Invite-only: the database refuses to create accounts for emails without an invitation.
    const { error } = await supabaseBrowser().auth.signInWithOtp({
      email: email.trim().toLowerCase(), options: { shouldCreateUser: true },
    });
    setBusy(false);
    if (!error) return setStep("code");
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
      <button className="btn" disabled={busy}>{d.loginVerify}</button>
      <button type="button" className="btn ghost" onClick={() => { setStep("email"); setCode(""); setError(null); }}>
        {d.loginChangeEmail}
      </button>
    </form>
  );
}
