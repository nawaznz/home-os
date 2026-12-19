"use client";

import { useState } from "react";
import type { CalEvent } from "@/shared/calendar";
import {
  arrivalAt,
  departureAt,
  localTimeText,
  phaseOf,
  phoneLine,
  routeText,
  whenText,
  type FlightView,
} from "@/shared/flights";
import { Icon } from "../Icon";
import ui from "../ui.module.css";
import styles from "./calendar.module.css";

const DAY = 24 * 60 * 60_000;

/** The legs to talk about for one event, in order. */
const legsOf = (e: CalEvent, flights: FlightView[]) => flights.filter((f) => f.eventKey === e.key).sort((a, b) => a.leg - b.leg);

/** The leg that matters now: the one in the air, else the first still to land, else the last. */
function currentLeg(legs: FlightView[], now: number): FlightView | null {
  return (
    legs.find((v) => v.data && phaseOf(v.data, now) === "air") ??
    legs.find((v) => !v.data || (v.data.landedAt === null && !v.data.cancelled)) ??
    legs.at(-1) ??
    null
  );
}

/** Before any lookup: when live status starts, or that there is none. */
function notYet(e: CalEvent, now: number): string {
  const idents = e.flight!.idents.join(" / ");
  return now < e.start - DAY ? `${idents}: live status from 24 hours before` : `${idents}: no live status`;
}

/** One line under an event in the phone's calendar: the flight's status now. */
export function FlightLine({ event: e, flights, now }: { event: CalEvent; flights: FlightView[]; now: number }) {
  if (!e.flight || e.flight.idents.length === 0) return null;
  const legs = legsOf(e, flights);
  const leg = currentLeg(legs, now);
  const text = leg ? phoneLine(leg, legs, now) : notYet(e, now);
  const warn = leg?.state === "not_found" || leg?.state === "ambiguous" || leg?.data?.cancelled;
  return (
    <span className={warn ? `${styles.leave} ${styles.leaveSoon}` : styles.leave}>
      <Icon name="flight" size={18} />
      {text}
    </span>
  );
}

/**
 * The Flight part of an event's sheet: every leg's status (with the other
 * city's local time), a choice when the number flies two routes that day, and
 * the number itself to add, fix, or say "Not a flight". What is typed here is
 * kept in Home OS only; Google is never changed.
 */
export function FlightSection({ event: e, flights, now, onChanged }: { event: CalEvent; flights: FlightView[]; now: number; onChanged: () => void }) {
  const legs = legsOf(e, flights);
  const idents = e.flight?.idents ?? [];
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(idents.join(" / "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (e.allDay || e.busy) return null;

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/flights", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: e.key, ...body }) });
      if (res.ok) {
        setEditing(false);
        onChanged();
      } else {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setError(
          json.error === "bad" || res.status === 400
            ? "That doesn't look like a flight number. Use the airline's two letters and the number, such as NZ409."
            : json.error === "not_found"
              ? "That event has gone, or can't carry a flight."
              : "Couldn't save that. Try again in a moment.",
        );
      }
    } catch {
      setError("No connection. Try again when you're back online.");
    } finally {
      setBusy(false);
    }
  }

  const typed = text
    .split(/[/,;]|\s+then\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <section className={styles.flight} aria-label="Flight">
      <h3 className={styles.flightHead}>
        <Icon name="flight" size={18} />
        Flight
      </h3>
      {error && (
        <div className={ui.bannerError} role="alert">
          <Icon name="error" className={ui.bannerIcon} />
          <p>{error}</p>
        </div>
      )}
      {idents.length === 0 && !editing && (
        <p className={ui.hint}>{e.flight?.manual ? "Marked as not a flight." : "No flight number found in this event."}</p>
      )}
      {idents.length > 0 && legs.length === 0 && <p className={styles.flightLine}>{notYet(e, now)}</p>}
      {legs.map((v) => (
        <div key={v.leg} className={styles.flightLeg}>
          <p className={styles.flightLine}>{phoneLine(v, legs, now)}</p>
          {v.data && <LocalTimes view={v} now={now} />}
          {v.state === "ambiguous" && (
            <div className={styles.flightChoices} role="group" aria-label={`Which ${v.ident}?`}>
              {v.candidates.map((c) => (
                <button key={c.faId} type="button" className={ui.chip} disabled={busy} onClick={() => void send({ action: "choose", leg: v.leg, faId: c.faId })}>
                  {routeText(c)}, leaves {departureAt(c) !== null ? whenText(departureAt(c)!, now) : "time not known"}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      {editing ? (
        <form
          className={styles.flightForm}
          onSubmit={(ev) => {
            ev.preventDefault();
            if (typed.length && !busy) void send({ action: "set", idents: typed });
          }}
        >
          <label className={ui.field}>
            Flight number (two legs: NZ123 / NZ456)
            <input className={ui.input} value={text} onChange={(ev) => setText(ev.target.value)} autoCapitalize="characters" autoComplete="off" placeholder="NZ409" />
          </label>
          <div className={ui.sheetActions}>
            <button type="button" className={ui.link} onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className={ui.button} disabled={busy || typed.length === 0}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : (
        <div className={styles.flightActions}>
          <button type="button" className={ui.link} onClick={() => setEditing(true)}>
            {idents.length ? "Fix the number" : "Add a flight number"}
          </button>
          {idents.length > 0 && (
            <button type="button" className={ui.link} disabled={busy} onClick={() => void send({ action: "none" })}>
              Not a flight
            </button>
          )}
          {e.flight?.manual && (
            <button type="button" className={ui.link} disabled={busy} onClick={() => void send({ action: "clear" })}>
              Use what the event says
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** The other city's own clock, when it isn't Auckland's: "Lands 12:35 pm (10:35 am Sydney time)". */
function LocalTimes({ view, now }: { view: FlightView; now: number }) {
  const f = view.data!;
  const dep = departureAt(f);
  const arr = arrivalAt(f);
  const parts = [
    dep !== null && localTimeText(dep, f.origin) ? `Leaves ${whenText(dep, now)} (${localTimeText(dep, f.origin)})` : null,
    arr !== null && localTimeText(arr, f.destination) ? `${f.landedAt !== null ? "Landed" : "Lands"} ${whenText(arr, now)} (${localTimeText(arr, f.destination)})` : null,
  ].filter(Boolean);
  return parts.length ? <p className={ui.hint}>{parts.join(" · ")}</p> : null;
}
