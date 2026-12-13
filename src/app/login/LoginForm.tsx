"use client";

import { useState } from "react";
import ui from "@/components/ui.module.css";
import styles from "../auth.module.css";

/**
 * Sign in with username and password, inside the installed app (its cookies
 * are separate from Safari's). The session lasts a year on this device.
 */
export function LoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (res.ok) {
        window.location.replace("/");
        return;
      }
      setPassword("");
      setMessage(
        res.status === 429
          ? "Too many tries. Wait an hour, or ask the other adult to reset your password."
          : res.status === 401
            ? "That username and password don't match."
            : `Sign-in didn't work (error ${res.status}). Your password wasn't checked. Try again in a moment.`,
      );
    } catch {
      setMessage("No connection. Try again when you have a signal.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Home</h1>
      <form className={styles.form} onSubmit={signIn}>
        <label className={ui.field}>
          Username
          <input
            className={ui.input}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
        <label className={ui.field}>
          Password
          <input
            className={ui.input}
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button className={ui.button} disabled={busy || !username || !password}>
          Sign in
        </button>
      </form>
      {message && (
        <p className={styles.message} role="status">
          {message}
        </p>
      )}
    </main>
  );
}
