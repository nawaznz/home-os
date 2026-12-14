"use client";

import { useState } from "react";
import { HomeMark } from "@/components/HomeMark";
import { Icon } from "@/components/Icon";
import ui from "@/components/ui.module.css";
import styles from "../auth.module.css";
import { isDeepLinkTab } from "@/shared/widget";

type Problem = { tone: "error" | "warn"; title: string; text?: string };

/**
 * Sign in with username and password, inside the installed app (its cookies
 * are separate from Safari's). The session lasts a year on this device.
 */
export function LoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (res.ok) {
        // A widget's deep link (/?tab=calendar) survives signing in.
        const tab = new URLSearchParams(window.location.search).get("tab");
        window.location.replace(isDeepLinkTab(tab) ? `/?tab=${tab}` : "/");
        return;
      }
      setPassword("");
      setProblem(
        res.status === 429
          ? { tone: "warn", title: "Too many tries.", text: "Wait an hour and try again, or ask the other adult to reset your password." }
          : res.status === 401
            ? { tone: "error", title: "That username and password don't match.", text: "Passwords care about capital letters." }
            : {
                tone: "error",
                title: "Couldn't sign in just now.",
                text: `Your password wasn't checked (error ${res.status}). Try again in a moment.`,
              },
      );
    } catch {
      setProblem({ tone: "warn", title: "No connection.", text: "Try again when you have a signal." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.column}>
        <div className={styles.brand}>
          <span className={styles.mark}>
            <HomeMark size={28} />
          </span>
          <h1 className={styles.title}>Home</h1>
          <p className={styles.subtitle}>Sign in to your household.</p>
        </div>

        {problem && (
          <div className={problem.tone === "error" ? ui.bannerError : ui.bannerWarn} role="alert">
            <Icon name={problem.tone === "error" ? "error" : "lock"} className={ui.bannerIcon} />
            <p>
              <span className={ui.bannerTitle}>{problem.title}</span>
              {problem.text}
            </p>
          </div>
        )}

        <form className={styles.card} onSubmit={signIn}>
          <label className={ui.field}>
            Username
            <input
              className={problem?.tone === "error" ? ui.inputInvalid : ui.input}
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
            <span className={styles.passwordRow}>
              <input
                className={problem?.tone === "error" ? ui.inputInvalid : ui.input}
                name="password"
                type={reveal ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className={styles.reveal}
                onClick={() => setReveal((r) => !r)}
                aria-label={reveal ? "Hide password" : "Show password"}
              >
                {reveal ? "Hide" : "Show"}
              </button>
            </span>
          </label>
          <button className={`${ui.button} ${ui.wide}`} disabled={busy || !username || !password}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <p className={styles.footnote}>
          Setting up the kitchen iPad? <a href="/pair">Pair it instead</a> · <a href="/privacy">Privacy</a>
        </p>
      </div>
    </main>
  );
}
