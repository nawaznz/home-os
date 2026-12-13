import type { Member, Viewer } from "@/shared/sync/types";

/**
 * Names and colours for the two adults, from the household's members in the
 * order their accounts were created: the first gets --colour-member-1, the
 * second --colour-member-2. "Ours" (owner "both") has its own colour.
 */
export type Person = { id: string; name: string; initial: string; colour: string; isMe: boolean };

const MEMBER_COLOURS = ["var(--colour-member-1)", "var(--colour-member-2)"];
export const OURS_COLOUR = "var(--colour-ours)";

export function people(viewer: Viewer | null): Person[] {
  const me = viewer?.kind === "user" ? viewer.userId : null;
  return (viewer?.members ?? []).map((m: Member, i) => ({
    id: m.id,
    name: m.name,
    initial: m.name.trim().charAt(0).toUpperCase() || "?",
    colour: MEMBER_COLOURS[i] ?? "var(--colour-text-faint)",
    isMe: m.id === me,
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
