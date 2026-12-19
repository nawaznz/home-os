"use client";

import type { ReactNode } from "react";
import type { Person } from "@/client/people";
import { PersonCar } from "@/components/cars/PersonCar";
import { Icon } from "@/components/Icon";
import { roadText, tripPhase, welcomeAt, type Trip } from "@/shared/trips";
import styles from "./road.module.css";

/**
 * "On my way home" on the kitchen screen: a road along the top of the main
 * column with home at its right end, and one lane per adult on the way. Each
 * car sits as far along as the trip has gone, labelled with the name and
 * "home about 5:40", "should be close" once that time has passed, or "stopped
 * on the way" (parked). It reaches the house only on evidence: when a trip
 * ends at home ("I'm home" or the home Wi-Fi), the car pulls up by the house
 * with a short welcome, then the road goes. It never covers the clock or the
 * prayer times (they are in the other column) and isn't shown in guest mode.
 *
 * `sky` (the plane overhead) rides in the top corner of the road, on the side
 * away from the top lane's car, so the planes strip doesn't push the screen down
 * while someone is on the way. It is at most just under half the road wide, so
 * the car's face pin, the only part that reaches the top, never meets it.
 */
export function HomeRoad({
  trips,
  people,
  now,
  compact = false,
  sky,
}: {
  trips: Trip[];
  people: Person[];
  now: number;
  compact?: boolean;
  sky?: (side: "left" | "right") => ReactNode;
}) {
  const lanes = roadLanes(trips, people, now);
  if (lanes.length === 0) return null;
  const welcome = lanes.some((l) => l.welcome);
  return (
    <section className={`${styles.road} ${compact ? styles.compact : ""}`} aria-label="On the way home" onPointerDown={(e) => e.stopPropagation()}>
      <div className={styles.lanes}>
        {lanes.map((l) => (
          <div key={l.trip.id} className={styles.lane}>
            <span className={styles.line} aria-hidden="true" />
            <div
              className={`${styles.rider} ${l.progress > 0.55 ? styles.labelBehind : ""}`}
              style={{ "--progress": l.progress } as React.CSSProperties}
            >
              <PersonCar person={l.person} moving={!l.welcome && !l.stopped} className={styles.car} />
              <p className={l.welcome ? styles.welcome : styles.label}>
                {l.welcome ? (
                  <>Welcome home, {l.person.name}!</>
                ) : (
                  <>
                    <strong>{l.person.name}</strong> · {roadText(l.trip, now)}
                  </>
                )}
              </p>
            </div>
          </div>
        ))}
      </div>
      {sky && (lanes[0].progress <= 0.5 ? <div className={styles.skyRight}>{sky("right")}</div> : <div className={styles.skyLeft}>{sky("left")}</div>)}
      <span className={welcome ? styles.homeLit : styles.home} aria-hidden="true">
        <Icon name={welcome ? "home-fill" : "home"} size={compact ? 34 : 40} />
      </span>
    </section>
  );
}

export type Lane = { trip: Trip; person: Person; progress: number; welcome: boolean; stopped: boolean };

/** What the road shows at `now`: at most one lane per adult, on the way or just home. */
export function roadLanes(trips: Trip[], people: Person[], now: number): Lane[] {
  const lanes: Lane[] = [];
  for (const person of people) {
    const mine = trips.filter((t) => t.userId === person.id).sort((a, b) => b.startedAt - a.startedAt);
    for (const trip of mine) {
      const phase = tripPhase(trip, now);
      if (phase.kind !== "ended") {
        lanes.push({ trip, person, progress: phase.progress, welcome: false, stopped: phase.kind === "stopped" });
        break;
      }
      if (welcomeAt(trip, now) !== null) {
        lanes.push({ trip, person, progress: 1, welcome: true, stopped: false });
        break;
      }
    }
  }
  return lanes;
}
