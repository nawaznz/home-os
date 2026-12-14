"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WidgetKeyStatus } from "@/server/widget/keys";
import { Icon } from "./Icon";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./WidgetSettings.module.css";

const SCRIPTABLE_APP_STORE = "https://apps.apple.com/app/scriptable/id1405459188";
const SCRIPT_TEMPLATE = "/widget/home-os-widget.js";

type Copy = { state: "copied" } | { state: "manual"; script: string } | null;

/**
 * Settings card for the iPhone home screen widget (Scriptable). Written to be
 * followed on the phone itself: each step that needs a tap has its button, and
 * making the key copies the whole script in the same tap. The key is shown
 * only if copying fails, and only until the page is left.
 */
export function WidgetSettings() {
  const [status, setStatus] = useState<WidgetKeyStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copy, setCopy] = useState<Copy>(null);
  // The filled-in script, kept only while this page is open, for "Copy it again".
  const [script, setScript] = useState<string | null>(null);
  const template = useRef<Promise<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/widget/key", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setStatus(await res.json());
    } catch {
      setError("The widget settings need a connection.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once from the server
    void load();
    // Fetched ahead, so the copy can happen inside the tap (Safari allows clipboard writes only there).
    template.current = fetch(SCRIPT_TEMPLATE, { cache: "no-store" }).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.text();
    });
    template.current.catch(() => {});
  }, [load]);

  async function makeKeyAndCopy() {
    setBusy(true);
    setError(null);
    setCopy(null);
    const made = (async () => {
      const res = await fetch("/api/widget/key", { method: "POST" });
      if (!res.ok) throw new Error(res.status === 429 ? "rate" : String(res.status));
      const body = (await res.json()) as WidgetKeyStatus & { secret: string };
      setStatus({ key: body.key });
      const text = (await (template.current ?? Promise.reject(new Error("template"))))
        .replace("__HOME_OS_ADDRESS__", window.location.origin)
        .replace("__HOME_OS_KEY__", body.secret);
      setScript(text);
      return text;
    })();
    try {
      await copyText(made);
      setCopy({ state: "copied" });
    } catch {
      try {
        setCopy({ state: "manual", script: await made });
      } catch (err) {
        setError(
          (err as Error).message === "rate"
            ? "Too many new keys this hour. Try again later."
            : "Couldn't make a key. Check your connection and try again.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function copyAgain() {
    if (!script) return;
    try {
      await copyText(Promise.resolve(script));
      setCopy({ state: "copied" });
    } catch {
      setCopy({ state: "manual", script });
    }
  }

  async function setPrivate(includePrivate: boolean) {
    try {
      const res = await fetch("/api/widget/key", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ includePrivate }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setStatus(await res.json());
    } catch {
      setError("Couldn't change that. Try again when you're online.");
    }
  }

  async function turnOff() {
    try {
      const res = await fetch("/api/widget/key", { method: "DELETE" });
      if (!res.ok) throw new Error(String(res.status));
      setScript(null);
      setCopy(null);
      setStatus({ key: null });
    } catch {
      setError("Couldn't turn the key off. Try again when you're online.");
    }
  }

  const key = status?.key ?? null;
  const hasScript = script !== null;
  // A key made before this visit: making another turns it off. One made just now isn't "old".
  const oldKey = key !== null && !hasScript;

  return (
    <section className={ui.group} aria-labelledby="settings-widget">
      <h2 id="settings-widget" className={ui.groupHead}>
        Home screen widget
      </h2>
      <div className={ui.card}>
        <p className={styles.intro}>
          On an iPhone: the next prayer, what&apos;s on today and tomorrow, your tasks and the grocery count, on your home
          screen or lock screen. It only shows things; it can&apos;t change anything.
        </p>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}

        <ol className={styles.steps}>
          <li>
            <span className={styles.stepTitle}>Get Scriptable</span>
            <span className={styles.stepText}>A free app that runs small scripts like this one.</span>
            <a className={`${ui.secondary} ${styles.action}`} href={SCRIPTABLE_APP_STORE} target="_blank" rel="noreferrer">
              <Icon name="open_in_new" size={18} />
              Open the App Store
            </a>
          </li>

          <li>
            <span className={styles.stepTitle}>{oldKey ? "Make a new key and copy the script" : "Make a key and copy the script"}</span>
            <span className={styles.stepText}>
              {oldKey
                ? "Your widget already has a key. A new one turns the old one off, so the widget stops until you paste the new script."
                : "One tap makes your personal widget key and copies the script with it."}
            </span>
            <button type="button" className={`${ui.button} ${styles.action}`} disabled={busy || status === null} onClick={() => void makeKeyAndCopy()}>
              <Icon name="content_copy" size={18} />
              {busy ? "Making the key…" : oldKey ? "Make a new key and copy" : "Make key and copy script"}
            </button>
            {copy?.state === "copied" && (
              <span className={styles.done} role="status">
                <Icon name="check" size={18} />
                Copied. Now go to Scriptable.
              </span>
            )}
            {copy?.state === "copied" && hasScript && (
              <button type="button" className={`${ui.linkMuted} ${styles.again}`} onClick={() => void copyAgain()}>
                Copy it again
              </button>
            )}
            {copy?.state === "manual" && (
              <span className={styles.manual}>
                <span className={styles.stepText}>Copying didn&apos;t work here. Touch and hold the text, Select All, then Copy.</span>
                <textarea className={styles.script} readOnly value={copy.script} rows={4} onFocus={(e) => e.currentTarget.select()} />
              </span>
            )}
          </li>

          <li>
            <span className={styles.stepTitle}>Paste it into Scriptable</span>
            <span className={styles.stepText}>
              In Scriptable, tap <b>+</b> at the top right, touch and hold the empty page and tap <b>Paste</b>. Tap the title
              at the top and name it <b>Home OS</b>. Then tap <b>▶</b> at the bottom right once: it moves the key somewhere
              safe and shows a preview.
            </span>
            <a className={`${ui.secondary} ${styles.action}`} href="scriptable:///add">
              <Icon name="open_in_new" size={18} />
              Open Scriptable
            </a>
          </li>

          <li>
            <span className={styles.stepTitle}>Put it on your home screen</span>
            <span className={styles.stepText}>
              Touch and hold an empty part of the home screen, tap <b>Edit</b> at the top left, then <b>Add Widget</b>.
              Search for Scriptable, swipe to choose small, medium or large, and tap <b>Add Widget</b>. Then touch and hold
              the new widget, tap <b>Edit Widget</b>, and choose <b>Home OS</b> as the script.
            </span>
          </li>

          <li>
            <span className={styles.stepTitle}>On the lock screen too (if you like)</span>
            <span className={styles.stepText}>
              Touch and hold the lock screen, tap <b>Customise</b>, then <b>Lock Screen</b>. Tap the row of widgets, choose
              Scriptable and a shape, then tap the new widget and choose <b>Home OS</b>.
            </span>
          </li>

          <li>
            <span className={styles.stepTitle}>Sign in to Safari once</span>
            <span className={styles.stepText}>
              Tapping the widget opens Home OS in Safari at the right tab. Safari keeps its own sign-in, separate from this
              app, so sign in there the first time.
            </span>
          </li>
        </ol>

        {key && (
          <>
            <div className={styles.row}>
              <span className={styles.body}>
                <span className={styles.label}>Show my private tasks</span>
                <span className={styles.hint}>Off is safer: anyone who glances at your phone can see the widget.</span>
              </span>
              <Switch label="Show my private tasks on the widget" on={key.includePrivate} onChange={(v) => void setPrivate(v)} />
            </div>
            <div className={styles.row}>
              <span className={styles.body}>
                <span className={styles.label}>Widget key</span>
                <span className={styles.hint}>
                  Made {when(key.createdAt)}
                  {key.lastUsedAt ? ` · last used ${when(key.lastUsedAt)}` : " · not used yet"}
                </span>
              </span>
              <button type="button" className={ui.linkMuted} onClick={() => void turnOff()}>
                Turn off
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** Copies text that may still be on its way. ClipboardItem takes a promise, which keeps Safari's tap permission. */
async function copyText(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
    return;
  }
  if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
  await navigator.clipboard.writeText(await text);
}

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-NZ", {
    timeZone: "Pacific/Auckland",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}
