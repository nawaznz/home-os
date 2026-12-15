"use client";

import { useState } from "react";
import { useUsual } from "@/client/use-usual";
import { everyText, type Usual } from "@/shared/shopping";
import { Icon } from "./Icon";
import ui from "./ui.module.css";
import styles from "./UsualGroceries.module.css";

/** Shown before "Show more". */
const FIRST = 4;

/** "Usually buy around now" on the phone's grocery list: add with one tap, or say not this week, or never. */
export function UsualGroceries() {
  const { usual, add, choose } = useUsual();
  const [asking, setAsking] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [failed, setFailed] = useState(false);
  if (usual.length === 0) return null;
  const shown = all ? usual : usual.slice(0, FIRST);
  const pick = async (action: "skip" | "stop", u: Usual) => {
    setAsking(null);
    setFailed(!(await choose(action, u)));
  };
  return (
    <section className={ui.group} aria-labelledby="usual-head">
      <div className={ui.groupHead}>
        <h2 id="usual-head" className={styles.title}>
          Usually buy around now
        </h2>
      </div>
      <div className={ui.card}>
        <ul className={ui.list}>
          {shown.map((u) => (
            <li key={u.key} className={styles.item}>
              <div className={styles.row}>
                <span className={styles.body}>
                  <span className={ui.rowTitle}>{u.name}</span>
                  <span className={ui.rowMeta}>{everyText(u.everyDays)}</span>
                </span>
                <button
                  type="button"
                  className={ui.iconButton}
                  aria-label={`More for ${u.name}`}
                  aria-expanded={asking === u.key}
                  onClick={() => setAsking(asking === u.key ? null : u.key)}
                >
                  <Icon name="more_horiz" size={20} />
                </button>
                <button type="button" className={ui.secondary} aria-label={`Add ${u.name}`} onClick={() => add(u)}>
                  <Icon name="add" size={18} />
                  Add
                </button>
              </div>
              {asking === u.key && (
                <div className={styles.choices}>
                  <button type="button" className={ui.secondary} onClick={() => void pick("skip", u)}>
                    Not this week
                  </button>
                  <button type="button" className={ui.secondary} onClick={() => void pick("stop", u)}>
                    Stop suggesting
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {usual.length > FIRST && (
          <button type="button" className={styles.more} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show ${usual.length - FIRST} more`}
          </button>
        )}
      </div>
      {failed && <p className={styles.failed}>Couldn&apos;t save that. Try again when you&apos;re online.</p>}
    </section>
  );
}
