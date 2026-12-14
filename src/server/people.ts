import { and, eq, sql } from "drizzle-orm";
import { carFor, isCarBody, isCarColour, PHOTO_MAX_BYTES, type CarBody, type CarColour } from "@/shared/cars";
import type { Member } from "@/shared/sync/types";
import type { Db } from "./db/client";
import { appUser, personProfile } from "./db/schema";
import { bumpHousehold } from "./sync/bump";
import { checkCarImage, type CarImageError } from "./car-image";

/**
 * Each adult's car and face on the kitchen screen, and whether they want a push
 * when the other starts a trip home. Changed only by that adult; seen by the
 * household's devices through the member list sent with every pull.
 */

type Reader = Pick<Db, "select">;
export type Who = { userId: string; householdId: string };

/** The household's adults in account order, with their cars and photo versions. */
export async function membersOf(db: Reader, householdId: string): Promise<Member[]> {
  const rows = await db
    .select({
      id: appUser.id,
      name: appUser.name,
      colour: appUser.colour,
      carBody: personProfile.carBody,
      carColour: personProfile.carColour,
      photoVersion: personProfile.photoVersion,
      // Whether there is one, without reading the bytes on every request.
      hasPhoto: sql<boolean>`${personProfile.photo} is not null`,
      carImageVersion: personProfile.carImageVersion,
      hasCarImage: sql<boolean>`${personProfile.carImage} is not null`,
    })
    .from(appUser)
    .leftJoin(personProfile, eq(personProfile.userId, appUser.id))
    .where(eq(appUser.householdId, householdId))
    .orderBy(appUser.createdAt, appUser.username); // username breaks a tie, so the order never changes
  return rows.map((r, i) => ({
    id: r.id,
    name: r.name,
    colour: r.colour,
    car: carFor(i, { body: r.carBody, colour: r.carColour }),
    photo: r.hasPhoto ? (r.photoVersion ?? 0) : null,
    carImage: r.hasCarImage ? (r.carImageVersion ?? 0) : null,
  }));
}

async function upsert(db: Db, who: Who, set: Partial<typeof personProfile.$inferInsert>) {
  await db.transaction(async (tx) => {
    await tx
      .insert(personProfile)
      .values({ userId: who.userId, householdId: who.householdId, ...set, updatedAt: new Date() })
      .onConflictDoUpdate({ target: personProfile.userId, set: { ...set, updatedAt: new Date() } });
    await bumpHousehold(tx, who.householdId);
  });
}

export async function setCar(db: Db, who: Who, car: { body?: CarBody; colour?: CarColour }) {
  const set: Partial<typeof personProfile.$inferInsert> = {};
  if (car.body !== undefined && isCarBody(car.body)) set.carBody = car.body;
  if (car.colour !== undefined && isCarColour(car.colour)) set.carColour = car.colour;
  if (Object.keys(set).length) await upsert(db, who, set);
}

export async function pushTripsWanted(db: Reader, userId: string): Promise<boolean> {
  const [row] = await db.select({ on: personProfile.pushTrips }).from(personProfile).where(eq(personProfile.userId, userId));
  return row?.on ?? true;
}

export async function setPushTrips(db: Db, who: Who, on: boolean) {
  await db
    .insert(personProfile)
    .values({ userId: who.userId, householdId: who.householdId, pushTrips: on })
    .onConflictDoUpdate({ target: personProfile.userId, set: { pushTrips: on, updatedAt: new Date() } });
}

/** A JPEG starts FF D8 FF and ends FF D9. */
export function isJpeg(bytes: Uint8Array): boolean {
  const n = bytes.length;
  return n > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[n - 2] === 0xff && bytes[n - 1] === 0xd9;
}

export type PhotoError = "not_jpeg" | "too_big";

export async function setPhoto(db: Db, who: Who, bytes: Uint8Array): Promise<PhotoError | null> {
  if (bytes.length > PHOTO_MAX_BYTES) return "too_big";
  if (!isJpeg(bytes)) return "not_jpeg";
  const [row] = await db.select({ v: personProfile.photoVersion }).from(personProfile).where(eq(personProfile.userId, who.userId));
  await upsert(db, who, { photo: Buffer.from(bytes), photoVersion: (row?.v ?? 0) + 1 });
  return null;
}

export async function clearPhoto(db: Db, who: Who) {
  const [row] = await db.select({ v: personProfile.photoVersion }).from(personProfile).where(eq(personProfile.userId, who.userId));
  await upsert(db, who, { photo: null, photoVersion: (row?.v ?? 0) + 1 });
}

/** A household member's photo, or null. Never another household's. */
export async function photoOf(db: Reader, householdId: string, userId: string): Promise<Buffer | null> {
  const [row] = await db
    .select({ photo: personProfile.photo })
    .from(personProfile)
    .where(and(eq(personProfile.userId, userId), eq(personProfile.householdId, householdId)));
  return row?.photo ?? null;
}

export async function setCarImage(db: Db, who: Who, bytes: Uint8Array): Promise<CarImageError | null> {
  const checked = checkCarImage(bytes);
  if (typeof checked === "string") return checked;
  const [row] = await db.select({ v: personProfile.carImageVersion }).from(personProfile).where(eq(personProfile.userId, who.userId));
  await upsert(db, who, { carImage: Buffer.from(bytes), carImageType: checked.type, carImageVersion: (row?.v ?? 0) + 1 });
  return null;
}

export async function clearCarImage(db: Db, who: Who) {
  const [row] = await db.select({ v: personProfile.carImageVersion }).from(personProfile).where(eq(personProfile.userId, who.userId));
  await upsert(db, who, { carImage: null, carImageType: null, carImageVersion: (row?.v ?? 0) + 1 });
}

/** A household member's car picture and its type, or null. Never another household's. */
export async function carImageOf(db: Reader, householdId: string, userId: string): Promise<{ bytes: Buffer; type: string } | null> {
  const [row] = await db
    .select({ bytes: personProfile.carImage, type: personProfile.carImageType })
    .from(personProfile)
    .where(and(eq(personProfile.userId, userId), eq(personProfile.householdId, householdId)));
  return row?.bytes && row.type ? { bytes: row.bytes, type: row.type } : null;
}
