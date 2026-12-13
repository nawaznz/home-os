"use client";

import { useState } from "react";
import { familyNamesOf, people } from "@/client/people";
import { useSync } from "@/client/sync/react";
import { useClock } from "@/client/use-clock";
import { useSettings } from "@/client/use-settings";
import {
  GUEST_BACKGROUND_LABEL,
  GUEST_BACKGROUNDS,
  guestActive,
  isGuestPin,
  isMonogram,
  isOneEmoji,
  type GuestMark,
  type GuestState,
} from "@/shared/guest";
import { clockText } from "@/shared/prayer";
import { GUEST_MESSAGE_MAX } from "@/shared/settings";
import { Icon } from "./Icon";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./GuestSettings.module.css";

/** "until 2:00 am Mon", or "until someone turns it off". */
export function guestUntilText(guest: GuestState): string {
  if (guest.until === null) return "until someone turns it off";
  const day = new Date(guest.until).toLocaleDateString("en-NZ", { timeZone: "Pacific/Auckland", weekday: "short" });
  return `until ${clockText(guest.until)} ${day}`;
}

/** Turns guest mode on or off from a phone (no PIN needed here). */
function useGuestToggle() {
  const { engine, guest } = useSync();
  const now = useClock(30_000);
  const on = now !== null && guestActive(guest, now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = async (next: boolean) => {
    if (!engine) return;
    setBusy(true);
    const res = await engine.guestRequest({ action: next ? "on" : "off" });
    setBusy(false);
    setError(res.ok ? null : "Couldn't change guest mode. Check your connection and try again.");
  };
  return { guest, on, busy, error, toggle };
}

/** Settings, then Guest mode: the switch, when it ends, how it looks, and the kitchen screen's PIN. */
export function GuestSettings() {
  const { viewer } = useSync();
  const { settings, update, canEdit } = useSettings();
  const { guest, on, busy, error, toggle } = useGuestToggle();
  const [message, setMessage] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [pinNote, setPinNote] = useState<{ error: boolean; text: string } | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const { engine } = useSync();
  const offAt = settings["guest.offAt"];
  const names = familyNamesOf(viewer);
  const shownMessage = message ?? settings["guest.message"];

  const commitMessage = () => {
    if (message === null) return;
    const text = message.trim().slice(0, GUEST_MESSAGE_MAX);
    if (text !== settings["guest.message"]) update({ "guest.message": text });
    setMessage(null);
  };

  const savePin = async () => {
    if (!engine || !isGuestPin(pin)) return setPinNote({ error: true, text: "The PIN is 4 digits." });
    setPinBusy(true);
    const res = await engine.guestRequest({ action: "pin", pin });
    setPinBusy(false);
    if (res.ok) {
      setPin("");
      setPinNote({ error: false, text: guest.pinSet ? "PIN changed." : "PIN set." });
    } else setPinNote({ error: true, text: "Couldn't save the PIN. Check your connection and try again." });
  };

  return (
    <section className={ui.group} aria-labelledby="settings-guest">
      <h2 id="settings-guest" className={ui.groupHead}>
        Guest mode
      </h2>
      <div className={ui.card}>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Guest mode</span>
            <span className={styles.hint}>
              {on ? `On ${guestUntilText(guest)}` : "The kitchen screen shows the clock and a welcome, and no lists"}
            </span>
          </span>
          <Switch label="Guest mode" on={on} disabled={!canEdit || busy} onChange={(v) => void toggle(v)} />
        </div>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}

        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Turns off by itself</span>
            <span className={styles.hint}>
              {offAt ? "At least 4 hours after it's turned on" : "Stays on until someone turns it off"}
            </span>
          </span>
          <Switch
            label="Turns off by itself"
            on={offAt !== null}
            disabled={!canEdit}
            onChange={(v) => update({ "guest.offAt": v ? "02:00" : null })}
          />
        </div>
        {offAt && (
          <label className={styles.subRow}>
            <span className={styles.label}>Turn off at</span>
            <input
              name="guest-off-at"
              className={styles.time}
              type="time"
              value={offAt}
              disabled={!canEdit}
              onChange={(e) => {
                if (/^([01]\d|2[0-3]):[0-5]\d$/.test(e.target.value)) update({ "guest.offAt": e.target.value });
              }}
            />
          </label>
        )}

        <label className={styles.stackRow}>
          <span className={styles.label}>Welcome message</span>
          <input
            name="guest-message"
            className={ui.input}
            value={shownMessage}
            maxLength={GUEST_MESSAGE_MAX}
            placeholder={names ? `Welcome to the home of ${names}` : "Welcome"}
            disabled={!canEdit}
            onChange={(e) => setMessage(e.target.value)}
            onBlur={commitMessage}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
          />
          <span className={styles.hint}>Shown under &ldquo;Assalamu Alaikum&rdquo;. Leave empty for the usual one.</span>
        </label>

        <div className={styles.row}>
          <span className={styles.label}>Show the weather</span>
          <Switch
            label="Show the weather"
            on={settings["guest.weather"]}
            disabled={!canEdit}
            onChange={(v) => update({ "guest.weather": v })}
          />
        </div>
        <div className={styles.row}>
          <span className={styles.label}>Show prayer times</span>
          <Switch
            label="Show prayer times"
            on={settings["guest.prayer"]}
            disabled={!canEdit}
            onChange={(v) => update({ "guest.prayer": v })}
          />
        </div>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Mute azan in guest mode</span>
            <span className={styles.hint}>&ldquo;Test azan now&rdquo; still plays</span>
          </span>
          <Switch
            label="Mute azan in guest mode"
            on={settings["guest.muteAzan"]}
            disabled={!canEdit}
            onChange={(v) => update({ "guest.muteAzan": v })}
          />
        </div>

        <div className={styles.stackRow}>
          <span className={styles.label}>Background</span>
          <div className={ui.chips} role="group" aria-label="Guest mode background">
            {GUEST_BACKGROUNDS.map((b) => {
              const chosen = settings["guest.background"] === b;
              return (
                <button
                  key={b}
                  type="button"
                  aria-pressed={chosen}
                  className={chosen ? ui.chipOn : ui.chip}
                  disabled={!canEdit}
                  onClick={() => update({ "guest.background": b })}
                >
                  <span className={styles.swatch} data-guest-bg={b} aria-hidden />
                  {GUEST_BACKGROUND_LABEL[b]}
                </button>
              );
            })}
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Pattern</span>
            <span className={styles.hint}>A subtle geometric pattern on the background (not at night)</span>
          </span>
          <Switch
            label="Pattern"
            on={settings["guest.pattern"]}
            disabled={!canEdit}
            onChange={(v) => update({ "guest.pattern": v })}
          />
        </div>

        <FamilyMark />

        <div className={styles.stackRow}>
          <span className={styles.body}>
            <span className={styles.label}>Kitchen screen PIN</span>
            <span className={styles.hint}>
              {guest.pinSet
                ? "Set. Turns guest mode off on the kitchen screen. Phones never need it."
                : "Not set. Without one, guest mode can only be turned off from a phone."}
            </span>
          </span>
          <div className={styles.pinRow}>
            <input
              name="guest-pin"
              className={ui.input}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]*"
              maxLength={4}
              placeholder="4 digits"
              value={pin}
              disabled={!canEdit}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            />
            <button
              type="button"
              className={ui.secondary}
              disabled={!canEdit || pinBusy || pin.length !== 4}
              onClick={() => void savePin()}
            >
              <Icon name="password" size={18} />
              {guest.pinSet ? "Change PIN" : "Set PIN"}
            </button>
          </div>
          {pinNote && (
            <span className={pinNote.error ? styles.error : styles.hint} role="status">
              {pinNote.text}
            </span>
          )}
        </div>
      </div>
      <p className={styles.note}>
        In guest mode the server sends the kitchen screen no groceries or tasks at all, and it clears what it had.
        Your phones keep everything.
      </p>
    </section>
  );
}

const EMOJI_IDEAS = ["🏡", "🌙", "🌿", "🌸", "☕", "🫖", "🌴", "⭐"];

/** An emoji or a monogram beside the guest greeting. */
function FamilyMark() {
  const { viewer } = useSync();
  const { settings, update, canEdit } = useSettings();
  const mark = settings["guest.mark"];
  const [kind, setKind] = useState<"none" | GuestMark["kind"]>(mark?.kind ?? "none");
  const initials = people(viewer)
    .map((p) => p.initial)
    .join("&")
    .slice(0, 4);
  const [text, setText] = useState(mark?.kind === "monogram" ? mark.text : initials || "");
  const [problem, setProblem] = useState<string | null>(null);

  const choose = (k: "none" | GuestMark["kind"]) => {
    setKind(k);
    setProblem(null);
    if (k === "none") update({ "guest.mark": null });
    if (k === "monogram" && isMonogram(text)) update({ "guest.mark": { kind: "monogram", text: text.trim() } });
  };
  const saveMonogram = () => {
    if (!isMonogram(text)) return setProblem("Up to 4 letters, such as N&N.");
    setProblem(null);
    update({ "guest.mark": { kind: "monogram", text: text.trim() } });
  };
  const saveEmoji = (e: string) => {
    if (!isOneEmoji(e)) return setProblem("Just one emoji.");
    setProblem(null);
    update({ "guest.mark": { kind: "emoji", text: e.trim() } });
  };

  return (
    <div className={styles.stackRow}>
      <span className={styles.body}>
        <span className={styles.label}>Family mark</span>
        <span className={styles.hint}>An emoji or a monogram beside the greeting</span>
      </span>
      <div className={ui.chips} role="group" aria-label="Family mark">
        {(["none", "emoji", "monogram"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            className={kind === k ? ui.chipOn : ui.chip}
            disabled={!canEdit}
            onClick={() => choose(k)}
          >
            {k === "none" ? "None" : k === "emoji" ? "Emoji" : "Monogram"}
          </button>
        ))}
      </div>
      {kind === "emoji" && (
        <>
          <div className={ui.chips} role="group" aria-label="Choose an emoji">
            {EMOJI_IDEAS.map((e) => (
              <button
                key={e}
                type="button"
                aria-pressed={mark?.kind === "emoji" && mark.text === e}
                className={mark?.kind === "emoji" && mark.text === e ? ui.chipOn : ui.chip}
                disabled={!canEdit}
                onClick={() => saveEmoji(e)}
              >
                <span className={styles.emojiChip}>{e}</span>
              </button>
            ))}
          </div>
          <input
            name="guest-emoji"
            className={ui.input}
            placeholder="Or type any emoji"
            defaultValue={mark?.kind === "emoji" && !EMOJI_IDEAS.includes(mark.text) ? mark.text : ""}
            disabled={!canEdit}
            onBlur={(e) => e.target.value.trim() && saveEmoji(e.target.value)}
          />
        </>
      )}
      {kind === "monogram" && (
        <div className={styles.pinRow}>
          <input
            name="guest-monogram"
            className={ui.input}
            value={text}
            maxLength={8}
            placeholder="N&N"
            disabled={!canEdit}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveMonogram();
            }}
          />
          <button type="button" className={ui.secondary} disabled={!canEdit} onClick={saveMonogram}>
            Save
          </button>
        </div>
      )}
      {problem && (
        <span className={styles.error} role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}

/** The quick toggle in the phone's header. */
export function GuestToggle() {
  const { on, busy, toggle } = useGuestToggle();
  return (
    <button
      type="button"
      className={on ? styles.toggleOn : styles.toggle}
      aria-pressed={on}
      aria-label={on ? "Turn guest mode off" : "Turn guest mode on"}
      title={on ? "Guest mode is on" : "Guest mode"}
      disabled={busy}
      onClick={() => void toggle(!on)}
    >
      <Icon name="waving_hand" size={20} />
    </button>
  );
}

/** On every phone tab while guest mode is on, so nobody forgets it. */
export function GuestBanner() {
  const { guest, on, busy, error, toggle } = useGuestToggle();
  if (!on) return null;
  return (
    <div className={ui.bannerInfo} role="status">
      <Icon name="waving_hand" className={ui.bannerIcon} />
      <div className={styles.bannerBody}>
        <p>
          <span className={ui.bannerTitle}>Guest mode is on {guestUntilText(guest)}.</span>
          The kitchen screen shows only the clock and a welcome.
          {error ? ` ${error}` : ""}
        </p>
        <button type="button" className={ui.secondary} disabled={busy} onClick={() => void toggle(false)}>
          Turn off
        </button>
      </div>
    </div>
  );
}

