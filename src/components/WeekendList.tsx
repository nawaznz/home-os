"use client";

import { useState } from "react";
import { useSettings } from "@/client/use-settings";
import { ADD_TEXT, useWeekend } from "@/client/use-weekend";
import { eventWhen, plain, speakerIn, type Vote, type WeekendEvent } from "@/shared/weekend";
import { Icon } from "./Icon";
import ui from "./ui.module.css";
import styles from "./WeekendList.module.css";

/** What's on, on a phone: every event in the next 14 days that passes the rules, then the ones nobody was sure about. */
export function WeekendList() {
  const { data, failed, add, vote } = useWeekend(true);
  const { settings, update } = useSettings();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: string; error: boolean; text: string } | null>(null);

  if (!data) return failed ? <p className={ui.hint}>Couldn&apos;t load what&apos;s on. It will try again shortly.</p> : null;

  const onAdd = async (e: WeekendEvent) => {
    setBusy(e.id);
    setNote(null);
    const r = await add(e.id);
    setNote(r === "added" ? { id: e.id, error: false, text: "Added to the family calendar." } : { id: e.id, error: true, text: ADD_TEXT[r] });
    setBusy(null);
  };
  const onVote = async (e: WeekendEvent, pressed: 1 | -1) => {
    const value: Vote = e.vote === pressed ? 0 : pressed;
    setNote(null);
    if (!(await vote(e.id, value))) return setNote({ id: e.id, error: true, text: "Couldn't save that. Try again when you're online." });
    // A thumbs up on a talk adds its speaker to the always-include list.
    const speaker = value === 1 && (e.kind === "talk" || e.kind === "class") ? speakerIn(e.title) : null;
    const always = settings["weekend.always"];
    if (!speaker || always.length >= 40 || always.some((n) => plain(n) === plain(speaker))) return;
    update({ "weekend.always": [...always, speaker] });
    setNote({ id: e.id, error: false, text: `${speaker} is now always included. Change this in Settings.` });
  };

  const row = (e: WeekendEvent) => (
    <li key={e.id} className={styles.row}>
      <div className={styles.titleRow}>
        <h3 className={styles.title}>{e.title}</h3>
        <button type="button" className={ui.iconButton} aria-pressed={e.vote === 1} aria-label={`More like ${e.title}`} onClick={() => void onVote(e, 1)}>
          <Icon name={e.vote === 1 ? "thumb_up-fill" : "thumb_up"} size={22} />
        </button>
        <button type="button" className={ui.iconButton} aria-pressed={e.vote === -1} aria-label={`Less like ${e.title}`} onClick={() => void onVote(e, -1)}>
          <Icon name={e.vote === -1 ? "thumb_down-fill" : "thumb_down"} size={22} />
        </button>
      </div>
      <p className={styles.when}>{eventWhen(e)}</p>
      {e.venue && <p className={styles.line}>{e.venue}</p>}
      {e.cost && <p className={styles.line}>{e.cost}</p>}
      {e.about && <p className={styles.line}>{e.about}</p>}
      <p className={styles.reason}>{e.reason}</p>
      <div className={styles.actions}>
        {e.added ? (
          <span className={styles.added}>
            <Icon name="check" size={18} />
            On the calendar
          </span>
        ) : (
          <button type="button" className={ui.secondary} disabled={busy !== null} onClick={() => void onAdd(e)} aria-label={`Add ${e.title} to the family calendar`}>
            <Icon name="add" size={18} />
            {busy === e.id ? "Adding…" : "Add to calendar"}
          </button>
        )}
        {e.link && (
          <a className={styles.link} href={e.link} target="_blank" rel="noopener noreferrer">
            Details
          </a>
        )}
        <a className={styles.link} href={e.issueUrl} target="_blank" rel="noopener noreferrer">
          {e.source}
        </a>
      </div>
      {note?.id === e.id && (
        <p className={note.error ? styles.error : styles.note} role={note.error ? "alert" : "status"}>
          {note.text}
        </p>
      )}
    </li>
  );

  const picks = data.events.filter((e) => e.place === "card");
  const others = data.events.filter((e) => e.place === "other");
  return (
    <>
      {picks.length === 0 && (
        <div className={ui.empty}>
          <Icon name="celebration" className={ui.emptyIcon} />
          <p className={ui.emptyTitle}>Nothing in the next 14 days</p>
          <p className={ui.emptyText}>
            {data.ready ? "New events appear here when the next newsletter comes out." : "No newsletter is connected yet."}
          </p>
        </div>
      )}
      {picks.length > 0 && (
        <section className={ui.group} aria-labelledby="weekend-picks">
          <h2 id="weekend-picks" className={ui.groupHead}>
            Next 14 days
          </h2>
          <ul className={`${ui.card} ${styles.list}`}>{picks.map(row)}</ul>
        </section>
      )}
      {others.length > 0 && (
        <section className={ui.group} aria-labelledby="weekend-other">
          <h2 id="weekend-other" className={ui.groupHead}>
            Other
          </h2>
          <p className={styles.otherHint}>Not sure these fit, so they never show on the kitchen screen.</p>
          <ul className={`${ui.card} ${styles.list}`}>{others.map(row)}</ul>
        </section>
      )}
    </>
  );
}
