import type { Person } from "@/client/people";
import { drawnLook, type CarLook } from "@/shared/cars";
import { CarArt } from "./CarArt";
import styles from "./cars.module.css";

/**
 * A person's car in the household's chosen look. "Photo": their own car
 * picture (always facing right, never flipped) with their face in a round pin
 * above it, ringed in their colour (their badge if they have no face photo);
 * on the move it bounces gently over a soft shadow, with speed lines behind.
 * With no car picture uploaded, or a drawn look chosen, the drawing.
 */
export function PersonCar({ person, look, moving = false, className }: { person: Person; look: CarLook; moving?: boolean; className?: string }) {
  const drawn = drawnLook(look, person.carImage !== null);
  if (drawn) {
    return (
      <span className={`${styles.drawnBox} ${className ?? ""}`}>
        <CarArt
          body={person.car.body}
          colour={person.car.colour}
          ring={person.colour}
          photo={person.photo}
          badge={person.badge}
          look={drawn}
          moving={moving}
          className={styles.drawn}
        />
      </span>
    );
  }
  return (
    <span className={`${styles.photoCar} ${moving ? styles.moving : ""} ${className ?? ""}`} style={{ "--ring": person.colour } as React.CSSProperties}>
      <span className={styles.pin} aria-hidden="true">
        {person.photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small private photo from our own server
          <img src={person.photo} alt="" className={styles.pinFace} />
        ) : (
          <span className={styles.pinBadge}>{person.badge}</span>
        )}
      </span>
      <span className={styles.stage}>
        <span className={styles.body}>
          {moving && (
            <span className={styles.speed} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
          <span className={styles.ground} aria-hidden="true" />
          {/* eslint-disable-next-line @next/next/no-img-element -- the adult's own car picture from our own server */}
          <img src={person.carImage!} alt="" className={styles.carImage} draggable={false} />
        </span>
      </span>
    </span>
  );
}
