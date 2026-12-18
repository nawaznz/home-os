"use client";

import { useCallback, useEffect, useState } from "react";
import { useSettings } from "@/client/use-settings";
import type { ArrivalKeyStatus } from "@/server/trips/arrive";
import { ARRIVE_PATH } from "@/shared/arrive";
import { Icon } from "./Icon";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./WidgetSettings.module.css";

/**
 * Settings card for arriving by home Wi-Fi: make your arrival key (shown once,
 * only until the page is left), the address and header to put in a phone
 * automation, short setup steps for iPhone and Android, and the household's
 * "only from home" check.
 */
export function ArriveSettings() {
  const { settings, update, canEdit } = useSettings();
  const [status, setStatus] = useState<ArrivalKeyStatus | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState<"address" | "header" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/arrive/key", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setStatus(await res.json());
    } catch {
      setError("These settings need a connection.");
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once from the server
    void load();
  }, [load]);

  async function makeKey() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/arrive/key", { method: "POST" });
      if (!res.ok) throw new Error(res.status === 429 ? "rate" : String(res.status));
      const body = (await res.json()) as ArrivalKeyStatus & { secret: string };
      setStatus({ key: body.key });
      setSecret(body.secret);
    } catch (err) {
      setError((err as Error).message === "rate" ? "Too many new keys this hour. Try again later." : "Couldn't make a key. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    try {
      const res = await fetch("/api/arrive/key", { method: "DELETE" });
      if (!res.ok) throw new Error(String(res.status));
      setSecret(null);
      setStatus({ key: null });
    } catch {
      setError("Couldn't turn the key off. Try again when you're online.");
    }
  }

  async function copy(what: "address" | "header", text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied(null);
    }
  }

  const key = status?.key ?? null;
  const address = typeof window === "undefined" ? ARRIVE_PATH : `${window.location.origin}${ARRIVE_PATH}`;

  return (
    <section className={ui.group} aria-labelledby="settings-arrive">
      <h2 id="settings-arrive" className={ui.groupHead}>
        Arrive by home Wi-Fi
      </h2>
      <div className={ui.card}>
        <p className={styles.intro}>
          When your phone joins the home Wi-Fi during a trip, it tells Home OS you&apos;re home and the kitchen screen
          welcomes you. With no trip on, it does nothing. Set it up once with an automation on your phone.
        </p>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <ol className={styles.steps}>
          <li>
            <span className={styles.stepTitle}>{key && !secret ? "Make a new arrival key" : "Make your arrival key"}</span>
            <span className={styles.stepText}>
              {key && !secret
                ? "You already have one. A new key turns the old one off, so update your automation with it."
                : "It's shown only now. Copy it straight into your automation."}
            </span>
            <button type="button" className={`${ui.button} ${styles.action}`} disabled={busy || status === null} onClick={() => void makeKey()}>
              <Icon name="key" size={18} />
              {busy ? "Making the key…" : key && !secret ? "Make a new key" : "Make arrival key"}
            </button>
            {secret && (
              <span className={styles.manual}>
                <span className={styles.stepText}>
                  Address (method <b>POST</b>)
                </span>
                <textarea className={styles.script} readOnly value={address} rows={1} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className={ui.secondary} onClick={() => void copy("address", address)}>
                  <Icon name={copied === "address" ? "check" : "content_copy"} size={18} />
                  {copied === "address" ? "Address copied" : "Copy address"}
                </button>
                <span className={styles.stepText}>
                  Header <b>Authorization</b>, value:
                </span>
                <textarea className={styles.script} readOnly value={`Bearer ${secret}`} rows={2} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className={ui.secondary} onClick={() => void copy("header", `Bearer ${secret}`)}>
                  <Icon name={copied === "header" ? "check" : "content_copy"} size={18} />
                  {copied === "header" ? "Value copied" : "Copy value"}
                </button>
              </span>
            )}
          </li>
          <li>
            <span className={styles.stepTitle}>iPhone: a Shortcuts automation</span>
            <span className={styles.stepText}>
              Shortcuts, <b>Automation</b>, <b>+</b>, <b>Wi-Fi</b>. Choose your home network, tick <b>Run Immediately</b>, then{" "}
              <b>Next</b> and <b>New Blank Automation</b>. Add <b>Get Contents of URL</b>, paste the address, tap the arrow
              to show more, set Method to <b>POST</b>, add a header named <b>Authorization</b> and paste the value.
            </span>
          </li>
          <li>
            <span className={styles.stepTitle}>Android: MacroDroid</span>
            <span className={styles.stepText}>
              Trigger <b>Wi-Fi State Change</b>, <b>Connected to network</b>, your home network. Action{" "}
              <b>HTTP Request</b>: method <b>POST</b>, the address, and a header named <b>Authorization</b> with the value.
            </span>
          </li>
        </ol>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Only from home</span>
            <span className={styles.hint}>Accept it only from the network the kitchen screen is on. Turn off if your phone and the screen use different internet connections.</span>
          </span>
          <Switch label="Only from home" on={settings["arrive.sameNetwork"]} disabled={!canEdit} onChange={(v) => update({ "arrive.sameNetwork": v })} />
        </div>
        {key && (
          <div className={styles.row}>
            <span className={styles.body}>
              <span className={styles.label}>Arrival key</span>
              <span className={styles.hint}>
                Made {when(key.createdAt)}
                {key.lastUsedAt ? ` · last used ${when(key.lastUsedAt)}` : " · not used yet"}
              </span>
            </span>
            <button type="button" className={ui.linkMuted} onClick={() => void turnOff()}>
              Turn off
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
