"use client";

import { useState } from "react";
import { ADD_TEXT, type AddResult } from "@/client/use-weekend";
import { Icon } from "@/components/Icon";
import { WordClamp } from "@/components/WordClamp";
import { eventWhen, eventWhenShort, type WeekendEvent } from "@/shared/weekend";
import styles from "./weekend.module.css";

/** For the column the card sits in beside Coming up: the card goes to one line when that column is short. */
export const WEEKEND_COLUMN = styles.column;

/** How long each pick stays on the card. */
const TURN_MS = 12_000;

/**
 * Thursday to Sunday: the weekend's picks, one at a time, to read from across
 * the room. A fixed height, so nothing around it moves as they turn. With no
 * onOpen (guest mode) it only shows.
 */
export function WeekendCard({ picks, now, onOpen }: { picks: WeekendEvent[]; now: number; onOpen?: () => void }) {
  if (picks.length === 0) return null;
  const i = Math.floor(now / TURN_MS) % picks.length;
  const e = picks[i];
  const body = (
    <>
      <span className={styles.head}>
        <Icon name="celebration" size={24} className={styles.icon} />
        This weekend
        {picks.length > 1 && (
          <span className={styles.dots} aria-label={`${i + 1} of ${picks.length}`} role="img">
            {picks.map((p, n) => (
              <span key={p.id} className={n === i ? styles.dotOn : styles.dot} />
            ))}
          </span>
        )}
      </span>
      <span key={e.id} className={styles.pick}>
        <WordClamp className={styles.title} text={e.title} />
        <WordClamp className={styles.meta} text={eventWhen(e)} />
        {/* Shown instead when the card is one line (weekend.module.css). */}
        <span className={styles.metaShort}>{eventWhenShort(e)}</span>
        {e.venue && <WordClamp className={styles.meta} text={e.venue} />}
      </span>
    </>
  );
  return onOpen ? (
    <button type="button" className={styles.card} onClick={onOpen} data-weekend>
      {body}
    </button>
  ) : (
    <section className={styles.card} aria-label="This weekend" data-weekend>
      {body}
    </section>
  );
}

/** The overlay's contents: each pick in full, with adding it to the family calendar after a second tap. */
export function WeekendPicks({ picks, onAdd }: { picks: WeekendEvent[]; onAdd: (id: string) => Promise<AddResult> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const add = async (id: string) => {
    setBusy(id);
    setProblem(null);
    const r = await onAdd(id);
    if (r !== "added") setProblem({ id, text: ADD_TEXT[r] });
    setBusy(null);
    setAsking(null);
  };
  if (picks.length === 0) return <p className={styles.none}>Nothing more this weekend</p>;
  return (
    <ul className={styles.list}>
      {picks.map((e) => (
        <li key={e.id} className={styles.row}>
          <div className={styles.body}>
            <h3 className={styles.rowTitle}>{e.title}</h3>
            <p className={styles.line}>{eventWhen(e)}</p>
            {e.venue && <p className={styles.line}>{e.venue}</p>}
            {e.cost && <p className={styles.line}>{e.cost}</p>}
            {e.about && <p className={styles.small}>{e.about}</p>}
            <p className={styles.small}>
              {e.reason} · from{" "}
              <a href={e.issueUrl} target="_blank" rel="noopener noreferrer">
                {e.source}
              </a>
            </p>
            {problem?.id === e.id && (
              <p className={styles.problem} role="alert">
                {problem.text}
              </p>
            )}
            {/* Away from the Add button, so a double tap can't confirm. */}
            {asking === e.id && !e.added && (
              <div className={styles.confirm} role="group" aria-label={`Add ${e.title} to the family calendar?`}>
                <span className={styles.ask}>Add this to the family calendar?</span>
                <button type="button" className={styles.add} disabled={busy !== null} onClick={() => void add(e.id)}>
                  {busy === e.id ? "Adding…" : "Yes, add"}
                </button>
                <button type="button" className={styles.cancel} disabled={busy !== null} onClick={() => setAsking(null)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
          {e.added ? (
            <span className={styles.added}>
              <Icon name="check" size={22} />
              On the calendar
            </span>
          ) : asking === e.id ? null : (
            <button
              type="button"
              className={styles.add}
              disabled={busy !== null}
              onClick={() => {
                setProblem(null);
                setAsking(e.id);
              }}
              aria-label={`Add ${e.title} to the family calendar`}
            >
              <Icon name="add" size={22} />
              Add to family calendar
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
