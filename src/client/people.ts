import { carFor, type CarChoice } from "@/shared/cars";
import type { Member, Viewer } from "@/shared/sync/types";

/** A member's face photo. The version in the address makes a new photo a new address, so it can be cached for good. */
export const photoUrl = (userId: string, version: number) => `/api/people/photo?user=${userId}&v=${version}`;
export const carImageUrl = (userId: string, version: number) => `/api/people/car-image?user=${userId}&v=${version}`;

/**
 * Names and colours for the two adults, from the household's members in the
 * order their accounts were created: the first gets --colour-member-1, the
 * second --colour-member-2. "Ours" (owner "both") has its own colour.
 */
export type Person = {
  id: string;
  name: string;
  initial: string;
  /** A short badge: the initial, or two letters ("Nw", "Nb") when both names start the same. */
  badge: string;
  colour: string;
  isMe: boolean;
  /** Their car on the kitchen screen. */
  car: CarChoice;
  /** Their face photo's address, or null for none (show the badge). */
  photo: string | null;
  /** Their own car picture's address (the "Photo" look), or null for none. */
  carImage: string | null;
};

/** The first letter, plus the next consonant when another member shares that first letter. */
export function badgeFor(name: string, others: string[]): string {
  const clean = name.trim();
  const first = clean.charAt(0).toUpperCase() || "?";
  const clash = others.some((o) => o.trim().charAt(0).toUpperCase() === first);
  if (!clash) return first;
  const next = [...clean.slice(1)].find((c) => /[b-df-hj-np-tv-z]/i.test(c)) ?? clean.charAt(1);
  return first + (next ?? "").toLowerCase();
}

const MEMBER_COLOURS = ["var(--colour-member-1)", "var(--colour-member-2)"];
export const OURS_COLOUR = "var(--colour-ours)";

export function people(viewer: Viewer | null): Person[] {
  const me = viewer?.kind === "user" ? viewer.userId : null;
  const members = viewer?.members ?? [];
  return members.map((m: Member, i) => ({
    id: m.id,
    name: m.name,
    initial: m.name.trim().charAt(0).toUpperCase() || "?",
    badge: badgeFor(
      m.name,
      members.filter((o) => o.id !== m.id).map((o) => o.name),
    ),
    colour: MEMBER_COLOURS[i] ?? "var(--colour-text-faint)",
    isMe: m.id === me,
    car: m.car ?? carFor(i, null),
    photo: m.photo != null ? photoUrl(m.id, m.photo) : null,
    carImage: m.carImage != null ? carImageUrl(m.id, m.carImage) : null,
  }));
}

export function personById(viewer: Viewer | null, id: string | null): Person | null {
  if (!id) return null;
  return people(viewer).find((p) => p.id === id) ?? null;
}

/** The other adult, from the signed-in adult's point of view. */
export function otherPerson(viewer: Viewer | null): Person | null {
  if (viewer?.kind !== "user") return null;
  return people(viewer).find((p) => !p.isMe) ?? null;
}

/** The family's names as they entered them, joined with "&". */
export function familyNamesOf(viewer: Viewer | null): string {
  return people(viewer)
    .map((p) => p.name)
    .join(" & ");
}
