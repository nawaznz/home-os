"use client";

import { useCallback, useEffect, useState } from "react";
import { people } from "@/client/people";
import { useSync } from "@/client/sync/react";
import { CAL_COLOURS, calColourVar, OURS, type CalColour, type Privacy } from "@/shared/calendar";
import { Icon } from "../Icon";
import { Switch } from "../PrayerPanel";
import ui from "../ui.module.css";
import styles from "./calendar.module.css";

type Cal = {
  key: string;
  name: string;
  owner: string;
  colour: CalColour;
  family: boolean;
  shown: boolean;
  privacy: Privacy;
  kitchen: boolean;
  role: string;
  writable: boolean;
};
type Account = { id: string; kind: "google" | "ics"; label: string; status: "ok" | "reconnect" | "error"; lastSyncedAt: number | null; calendars: Cal[] };
type Data = { accounts: Account[]; defaultCalendar: string | null; googleReady: boolean; icsReady: boolean };

const RESULTS: Record<string, { tone: "info" | "warn" | "error"; text: string }> = {
  connected: { tone: "info", text: "Connected. Choose which calendars to show below; events appear within a minute." },
  cancelled: { tone: "warn", text: "Connecting was cancelled. Nothing was saved." },
  refused: { tone: "error", text: "Google refused. If this is a work account, its admin may need to allow Home OS (see the setup guide), or add it by its private link instead." },
  expired: { tone: "warn", text: "That took too long or came from another sign-in. Try connecting again." },
  missing_permission: { tone: "error", text: "Home OS needs both calendar permissions. Connect again and leave both ticked." },
  failed: { tone: "error", text: "Couldn't finish connecting. Try again in a moment." },
  not_set_up: { tone: "warn", text: "Google sign-in isn't set up on the server yet (docs/google-calendar-setup.md)." },
};

const COLOUR_NAMES: Record<CalColour, string> = {
  blue: "Blue",
  green: "Green",
  orange: "Orange",
  red: "Red",
  purple: "Purple",
  teal: "Teal",
  pink: "Pink",
  grey: "Grey",
};

/**
 * Settings, Calendars: this adult's own connections (Google accounts and
 * private ICS links) and, for each calendar they reach, whether it shows, whose
 * it is, its colour, full details or Busy, the kitchen screen switch and the
 * family mark. The other adult's connections never appear here; a calendar
 * both reach (the family calendar) shows for both, with the same settings.
 */
export function CalendarSettings() {
  const { viewer } = useSync();
  const [data, setData] = useState<Data | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/calendar/accounts", { cache: "no-store" });
      if (res.ok) setData((await res.json()) as Data);
    } catch {
      // Offline: keep what's shown.
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load once on open
    void load();
    const q = new URLSearchParams(window.location.search).get("calendar");
    if (q) {
      setResult(q);
      window.history.replaceState(null, "", window.location.pathname);
      setTimeout(() => document.getElementById("calendars")?.scrollIntoView({ block: "start" }), 300);
    }
  }, [load]);

  async function send(path: string, method: string, body: unknown): Promise<boolean> {
    setError(null);
    try {
      const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setError(
          json.error === "not_a_calendar"
            ? "That link didn't return a calendar. Copy the secret address in iCal format again."
            : json.error === "bad_link"
              ? "That isn't a calendar link. It should start with https:// (or webcal://)."
              : "Couldn't save that. Try again.",
        );
        return false;
      }
      await load();
      return true;
    } catch {
      setError("No connection. Try again when you're back online.");
      return false;
    }
  }

  const patch = (key: string, p: Partial<Pick<Cal, "shown" | "owner" | "colour" | "privacy" | "kitchen" | "family">>) =>
    void send("/api/calendar/calendars", "PATCH", { key, ...p });

  const members = people(viewer);
  const writable = (data?.accounts ?? []).flatMap((a) => a.calendars.filter((c) => c.writable && c.shown));
  const banner = result ? RESULTS[result] : null;

  return (
    <section className={ui.group} aria-labelledby="calendars-head" id="calendars">
      <h2 id="calendars-head" className={ui.groupHead}>
        Calendars
      </h2>
      {banner && (
        <div className={banner.tone === "error" ? ui.bannerError : banner.tone === "warn" ? ui.bannerWarn : ui.bannerInfo} role="status">
          <Icon name={banner.tone === "info" ? "check_circle" : "error"} className={ui.bannerIcon} />
          <p>{banner.text}</p>
        </div>
      )}
      {error && (
        <div className={ui.bannerError} role="alert">
          <Icon name="error" className={ui.bannerIcon} />
          <p>{error}</p>
        </div>
      )}

      {data?.accounts.map((a) => (
        <div key={a.id} className={ui.card} style={{ marginBottom: "var(--space-3)" }}>
          <div className={styles.account}>
            <Icon name={a.kind === "google" ? "calendar_month" : "link"} />
            <span className={styles.accountBody}>
              <span className={styles.accountLabel}>{a.label}</span>
              <span className={a.status === "ok" ? ui.rowMeta : ui.rowMetaError}>
                {a.status === "reconnect"
                  ? "Google stopped accepting this connection. Reconnect it."
                  : a.status === "error"
                    ? "This link isn't working. Check it's still the secret address."
                    : a.kind === "google"
                      ? "Google account"
                      : "Private link, read-only"}
              </span>
            </span>
            {a.status === "reconnect" && (
              <a className={ui.link} href="/api/calendar/connect">
                Reconnect
              </a>
            )}
          </div>
          {a.calendars.map((c) => (
            <div key={c.key} className={styles.calRow}>
              <div className={styles.calHead}>
                <span className={styles.dot} style={{ background: calColourVar(c.colour) }} aria-hidden />
                <span className={styles.calName}>
                  {c.name}
                  {c.family && " · Family calendar"}
                </span>
                <Switch label={`Show ${c.name}`} on={c.shown} onChange={(v) => patch(c.key, { shown: v })} />
              </div>
              {c.shown && (
                <>
                  <div className={styles.calOptions}>
                    <label>
                      Whose
                      <select className={styles.select} value={c.owner} disabled={c.family} onChange={(e) => patch(c.key, { owner: e.target.value })}>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                        <option value={OURS}>Ours</option>
                      </select>
                    </label>
                    <label>
                      Colour
                      <select className={styles.select} value={c.colour} onChange={(e) => patch(c.key, { colour: e.target.value as CalColour })}>
                        {CAL_COLOURS.map((k) => (
                          <option key={k} value={k}>
                            {COLOUR_NAMES[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ gridColumn: "1 / -1" }}>
                      Shows
                      <select className={styles.select} value={c.privacy} onChange={(e) => patch(c.key, { privacy: e.target.value as Privacy })}>
                        <option value="full">Full details</option>
                        <option value="busy">Busy, times only</option>
                      </select>
                    </label>
                  </div>
                  <div className={styles.switchLine}>
                    On the kitchen screen
                    <Switch label={`Show ${c.name} on the kitchen screen`} on={c.kitchen} onChange={(v) => patch(c.key, { kitchen: v })} />
                  </div>
                  {a.kind === "google" && (
                    <div className={styles.switchLine}>
                      Our family calendar
                      <Switch label={`${c.name} is our family calendar`} on={c.family} onChange={(v) => patch(c.key, { family: v })} />
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
          <div className={styles.actions}>
            {confirm === a.id ? (
              <>
                <span className={ui.hint}>Disconnect {a.label}? Its events leave Home OS.</span>
                <button type="button" className={ui.danger} onClick={() => void send("/api/calendar/accounts", "DELETE", { id: a.id }).then(() => setConfirm(null))}>
                  Disconnect
                </button>
                <button type="button" className={ui.linkMuted} onClick={() => setConfirm(null)}>
                  Keep
                </button>
              </>
            ) : (
              <button type="button" className={ui.linkMuted} onClick={() => setConfirm(a.id)}>
                Disconnect
              </button>
            )}
          </div>
        </div>
      ))}

      <div className={ui.card}>
        <div className={styles.actions}>
          {data?.googleReady === false ? (
            <span className={ui.hint}>Google sign-in isn&apos;t set up on the server yet (docs/google-calendar-setup.md).</span>
          ) : (
            <a className={ui.button} href="/api/calendar/connect">
              <Icon name="add" size={18} />
              Connect a Google account
            </a>
          )}
          {data?.icsReady !== false && (
            <button type="button" className={ui.secondary} onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
              <Icon name="link" size={18} />
              Add by link
            </button>
          )}
        </div>
        {adding && <IcsForm onAdd={async (url, name) => (await send("/api/calendar/accounts", "POST", { url, name })) && setAdding(false)} />}
        {writable.length > 0 && (
          <div className={styles.icsForm}>
            <label className={ui.field}>
              My calendar for new events
              <select
                className={styles.select}
                value={data?.defaultCalendar ?? ""}
                onChange={(e) => void send("/api/calendar/default", "PUT", { key: e.target.value || null })}
              >
                <option value="">Not chosen (the family calendar)</option>
                {writable.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <span className={ui.hint}>Events you add for yourself, and quick-add events you accept, go here. Events for &ldquo;Ours&rdquo; go in the family calendar.</span>
          </div>
        )}
      </div>
      <p className={ui.hint} style={{ padding: "0 var(--space-1)" }}>
        Every calendar shown here is shared with the household, on both phones and the kitchen screen. Choose &ldquo;Busy, times only&rdquo; to share just the times. Events marked private in Google always show as Busy.
      </p>
    </section>
  );
}

function IcsForm({ onAdd }: { onAdd: (url: string, name: string) => Promise<unknown> }) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className={styles.icsForm}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!url.trim() || !name.trim()) return;
        setBusy(true);
        await onAdd(url.trim(), name.trim());
        setBusy(false);
      }}
    >
      <label className={ui.field}>
        Secret address in iCal format
        <input name="ics-url" className={ui.input} value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder="https://…/basic.ics" />
      </label>
      <label className={ui.field}>
        Name
        <input name="ics-name" className={ui.input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Work" />
      </label>
      <span className={ui.hint}>Read-only: its events show, but new events can&apos;t be added to it. Treat the link like a password.</span>
      <button type="submit" className={ui.button} disabled={busy || !url.trim() || !name.trim()}>
        {busy ? "Checking…" : "Add calendar"}
      </button>
    </form>
  );
}
