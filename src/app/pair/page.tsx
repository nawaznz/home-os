"use client";

import { useState } from "react";
import ui from "@/components/ui.module.css";
import styles from "../auth.module.css";

/** Pairs the wall dashboard once. An adult gets the code from Settings on their phone. */
export default function PairPage() {
  const [code, setCode] = useState("");
  const [name, setName] = useState("Kitchen iPad");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function pair(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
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
      setMessage(res.status === 429 ? "Too many tries. Wait an hour." : "That code didn't work. Make a new one in Settings.");
    } catch {
      setMessage("No connection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Set up this screen</h1>
      <p className={styles.hint}>
        On your phone, open Home, tap Settings, then Pair a dashboard. Type the code here. This screen stays signed in
        after that.
      </p>
      <form className={styles.form} onSubmit={pair}>
        <label className={ui.field}>
          Pairing code
          <input
            className={`${ui.input} ${styles.code}`}
            inputMode="numeric"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            autoFocus
          />
        </label>
        <label className={ui.field}>
          Name for this screen
          <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </label>
        <button className={ui.button} disabled={busy || code.length !== 6}>
          Pair
        </button>
      </form>
      <p className={styles.hint}>
        Signing in as an adult instead? <a href="/login">Sign in</a>
      </p>
      {message && (
        <p className={styles.message} role="status">
          {message}
        </p>
      )}
    </main>
  );
}
