"use client";

import { useEffect, useState } from "react";
import type { Person } from "@/client/people";
import { Icon } from "@/components/Icon";
import { WordClamp } from "@/components/WordClamp";
import { clockText } from "@/shared/calendar";
import {
  betweenLegsLine,
  city,
  delayMinutes,
  gateText,
  progressOf,
  routeText,
  shortLine,
  statusLine,
  whenText,
  type FlightView,
} from "@/shared/flights";
import styles from "./flight.module.css";

/** The overlay closes itself after this long, so it isn't left open on the kitchen wall. */
const OPEN_MS = 30_000;

/**
 * A flight on the calendar, live, in the planes strip's place (planes overhead
 * are hidden while it shows): the traveller's face pin (or, on the shared
 * calendar, the event's title), the flight number, the route, a thin line with
 * the plane moved along it by time, and the status in words. With two flights
 * the first one (in the air, else leaving soonest) shows with "+1". A tap opens
 * the overlay card with both; it closes on a tap or after 30 seconds.
 *
 * `inline` is the short form in the road's top corner while a car is on the way.
 * `shown` is stripFlights' answer (one leg per event); `all` every leg, for
 * "In Sydney, next flight leaves 6:40 pm".
 */
export function FlightStrip({
  shown,
  all,
  people,
  now,
  inline,
}: {
  shown: FlightView[];
  all: FlightView[];
  people: Person[];
  now: number;
  inline?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setOpen(false), OPEN_MS);
    return () => clearTimeout(t);
  }, [open]);
  const first = shown[0];
  if (!first?.data) return null;
  const f = first.data;
  const person = first.traveller.userId ? (people.find((p) => p.id === first.traveller.userId) ?? null) : null;
  // In the road's corner there is room for a few words only: "Lands 6:35 pm".
  const words = inline ? shortFor(first, all, now) : lineFor(first, all, now);
  const more = shown.length - 1;

  const body = (
    <button
      type="button"
      className={inline ? styles.inlineTrigger : styles.trigger}
      aria-expanded={open}
      aria-controls="flight-detail"
      aria-label={`${who(first, person)} flight ${first.ident}, ${routeText(f)}: ${words}${more > 0 ? `, and ${more} more` : ""}`}
      onClick={() => setOpen((o) => !o)}
    >
      <Traveller view={first} person={person} />
      <span className={styles.ident}>{first.ident}</span>
      {!inline && <span className={styles.route}>{routeText(f)}</span>}
      {!inline && <Progress value={progressOf(f, now)} />}
      <WordClamp className={styles.status} text={words} lines={1} />
      {more > 0 && <span className={styles.more}>+{more}</span>}
    </button>
  );

  return (
    <div className={inline ? (inline === "left" ? styles.inlineLeft : styles.inline) : styles.band} onPointerDown={(e) => e.stopPropagation()}>
      {body}
      {open && <FlightOverlay views={shown} all={all} people={people} now={now} onClose={() => setOpen(false)} />}
    </div>
  );
}

const who = (v: FlightView, person: Person | null) => (person ? `${person.name}'s` : (v.traveller.title ?? "The"));

/** The strip's words: between legs, the wait; else the status, with "as of" when the lookups have stopped at a limit. */
function lineFor(v: FlightView, all: FlightView[], now: number): string {
  const between = betweenLegsLine(v, all, now);
  const line = between ?? statusLine(v.data!, v.checkedAt, now);
  const leg = v.legs > 1 && !between ? `Leg ${v.leg + 1} of ${v.legs} · ` : "";
  return `${leg}${line}${v.paused && v.checkedAt !== null ? ` · as of ${clockText(v.checkedAt)}` : ""}`;
}

/** The road corner's words: "Lands 6:35 pm"; between legs, "Next leaves 6:40 pm". */
function shortFor(v: FlightView, all: FlightView[], now: number): string {
  const f = v.data!;
  const between = betweenLegsLine(v, all, now);
  const dep = f.estimatedOut ?? f.scheduledOut;
  return between && dep !== null ? `Next leaves ${whenText(dep, now)}` : shortLine(f, v.checkedAt, now);
}

function Traveller({ view, person, large = false }: { view: FlightView; person: Person | null; large?: boolean }) {
  if (!person) return large ? null : <WordClamp className={styles.title} text={view.traveller.title ?? "Flight"} lines={1} />;
  return (
    <span className={large ? styles.pinLarge : styles.pin} style={{ "--ring": person.colour } as React.CSSProperties} aria-hidden="true">
      {person.photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small private photo from our own server
        <img src={person.photo} alt="" className={styles.face} />
      ) : (
        <span className={styles.badge}>{person.badge}</span>
      )}
    </span>
  );
}

function Progress({ value, large = false }: { value: number; large?: boolean }) {
  return (
    <span className={large ? styles.lineLarge : styles.line} aria-hidden="true">
      <span className={styles.track} />
      <span className={styles.done} style={{ width: `${value * 100}%` }} />
      <span className={styles.plane} style={{ left: `${value * 100}%` }}>
        <Icon name="flight" size={large ? 28 : 18} />
      </span>
    </span>
  );
}

function FlightOverlay({ views, all, people, now, onClose }: { views: FlightView[]; all: FlightView[]; people: Person[]; now: number; onClose: () => void }) {
  return (
    <div className={styles.overlay} role="dialog" aria-label="Flight details" id="flight-detail" onClick={onClose}>
      <div className={styles.cards}>
        {views.map((v) => (
          <FlightCard key={`${v.eventKey}#${v.leg}`} view={v} all={all} person={v.traveller.userId ? (people.find((p) => p.id === v.traveller.userId) ?? null) : null} now={now} />
        ))}
      </div>
    </div>
  );
}

function FlightCard({ view, all, person, now }: { view: FlightView; all: FlightView[]; person: Person | null; now: number }) {
  const f = view.data!;
  const late = delayMinutes(f);
  const at = (t: number | null) => (t === null ? "—" : whenText(t, now));
  const kicker = [person ? person.name : view.traveller.title, view.legs > 1 ? `Leg ${view.leg + 1} of ${view.legs}` : null].filter(Boolean).join(" · ");
  const gate = gateText(f, view.checkedAt);
  return (
    <article className={styles.card}>
      <header className={styles.cardTop}>
        <Traveller view={view} person={person} large />
        <div className={styles.cardHead}>
          {kicker && <span className={styles.kicker}>{kicker}</span>}
          <h3 className={styles.cardTitle}>
            {view.ident} · {city(f.origin)} to {city(f.destination)}
          </h3>
        </div>
      </header>
      <div className={styles.bigRoute}>
        <span className={styles.code}>{f.origin.code}</span>
        <Progress value={progressOf(f, now)} large />
        <span className={styles.code}>{f.destination.code}</span>
      </div>
      <p className={styles.cardStatus}>{lineFor(view, all, now)}</p>
      <dl className={styles.times}>
        <dt />
        <dd className={styles.head}>Scheduled</dd>
        <dd className={styles.head}>Expected</dd>
        <dd className={styles.head}>Actual</dd>
        <dt>Leaves</dt>
        <dd>{at(f.scheduledOut)}</dd>
        <dd>{f.cancelled ? "—" : at(f.estimatedOut)}</dd>
        <dd>{at(f.actualOut)}</dd>
        <dt>Lands</dt>
        <dd>{at(f.scheduledIn)}</dd>
        <dd>{f.cancelled ? "—" : at(f.estimatedIn)}</dd>
        <dd>{at(f.landedAt)}</dd>
      </dl>
      <p className={styles.facts}>
        {[f.cancelled ? "Cancelled" : late >= 5 ? `${late} min late` : "On time", gate, f.gateDestination ? `Arrives gate ${f.gateDestination}` : null].filter(Boolean).join(" · ")}
      </p>
      <p className={styles.small}>
        {view.checkedAt !== null ? `As of ${clockText(view.checkedAt)}` : "Not looked up yet"}
        {view.paused ? " · lookups stopped at the limit" : ""} · Auckland time
      </p>
    </article>
  );
}
