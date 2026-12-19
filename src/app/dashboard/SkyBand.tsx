"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { WordClamp } from "@/components/WordClamp";
import { compass, crossDirection, flightText, planeLabel, routeText, type Plane, type PlanesResponse } from "@/shared/planes";
import styles from "./sky.module.css";

/** The detail card closes itself after this long, so it isn't left open on the kitchen wall. */
const CARD_OPEN_MS = 30_000;

/**
 * "Overhead now": the nearest plane, with a small plane crossing the band in
 * its real direction of travel each time a new one arrives. Tap for the
 * detail card. Shows nothing when the sky is empty and none have been seen today.
 *
 * `inline` is the short form that rides in the road's top corner while a car is
 * on the way (HomeRoad's `sky`): only the plane (or "3 planes today"), no band
 * and no crossing, with the detail card opening on the given side.
 */
export function SkyBand({
  data,
  onOpen,
  inline,
}: {
  data: PlanesResponse | null;
  onOpen?: () => void;
  inline?: "left" | "right";
}) {
  const [openHex, setOpenHex] = useState<string | null>(null);
  const [crossing, setCrossing] = useState<{ hex: string; dir: "ltr" | "rtl"; track: number } | null>(null);
  const seen = useRef<Set<string>>(new Set());

  const plane = data?.planes[0] ?? null;
  const open = openHex ? (data?.planes.find((p) => p.hex === openHex) ?? null) : null;

  // A new aircraft crosses the band once. Ones already on screen when it loads don't.
  useEffect(() => {
    if (!data) return;
    const first = seen.current.size === 0;
    const fresh = data.planes.find((p) => !seen.current.has(p.hex));
    data.planes.forEach((p) => seen.current.add(p.hex));
    if (fresh && !first) setCrossing({ hex: fresh.hex, dir: crossDirection(fresh.trackDeg), track: fresh.trackDeg ?? 90 });
  }, [data]);

  useEffect(() => {
    if (!openHex) return;
    const t = setTimeout(() => setOpenHex(null), CARD_OPEN_MS);
    return () => clearTimeout(t);
  }, [openHex]);
  // The plane flew away: close its card.
  if (openHex && data && !open) setOpenHex(null);

  if (!data || data.reason !== null || (!plane && data.tally === 0)) return null;
  const tally = data.tally > 0 && (
    <span className={styles.tally}>
      {data.tally} {data.tally === 1 ? "plane" : "planes"} today
    </span>
  );

  const trigger = plane && (
    <button
      type="button"
      className={styles.trigger}
      aria-expanded={open !== null}
      aria-controls="plane-detail"
      aria-label={inline ? `Overhead now: ${planeLabel(plane)}${routeText(plane) ? `, ${routeText(plane)}` : ""}` : undefined}
      onClick={() => {
        setOpenHex(open ? null : plane.hex);
        onOpen?.();
      }}
    >
      <span className={styles.heading} style={{ transform: `rotate(${plane.trackDeg ?? 0}deg)` }}>
        <Icon name="flight" size={20} />
      </span>
      <WordClamp className={styles.what} text={planeLabel(plane)} />
      {routeText(plane) && <span className={styles.mono}>{routeText(plane)}</span>}
    </button>
  );

  if (inline) {
    return (
      <div className={inline === "left" ? styles.inlineLeft : styles.inline} onPointerDown={(e) => e.stopPropagation()}>
        {trigger || <span className={styles.inlineTally}>{tally}</span>}
        {open && <PlaneCard plane={open} onClose={() => setOpenHex(null)} />}
      </div>
    );
  }

  return (
    <div className={styles.band} onPointerDown={(e) => e.stopPropagation()}>
      {crossing && (
        <span
          key={crossing.hex}
          className={`${styles.crosser} ${crossing.dir === "ltr" ? styles.ltr : styles.rtl}`}
          onAnimationEnd={() => setCrossing(null)}
          aria-hidden="true"
        >
          <span style={{ transform: `rotate(${crossing.track}deg)`, display: "inline-flex" }}>
            <Icon name="flight" size={22} />
          </span>
        </span>
      )}
      <div className={styles.left}>
        <span className={styles.label}>{plane ? "Overhead now" : "Clear skies"}</span>
        {plane && <span className={styles.mono}>{`${plane.bearingDeg}° ${compass(plane.bearingDeg)}`}</span>}
      </div>
      {trigger || tally}
      {plane && tally}
      {open && <PlaneCard plane={open} onClose={() => setOpenHex(null)} />}
    </div>
  );
}

function PlaneCard({ plane, onClose }: { plane: Plane; onClose: () => void }) {
  const kicker = [plane.airline, plane.callsign].filter(Boolean).join(" · ");
  return (
    <div id="plane-detail" role="dialog" aria-label="Aircraft overhead" className={styles.card}>
      <div className={styles.cardTop}>
        <div>
          {kicker && <span className={styles.kicker}>{kicker}</span>}
          <h3 className={styles.title}>{plane.typeName ?? "Aircraft"}</h3>
        </div>
        <button type="button" className={styles.close} aria-label="Close flight details" onClick={onClose}>
          <Icon name="close" size={20} />
        </button>
      </div>
      {plane.origin && plane.destination ? (
        <div className={styles.route}>
          <span className={styles.place}>{`${plane.origin.city ?? plane.origin.name} (${plane.origin.iata})`}</span>
          <Icon name="east" size={20} className={styles.arrow} />
          <span className={styles.place}>{`${plane.destination.city ?? plane.destination.name} (${plane.destination.iata})`}</span>
        </div>
      ) : (
        <div className={styles.route}>
          <span className={styles.place}>Route not known</span>
        </div>
      )}
      <p className={styles.facts}>{flightText(plane)}</p>
      <p className={styles.small}>
        {[plane.registration, `${plane.distanceKm} km ${compass(plane.bearingDeg)}`].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}
