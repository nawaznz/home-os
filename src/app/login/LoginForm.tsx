"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import ui from "@/components/ui.module.css";
import styles from "../auth.module.css";

/**
 * Sign in with a six-digit code sent by email. Type the code here in the
 * installed app (its cookies are separate from Safari's). The link in the email
 * fills the code in when opened in a browser.
 */
export function LoginForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [code, setCode] = useState(params.get("code") ?? "");
  const [stage, setStage] = useState<"email" | "code">(params.get("code") ? "code" : "email");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const autoTried = useRef(false);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.status === 429) setMessage("Too many tries. Wait 15 minutes and try again.");
      else if (!res.ok) setMessage("That didn't work. Check the address and try again.");
      else {
        setStage("code");
        setMessage("If that address belongs to this household, a code is on its way.");
      }
    } catch {
      setMessage("No connection. Try again when you have a signal.");
    } finally {
      setBusy(false);
    }
  }

  async function verify(value = code, e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, code: value }),
      });
      if (res.ok) {
        window.location.replace("/");
        return;
      }
      setMessage(
        res.status === 429
          ? "Too many tries. Wait a while and ask for a new code."
          : "That code didn't work. Codes last 10 minutes and work once.",
      );
    } catch {
      setMessage("No connection. Try again when you have a signal.");
    } finally {
      setBusy(false);
    }
  }

  // Opened from the email link: sign straight in.
  useEffect(() => {
    if (autoTried.current) return;
    const linkCode = params.get("code");
    if (linkCode && params.get("email")) {
      autoTried.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- signing in from the email link is a one-off on load
      void verify(linkCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on load
  }, []);

  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Home</h1>
      {stage === "email" ? (
        <form className={styles.form} onSubmit={sendCode}>
          <label className={ui.field}>
            Your email
            <input
              className={ui.input}
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <button className={ui.button} disabled={busy || !email}>
            Email me a code
          </button>
        </form>
      ) : (
        <form className={styles.form} onSubmit={(e) => verify(code, e)}>
          <p className={styles.hint}>Enter the 6-digit code sent to {email}.</p>
          <label className={ui.field}>
            Code
            <input
              className={`${ui.input} ${styles.code}`}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "").slice(0, 6);
                setCode(v);
                if (v.length === 6) void verify(v);
              }}
              autoFocus
            />
          </label>
          <button className={ui.button} disabled={busy || code.length !== 6}>
            Sign in
          </button>
          <button type="button" className={ui.link} onClick={() => setStage("email")}>
            Use a different email or get a new code
          </button>
        </form>
      )}
      {message && (
        <p className={styles.message} role="status">
          {message}
        </p>
      )}
    </main>
  );
}
