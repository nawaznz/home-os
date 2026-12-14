/**
 * The cars on the kitchen screen. There are two, built into the app as
 * transparent side views facing right (public/cars): the household's
 * greenish-grey coupe and blue SUV. Each adult picks which one is theirs in
 * Settings; the first adult (by account order) starts with the coupe, the
 * second with the SUV.
 */

export const CARS = ["coupe", "suv"] as const;
export type Car = (typeof CARS)[number];

export const CAR_LABEL: Record<Car, string> = {
  coupe: "Greenish-grey coupe",
  suv: "Blue SUV",
};

/**
 * The pictures, with their sizes in pixels. On the road every car is drawn at
 * the same length, so each keeps its own proportions: the SUV stands taller.
 */
export const CAR_ART: Record<Car, { src: string; width: number; height: number }> = {
  coupe: { src: "/cars/coupe.webp", width: 720, height: 266 },
  suv: { src: "/cars/suv.webp", width: 720, height: 295 },
};

const DEFAULTS: Car[] = ["coupe", "suv"];

export const isCar = (v: unknown): v is Car => (CARS as readonly unknown[]).includes(v);

/** A person's car: their choice, or the default for their place in the household. */
export function carFor(index: number, chosen: string | null | undefined): Car {
  return isCar(chosen) ? chosen : (DEFAULTS[index] ?? DEFAULTS[0]);
}

/** Face photos: square JPEG, this many pixels a side, at most this many bytes. */
export const PHOTO_SIZE = 256;
export const PHOTO_MAX_BYTES = 120_000;
