import { useId } from "react";
import { CAR_LOOK, type CarBody, type CarColour, type CarLook } from "@/shared/cars";
import styles from "./cars.module.css";

/**
 * A cartoon car seen from the side, facing right (the way home on the kitchen
 * screen), with a round window showing the driver's face (or their badge) in
 * a thin ring of their colour. Simple generic shapes that suggest the body
 * style only: no makes, logos, badges or grilles.
 *
 * Colours are theme tokens (--colour-car-*), so light and dark both work.
 */

type Shape = {
  /** Body outline. Ground is y = 70. */
  body: string;
  /** Extra detail drawn in the body colour, darker: a roof rail, a door line. */
  detail: string;
  window: { x: number; y: number; r: number };
  wheels: [number, number];
  wheelR: number;
  /** Front light (right) and rear light (left), as small rounded rectangles. */
  head: { x: number; y: number; w: number; h: number };
  tail: { x: number; y: number; w: number; h: number };
};

const SHAPES: Record<CarBody, Shape> = {
  // Low and long, a sloping roof, short tail: a sporty two-door.
  coupe: {
    body: "M10 64 Q9 52 22 49 L48 45 Q60 29 82 27 Q104 26 117 41 L141 46 Q153 49 153 59 L152 65 Q151 70 145 70 L15 70 Q10 70 10 64 Z",
    detail: "M110 50 L106 64",
    window: { x: 84, y: 40, r: 17 },
    wheels: [38, 124],
    wheelR: 12,
    head: { x: 143, y: 51, w: 8, h: 4 },
    tail: { x: 11, y: 53, w: 6, h: 4 },
  },
  // Short, round, a tall back: a small hatchback.
  hatch: {
    body: "M12 64 Q11 40 26 31 L44 23 Q50 20 62 20 L90 20 Q103 20 113 33 L139 43 Q151 46 151 58 L151 65 Q150 70 145 70 L17 70 Q12 70 12 64 Z",
    detail: "M100 46 L100 64",
    window: { x: 70, y: 38, r: 18 },
    wheels: [38, 122],
    wheelR: 12,
    head: { x: 142, y: 48, w: 8, h: 4 },
    tail: { x: 13, y: 46, w: 5, h: 6 },
  },
  // Tall and upright, a near-flat roof with rails: a mid-size SUV.
  suv: {
    body: "M10 64 L10 33 Q10 17 26 17 L100 17 Q111 17 119 28 L130 41 L144 45 Q153 48 153 57 L153 65 Q153 70 147 70 L15 70 Q10 70 10 64 Z",
    detail: "M30 17 L30 12 L94 12 L94 17 M108 46 L108 64",
    window: { x: 64, y: 37, r: 19 },
    wheels: [38, 125],
    wheelR: 14,
    head: { x: 144, y: 49, w: 8, h: 5 },
    tail: { x: 11, y: 38, w: 5, h: 9 },
  },
};

export type CarArtProps = {
  body: CarBody;
  colour: CarColour;
  /** The driver's ring colour (their app colour, a CSS value). */
  ring: string;
  /** Face photo address, or null to show `badge`. */
  photo: string | null;
  badge: string;
  /** Wheels turning (on the move). */
  moving?: boolean;
  look?: CarLook;
  className?: string;
  /** Read out instead of the picture; empty for decoration. */
  label?: string;
};

export function CarArt({ body, colour, ring, photo, badge, moving = false, look = CAR_LOOK, className, label }: CarArtProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const s = SHAPES[body];
  const toy = look === "toy";
  const line = look === "line";
  const wheelR = toy ? s.wheelR * 1.35 : s.wheelR;
  // Toy cars sit up on their big wheels.
  const lift = toy ? -5 : 0;
  const w = s.window;
  const faceR = w.r - 2.5;
  const paint = `var(--colour-car-${colour})`;

  return (
    <svg
      viewBox="0 -6 164 96"
      className={`${styles.car} ${toy ? styles.toy : ""} ${moving ? styles.moving : ""} ${className ?? ""}`}
      role={label ? "img" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    >
      <ellipse cx="82" cy="85" rx="70" ry="3.5" className={styles.shadow} />
      <g className={styles.chassis} transform={`translate(0 ${lift})`}>
        <path
          d={s.body}
          fill={paint}
          fillOpacity={line ? 0.22 : 1}
          stroke={line ? paint : toy ? "var(--colour-car-outline)" : "none"}
          strokeWidth={line ? 3 : toy ? 3.5 : 0}
          strokeLinejoin="round"
        />
        {!line && <path d={s.body} className={styles.sheen} clipPath={`url(#${id}-lower)`} />}
        <path d={s.detail} className={line ? styles.detailLine : styles.detail} />
        <rect {...rect(s.head)} rx="2" className={styles.headlight} />
        <rect {...rect(s.tail)} rx="2" className={styles.taillight} />

        {/* The round window with the driver's face. */}
        <circle cx={w.x} cy={w.y} r={w.r} className={styles.glass} />
        <clipPath id={`${id}-face`}>
          <circle cx={w.x} cy={w.y} r={faceR} />
        </clipPath>
        {photo ? (
          <image
            href={photo}
            x={w.x - faceR}
            y={w.y - faceR}
            width={faceR * 2}
            height={faceR * 2}
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#${id}-face)`}
          />
        ) : (
          <>
            <circle cx={w.x} cy={w.y} r={faceR} fill={ring} />
            <text x={w.x} y={w.y} className={styles.badge} fontSize={badge.length > 1 ? faceR * 0.95 : faceR * 1.15}>
              {badge}
            </text>
          </>
        )}
        <circle cx={w.x} cy={w.y} r={faceR + 0.9} fill="none" stroke={ring} strokeWidth="2" />
      </g>
      {/* The lower half of the body, a shade darker, below the window line. */}
      <clipPath id={`${id}-lower`}>
        <rect x="0" y={w.y + w.r + 3} width="164" height="40" />
      </clipPath>
      {s.wheels.map((x) => (
        <g key={x} className={styles.wheel} style={{ transformOrigin: `${x}px ${70 - (toy ? 1 : 0)}px` }}>
          <circle cx={x} cy={70 - (toy ? 1 : 0)} r={wheelR} className={line ? styles.tyreLine : styles.tyre} />
          <circle cx={x} cy={70 - (toy ? 1 : 0)} r={wheelR * 0.5} className={styles.hub} />
          <path d={spokes(x, 70 - (toy ? 1 : 0), wheelR * 0.5)} className={styles.spokes} />
        </g>
      ))}
    </svg>
  );
}

const rect = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x, y: r.y, width: r.w, height: r.h });

/** Three spokes, so a turning wheel is visible. */
function spokes(cx: number, cy: number, r: number): string {
  return [0, 120, 240]
    .map((deg) => {
      const a = (deg * Math.PI) / 180;
      return `M${cx} ${cy} L${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
    })
    .join(" ");
}
