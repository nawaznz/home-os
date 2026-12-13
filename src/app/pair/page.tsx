"use client";

import { useState } from "react";
import { HomeMark } from "@/components/HomeMark";
import { Icon } from "@/components/Icon";
import ui from "@/components/ui.module.css";
import styles from "../auth.module.css";

type Problem = { tone: "error" | "warn"; title: string; text: string };

/** Pairs the kitchen screen once. An adult gets the code from Settings on their phone. */
export default function PairPage() {
  const [code, setCode] = useState("");
  const [name, setName] = useState("Kitchen iPad");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function pair(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/pair/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, name }),
      });
      if (res.ok) {
        window.location.replace("/dashboard");
        return;
      }
      setProblem(
        res.status === 429
          ? { tone: "warn", title: "Too many tries.", text: "Wait an hour, then make a new code on your phone." }
          : res.status === 400 || res.status === 401 || res.status === 404
            ? {
                tone: "error",
                title: "That code didn't work.",
                text: "A code works once, for 10 minutes. Make a new one on your phone and type it here.",
              }
            : { tone: "error", title: "Couldn't pair just now.", text: `Try again in a moment (error ${res.status}).` },
      );
      setCode("");
    } catch {
      setProblem({ tone: "warn", title: "No connection.", text: "Check the iPad's Wi-Fi and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.columnWide}>
        <div className={styles.brand}>
          <span className={styles.mark}>
            <HomeMark size={28} />
          </span>
          <h1 className={styles.title}>Set up the kitchen screen</h1>
          <p className={styles.subtitle}>Pair this iPad once. It stays signed in after that, with no password.</p>
        </div>

        <ol className={styles.steps}>
          <li>On your phone, open Home and go to Settings.</li>
          <li>Tap Pair a screen.</li>
          <li>Type the six-digit code below.</li>
        </ol>

        {problem && (
          <div className={problem.tone === "error" ? ui.bannerError : ui.bannerWarn} role="alert">
            <Icon name={problem.tone === "error" ? "error" : "wifi_off"} className={ui.bannerIcon} />
            <p>
              <span className={ui.bannerTitle}>{problem.title}</span>
              {problem.text}
            </p>
          </div>
        )}

        <form className={styles.card} onSubmit={pair}>
          <label className={ui.field}>
            Pairing code
            <input name="code"
              className={problem?.tone === "error" ? styles.codeInvalid : styles.code}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="······"
              autoFocus
            />
          </label>
          <label className={ui.field}>
            Name for this screen
            <input name="screen-name" className={ui.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
          </label>
          <button className={`${ui.button} ${ui.wide}`} disabled={busy || code.length !== 6}>
            {busy ? "Pairing…" : "Pair this screen"}
          </button>
        </form>

        <p className={styles.footnote}>
          Signing in as one of the adults? <a href="/login">Sign in</a>
        </p>
      </div>
    </main>
  );
}
