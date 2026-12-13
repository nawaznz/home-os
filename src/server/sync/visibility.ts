import { and, eq, gt, isNotNull, ne, not, or, sql, type SQL } from "drizzle-orm";
import type { Viewer } from "@/shared/sync/types";
import { task } from "../db/schema";

/**
 * Who a read is for. A person sees shared tasks and their own private ones.
 * Anything else (the dashboard, and later the morning brief, voice and the
 * inbox) is `shared`: it never sees a private task, its changes or its deletion.
 */
export type Audience = { kind: "person"; userId: string } | { kind: "shared" };

export const SHARED: Audience = { kind: "shared" };

export function audienceOf(viewer: Viewer): Audience {
  return viewer.kind === "user" ? { kind: "person", userId: viewer.userId } : SHARED;
}

/** Tasks this audience may receive: every shared task, plus a person's own private ones. */
export function visibleTasks(audience: Audience): SQL {
  if (audience.kind === "shared") return not(task.private);
  return or(not(task.private), eq(task.createdBy, audience.userId))!;
}

/**
 * Tasks this audience saw while shared that have since gone private, after
 * version `since`: their ids are sent so the device can drop its copy. A task
 * that was private from the start never appears here.
 */
export function unsharedSince(audience: Audience, since: number): SQL {
  const notMine =
    audience.kind === "shared"
      ? sql`true`
      : or(sql`${task.createdBy} is null`, ne(task.createdBy, audience.userId))!;
  return and(task.private, notMine, isNotNull(task.unsharedAtVersion), gt(task.unsharedAtVersion, since))!;
}

/**
 * The stream's "something changed" signal. `onlyUser` is set when a change
 * touched nothing but that person's own private tasks, so nobody else is told.
 */
export function hearsChange(audience: Audience, onlyUser: string | null | undefined): boolean {
  if (!onlyUser) return true;
  return audience.kind === "person" && audience.userId === onlyUser;
}
