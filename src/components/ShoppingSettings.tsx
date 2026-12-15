"use client";

import { useEffect, useState } from "react";
import { useSettings } from "@/client/use-settings";
import { useUsual } from "@/client/use-usual";
import { inQuiet, whenText, type ReminderKind, type ShopDay } from "@/shared/shopping";
import { Icon } from "./Icon";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./GuestSettings.module.css";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** The timer looks every minute; longer than this without looking means it has stopped. */
const TIMER_LATE_MS = 5 * 60_000;

const TIMES: { kind: ReminderKind; key: "shop.thursdayAt" | "shop.fridayAt"; label: string; hint: string }[] = [
  { kind: "thursday", key: "shop.thursdayAt", label: "Thursday reminder", hint: "How many items are on the list, and usual ones missing" },
  { kind: "friday", key: "shop.fridayAt", label: "Friday reminder", hint: "Only if you haven't shopped and something is still to buy" },
];

/** The usual shop, the two reminders before it, proof that the next one is set, and items no longer suggested. */
export function ShoppingSettings() {
  const { settings, update, canEdit } = useSettings();
  const { data, choose, reload } = useUsual();
  const [mine, setMine] = useState<boolean | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const [readAt, setReadAt] = useState(0);
  const r = data?.reminders;
  // The next reminder depends on these, so ask again once a change has been saved.
  const signature = `${settings["shop.thursdayAt"]}|${settings["shop.fridayAt"]}|${settings["shop.day"]}`;
  useEffect(() => {
    const t = setTimeout(() => void reload(), 2_000);
    return () => clearTimeout(t);
  }, [signature, reload]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the moment this answer arrived, to judge the timer by
    if (data) setReadAt(Date.now());
  }, [data]);

  async function setReminders(on: boolean) {
    setMine(on);
    await fetch("/api/push", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ shopping: on }) }).catch(() => {});
    await reload();
    setMine(null);
  }
  async function sendTest() {
    setTest("Sending…");
    try {
      const res = await fetch("/api/groceries/usual", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "test" }) });
      if (!res.ok) throw new Error(String(res.status));
      const { sent } = (await res.json()) as { sent: number };
      setTest(sent > 0 ? "Sent. It should arrive in a few seconds." : "No phone of yours has notifications on. Turn them on under Notifications.");
    } catch {
      setTest("Couldn't send it. Check your connection and try again.");
    }
  }

  const running = !!r?.checkedAt && readAt - r.checkedAt < TIMER_LATE_MS;
  return (
    <section className={ui.group} aria-labelledby="settings-shopping">
      <h2 id="settings-shopping" className={ui.groupHead}>
        Shopping
      </h2>
      <div className={ui.card}>
        <label className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Usual shop</span>
            <span className={styles.hint}>Items you usually buy are suggested in time for it</span>
          </span>
          <select name="shop-day" className={styles.time} value={settings["shop.day"]} disabled={!canEdit} onChange={(e) => update({ "shop.day": e.target.value as ShopDay })}>
            <option value="friday">Friday evening</option>
            <option value="saturday">Saturday morning</option>
          </select>
        </label>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Remind me</span>
            <span className={styles.hint}>Only for you. Quiet hours are the ones under Announcements</span>
          </span>
          <Switch label="Shopping reminders" on={mine ?? r?.mine ?? true} disabled={!r} onChange={(v) => void setReminders(v)} />
        </div>
        {TIMES.map((t) => (
          <label key={t.kind} className={styles.row}>
            <span className={styles.body}>
              <span className={styles.label}>{t.label}</span>
              <span className={styles.hint}>{inQuiet(settings, t.kind) ? "This is in quiet hours, so it won't be sent" : t.hint}</span>
            </span>
            <input
              name={`shop-${t.kind}`}
              className={styles.time}
              type="time"
              value={settings[t.key]}
              disabled={!canEdit}
              onChange={(e) => HHMM.test(e.target.value) && update({ [t.key]: e.target.value })}
            />
          </label>
        ))}
        {r && (
          <div className={styles.stackRow}>
            <span className={styles.label}>{r.next ? `Next: ${whenText(r.next.at)}` : "No reminder is set"}</span>
            <span className={styles.hint}>
              {r.to.length > 0 ? `Goes to ${r.to.join(" and ")}. ` : "Nobody has both reminders and phone notifications on. "}
              {running ? "The server's timer is running." : "The server's timer isn't running, so nothing will be sent."}
              {r.last && ` Last sent ${whenText(r.last.at)}.`}
            </span>
          </div>
        )}
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.hint}>{test ?? "Sends Thursday's message to your phone now"}</span>
          </span>
          <button type="button" className={ui.secondary} disabled={!r} onClick={() => void sendTest()}>
            <Icon name="notifications" size={18} />
            Send me a test
          </button>
        </div>
        {(data?.stopped ?? []).map((s) => (
          <div key={s.key} className={styles.row}>
            <span className={styles.body}>
              <span className={styles.label}>{s.name}</span>
              <span className={styles.hint}>No longer suggested</span>
            </span>
            <button type="button" className={ui.linkMuted} onClick={() => void choose("resume", s)}>
              Suggest again
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
