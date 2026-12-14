/**
 * The cars on the kitchen screen: each adult picks a body and a colour in
 * Settings. Colours are keys, drawn with the --colour-car-<key> theme tokens.
 * The first adult (by account order) starts with the sporty coupe in a
 * greenish grey, the second with the mid-size SUV in blue.
 */

export const CAR_BODIES = ["coupe", "hatch", "suv"] as const;
export type CarBody = (typeof CAR_BODIES)[number];

export const CAR_BODY_LABEL: Record<CarBody, string> = {
  coupe: "Low two-door coupe",
  hatch: "Small hatchback",
  suv: "Mid-size SUV",
};

export const CAR_COLOURS = ["sage", "blue", "red", "sand", "charcoal", "silver"] as const;
export type CarColour = (typeof CAR_COLOURS)[number];

export const CAR_COLOUR_LABEL: Record<CarColour, string> = {
  sage: "Greenish grey",
  blue: "Blue",
  red: "Red",
  sand: "Sand",
  charcoal: "Charcoal",
  silver: "Silver",
};

export type CarChoice = { body: CarBody; colour: CarColour };

const DEFAULTS: CarChoice[] = [
  { body: "coupe", colour: "sage" },
  { body: "suv", colour: "blue" },
];

/** A person's car: their choice, or the default for their place in the household. */
export function carFor(index: number, chosen: { body?: string | null; colour?: string | null } | null | undefined): CarChoice {
  const base = DEFAULTS[index] ?? DEFAULTS[0];
  return {
    body: isCarBody(chosen?.body) ? chosen.body : base.body,
    colour: isCarColour(chosen?.colour) ? chosen.colour : base.colour,
  };
}

export const isCarBody = (v: unknown): v is CarBody => (CAR_BODIES as readonly unknown[]).includes(v);
export const isCarColour = (v: unknown): v is CarColour => (CAR_COLOURS as readonly unknown[]).includes(v);

/**
 * How the cars look on the kitchen screen. "photo" (the default): each adult's
 * own car picture, with their face in a pin above it; until they upload one,
 * the Flat drawing. The drawn looks: "flat" (rounded flat shapes, like the
 * app's cards), "toy" (chunky, big wheels, a little bounce) and "line"
 * (outlined, a light fill). The household picks one in Settings ("cars.look").
 */
export const CAR_LOOKS = ["photo", "flat", "toy", "line"] as const;
export type CarLook = (typeof CAR_LOOKS)[number];
export const CAR_LOOK: CarLook = "photo";
/** The drawn looks, for CarArt. */
export type DrawnLook = Exclude<CarLook, "photo">;

export const CAR_LOOK_LABEL: Record<CarLook, string> = {
  photo: "Photo",
  flat: "Flat",
  toy: "Toy",
  line: "Outline",
};

/** The drawn look to use: "photo" with no picture uploaded falls back to Flat. */
export function drawnLook(look: CarLook, hasPicture: boolean): DrawnLook | null {
  if (look !== "photo") return look;
  return hasPicture ? null : "flat";
}

/** Car pictures: PNG or WebP with transparency, at most this many bytes and this many pixels a side. */
export const CAR_IMAGE_MAX_BYTES = 600_000;
export const CAR_IMAGE_MAX_SIDE = 2000;
export const CAR_IMAGE_TYPES = ["image/png", "image/webp"] as const;
export type CarImageType = (typeof CAR_IMAGE_TYPES)[number];

/** Face photos: square JPEG, this many pixels a side, at most this many bytes. */
export const PHOTO_SIZE = 256;
export const PHOTO_MAX_BYTES = 120_000;
