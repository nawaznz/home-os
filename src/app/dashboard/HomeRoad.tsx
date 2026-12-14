"use client";

import type { Person } from "@/client/people";
import { CarArt } from "@/components/cars/CarArt";
import { Icon } from "@/components/Icon";
import type { CarLook } from "@/shared/cars";
import { homeAboutText, tripPhase, welcomeAt, type Trip } from "@/shared/trips";
import styles from "./road.module.css";

/**
 * "On my way home" on the kitchen screen: a road along the top of the main
 * column with home at its right end, and one lane per adult on the way. Each
 * car sits as far along as the trip has gone, labelled with the name and
 * "home about 5:40". When a trip ends at home, the car pulls up by the house
 * with a short welcome, then the road goes. It never covers the clock or the
 * prayer times (they are in the other column) and isn't shown in guest mode.
 */
export function HomeRoad({
  trips,
  people,
  now,
  look,
  compact = false,
}: {
  trips: Trip[];
  people: Person[];
  now: number;
  look?: CarLook;
  compact?: boolean;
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
              <CarArt
                body={l.person.car.body}
                colour={l.person.car.colour}
                ring={l.person.colour}
                photo={l.person.photo}
                badge={l.person.badge}
                moving={!l.welcome && l.progress < 1}
                look={look}
                className={styles.car}
              />
              <p className={l.welcome ? styles.welcome : styles.label}>
                {l.welcome ? (
                  <>Welcome home, {l.person.name}!</>
                ) : (
                  <>
                    <strong>{l.person.name}</strong> · {homeAboutText(l.trip.arrivesAt)}
                  </>
                )}
              </p>
            </div>
          </div>
        ))}
      </div>
      <span className={welcome ? styles.homeLit : styles.home} aria-hidden="true">
        <Icon name={welcome ? "home-fill" : "home"} size={compact ? 34 : 40} />
      </span>
    </section>
  );
}

export type Lane = { trip: Trip; person: Person; progress: number; welcome: boolean };

/** What the road shows at `now`: at most one lane per adult, on the way or just home. */
export function roadLanes(trips: Trip[], people: Person[], now: number): Lane[] {
  const lanes: Lane[] = [];
  for (const person of people) {
    const mine = trips.filter((t) => t.userId === person.id).sort((a, b) => b.startedAt - a.startedAt);
    for (const trip of mine) {
      const phase = tripPhase(trip, now);
      if (phase.kind === "driving") {
        lanes.push({ trip, person, progress: phase.progress, welcome: false });
        break;
      }
      if (welcomeAt(trip, now) !== null) {
        lanes.push({ trip, person, progress: 1, welcome: true });
        break;
      }
    }
  }
  return lanes;
}
