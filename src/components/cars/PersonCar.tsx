import type { Person } from "@/client/people";
import { CAR_ART } from "@/shared/cars";
import styles from "./cars.module.css";

/**
 * A person's car: their built-in car picture (always facing right, never
 * flipped), drawn at the car length set by --car-len, with their face in a
 * round pin above it, ringed in their colour (their badge if they have no
 * photo). On the move it bounces gently over a soft shadow, with speed lines
 * behind.
 */
export function PersonCar({ person, moving = false, className }: { person: Person; moving?: boolean; className?: string }) {
  const art = CAR_ART[person.car];
  return (
    <span className={`${styles.car} ${moving ? styles.moving : ""} ${className ?? ""}`} style={{ "--ring": person.colour } as React.CSSProperties}>
      <span className={styles.pin} aria-hidden="true">
        {person.photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small private photo from our own server
          <img src={person.photo} alt="" className={styles.pinFace} />
        ) : (
          <span className={styles.pinBadge}>{person.badge}</span>
        )}
      </span>
      <span className={styles.body}>
        {moving && (
          <span className={styles.speed} aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        )}
        <span className={styles.ground} aria-hidden="true" />
        {/* eslint-disable-next-line @next/next/no-img-element -- a small built-in picture, sized by its own proportions */}
        <img src={art.src} width={art.width} height={art.height} alt="" className={styles.carImage} draggable={false} />
      </span>
    </span>
  );
}
