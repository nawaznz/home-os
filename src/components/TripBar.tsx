"use client";

import { useEffect, useRef } from "react";
import { people } from "@/client/people";
import { useSync } from "@/client/sync/react";
import { useNow } from "@/client/use-now";
import { useSettings } from "@/client/use-settings";
import { useTrip, type NoEta } from "@/client/use-trip";
import { clockText } from "@/shared/prayer";
import { CarArt } from "./cars/CarArt";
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
 * with "I'm home" and "Cancel". Also says when the other adult is on the way.
 * `autoStart`: the Android shortcut opened the app to start a trip.
 */
export function TripBar({ autoStart = false, onAutoStarted }: { autoStart?: boolean; onAutoStarted?: () => void }) {
  const now = useNow();
  const { viewer } = useSync();
  const trip = useTrip(now);
  const { settings } = useSettings();
  const household = people(viewer);
  const me = household.find((p) => p.isMe) ?? null;
  const started = useRef(false);

  useEffect(() => {
    if (!autoStart || started.current || !viewer) return;
    started.current = true;
    onAutoStarted?.();
    if (!trip.mine) void trip.start();
  }, [autoStart, viewer, trip, onAutoStarted]);

  const others = trip.others.map((t) => {
    const p = household.find((h) => h.id === t.userId);
    return p ? (
      <p key={t.id} className={styles.other}>
        <Icon name="directions_car" size={18} />
        <span>
          <strong>{p.name}</strong> is on the way home{t.arrivesAt !== null ? `, home about ${clockText(t.arrivesAt)}` : ""}
        </span>
      </p>
    ) : null;
  });

  if (trip.mine) {
    const at = trip.mine.arrivesAt;
    return (
      <section className={styles.onTrip} aria-label="Your trip home">
        <div className={styles.tripHead}>
          {me && (
            <CarArt body={me.car.body} colour={me.car.colour} ring={me.colour} photo={me.photo} badge={me.badge} look={settings["cars.look"]} moving className={styles.car} />
          )}
          <div className={styles.tripText}>
            <p className={styles.tripTitle}>On your way home</p>
            <p className={styles.tripMeta}>{at !== null ? `Home about ${clockText(at)}` : "No arrival time"}</p>
          </div>
        </div>
        {at === null && trip.noEta && <p className={styles.note}>{NO_ETA_TEXT[trip.noEta]}</p>}
        <div className={styles.actions}>
          <button type="button" className={`${ui.button} ${styles.grow}`} onClick={() => void trip.home()} disabled={trip.busy !== null}>
            <Icon name="home" size={20} />
            {trip.busy === "home" ? "Saying you're home…" : "I'm home"}
          </button>
          <button type="button" className={ui.linkMuted} onClick={() => void trip.cancel()} disabled={trip.busy !== null}>
            {trip.busy === "cancel" ? "Cancelling…" : "Cancel"}
          </button>
        </div>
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
