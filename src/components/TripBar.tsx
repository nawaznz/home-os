"use client";

import { useEffect, useRef } from "react";
import { people } from "@/client/people";
import { useSync } from "@/client/sync/react";
import { useNow } from "@/client/use-now";
import { useTrip, type NoEta } from "@/client/use-trip";
import { clockText } from "@/shared/prayer";
import { tripPhase } from "@/shared/trips";
import { PersonCar } from "./cars/PersonCar";
import { Icon } from "./Icon";
import ui from "./ui.module.css";
import styles from "./TripBar.module.css";

const NO_ETA_TEXT: Record<Exclude<NoEta, null>, string> = {
  no_position: "No arrival time: location wasn't available.",
  no_home: "No arrival time: set the home location in Settings.",
  no_drive_time: "No arrival time: the drive time couldn't be worked out.",
  too_far: "No arrival time: that's more than a short drive.",
};

/**
 * The phone's "On my way home": a big button, or, on a trip, the arrival time
 * and what to say next. On the road: "I'm home" and "Stopping somewhere".
 * Once the arrival time has passed: "Home yet?" with I'm home, Running late
 * and Stopped on the way. Stopped: "Back on the road". Also says when the
 * other adult is out.
 * `autoStart`: the Android shortcut opened the app to start a trip.
 * `check`: the "Home yet?" notification opened the app ("late": its Running late button).
 */
export function TripBar({
  autoStart = false,
  onAutoStarted,
  check = null,
  onChecked,
}: {
  autoStart?: boolean;
  onAutoStarted?: () => void;
  check?: "check" | "late" | null;
  onChecked?: () => void;
}) {
  const now = useNow();
  const { viewer } = useSync();
  const trip = useTrip(now);
  const household = people(viewer);
  const me = household.find((p) => p.isMe) ?? null;
  const started = useRef(false);
  const card = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!autoStart || started.current || !viewer) return;
    started.current = true;
    onAutoStarted?.();
    if (!trip.mine) void trip.start();
  }, [autoStart, viewer, trip, onAutoStarted]);

  useEffect(() => {
    if (!check || !viewer) return;
    onChecked?.();
    card.current?.scrollIntoView({ block: "start" });
    card.current?.focus();
    if (check === "late" && trip.mine) void trip.late();
  }, [check, viewer, trip, onChecked]);

  const others = trip.others.map((t) => {
    const p = household.find((h) => h.id === t.userId);
    if (!p) return null;
    const phase = tripPhase(t, now);
    const what =
      phase.kind === "stopped"
        ? "has stopped on the way home"
        : phase.kind === "driving" && phase.late
          ? "should be close"
          : `is on the way home${t.arrivesAt !== null ? `, home about ${clockText(t.arrivesAt)}` : ""}`;
    return (
      <p key={t.id} className={styles.other}>
        <Icon name={phase.kind === "stopped" ? "local_parking" : "directions_car"} size={18} />
        <span>
          <strong>{p.name}</strong> {what}
        </span>
      </p>
    );
  });

  if (trip.mine) {
    const at = trip.mine.arrivesAt;
    const phase = tripPhase(trip.mine, now);
    const stopped = phase.kind === "stopped";
    const late = phase.kind === "driving" && phase.late;
    const busy = trip.busy !== null;
    const home = (
      <button type="button" className={`${ui.button} ${styles.grow}`} onClick={() => void trip.home()} disabled={busy}>
        <Icon name="home" size={20} />
        {trip.busy === "home" ? "Saying you're home…" : "I'm home"}
      </button>
    );
    const cancel = (
      <button type="button" className={ui.linkMuted} onClick={() => void trip.cancel()} disabled={busy}>
        {trip.busy === "cancel" ? "Cancelling…" : "Cancel"}
      </button>
    );
    return (
      <section ref={card} tabIndex={-1} className={late ? styles.onTripAsk : styles.onTrip} aria-label="Your trip home">
        <div className={styles.tripHead}>
          {me && <PersonCar person={me} moving={!stopped} className={styles.car} />}
          <div className={styles.tripText}>
            <p className={styles.tripTitle}>{stopped ? "Stopped on the way" : late ? "Home yet?" : "On your way home"}</p>
            <p className={styles.tripMeta}>
              {stopped
                ? "Parked on the kitchen screen"
                : late
                  ? `Your trip said about ${clockText(at!)}`
                  : at !== null
                    ? `Home about ${clockText(at)}`
                    : "No arrival time"}
            </p>
          </div>
        </div>
        {at === null && trip.noEta && <p className={styles.note}>{NO_ETA_TEXT[trip.noEta]}</p>}
        {stopped ? (
          <div className={styles.actions}>
            <button type="button" className={`${ui.button} ${styles.grow}`} onClick={() => void trip.resume()} disabled={busy}>
              <Icon name="directions_car" size={20} />
              {trip.busy === "resume" ? "Working out the drive…" : "Back on the road"}
            </button>
            <button type="button" className={ui.secondary} onClick={() => void trip.home()} disabled={busy}>
              <Icon name="home" size={20} />
              {trip.busy === "home" ? "Saying…" : "I'm home"}
            </button>
          </div>
        ) : late ? (
          <div className={styles.askActions}>
            {home}
            <div className={styles.actions}>
              <button type="button" className={`${ui.secondary} ${styles.grow}`} onClick={() => void trip.late()} disabled={busy}>
                <Icon name="more_time" size={20} />
                {trip.busy === "late" ? "Working it out…" : "Running late"}
              </button>
              <button type="button" className={`${ui.secondary} ${styles.grow}`} onClick={() => void trip.stop()} disabled={busy}>
                <Icon name="local_parking" size={20} />
                {trip.busy === "stop" ? "Saying…" : "Stopped on the way"}
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.actions}>
            {home}
            <button type="button" className={ui.secondary} onClick={() => void trip.stop()} disabled={busy}>
              <Icon name="local_parking" size={20} />
              {trip.busy === "stop" ? "Saying…" : "Stopping somewhere"}
            </button>
          </div>
        )}
        <div className={styles.cancelRow}>{cancel}</div>
        {trip.error && <p className={styles.error}>{trip.error}</p>}
        {others}
      </section>
    );
  }

  return (
    <section className={styles.bar} aria-label="On my way home">
      <button type="button" className={styles.start} onClick={() => void trip.start()} disabled={trip.busy !== null}>
        <Icon name="directions_car" size={26} />
        {trip.busy === "start" ? "Working out the drive…" : "On my way home"}
      </button>
      {trip.error && <p className={styles.error}>{trip.error}</p>}
      {others}
    </section>
  );
}
