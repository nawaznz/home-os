import type { GuestBackground } from "@/shared/guest";
import styles from "./guest.module.css";

/**
 * A subtle geometric pattern behind the guest look, one for each background,
 * drawn as thin lines in the background's own text colour at low opacity.
 * Flat colour only, nothing loaded from outside.
 */
const TILES: Record<GuestBackground, { w: number; h: number; d: string; dots?: [number, number][] }> = {
  // Eight-pointed star (two squares, one turned 45°), joined into a lattice.
  sand: {
    w: 80,
    h: 80,
    d: "M40 16L64 40L40 64L16 40Z M23 23H57V57H23Z M40 0V16 M40 64V80 M0 40H16 M64 40H80",
  },
  // Honeycomb.
  sage: { w: 56, h: 100, d: "M28 66L0 50V16L28 0L56 16V50L28 66V100" },
  // Triangle grid.
  dusk: { w: 60, h: 52, d: "M0 0H60 M0 52L30 0 M30 52L60 0 M0 0L30 52 M30 0L60 52" },
  // Diamond lattice with a dot in each diamond.
  stone: { w: 40, h: 40, d: "M20 0L40 20L20 40L0 20Z", dots: [[20, 20]] },
};

export function GuestPattern({ background }: { background: GuestBackground }) {
  const t = TILES[background];
  const id = `guest-pattern-${background}`;
  return (
    <svg className={styles.pattern} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={id} width={t.w} height={t.h} patternUnits="userSpaceOnUse">
          <path d={t.d} fill="none" stroke="currentColor" strokeWidth="1.25" />
          {t.dots?.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="1.75" fill="currentColor" />)}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
