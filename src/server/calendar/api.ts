import type { NextRequest } from "next/server";
import { z } from "zod";
import { CAL_COLOURS, OURS } from "@/shared/calendar";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "../http";
import type { ResolvedViewer } from "../auth/viewer";

/** For calendar routes only an adult may use: the viewer, or the response to send instead. */
export async function adultFor(req: NextRequest, write: boolean): Promise<Extract<ResolvedViewer, { kind: "user" }> | Response> {
  if (write && !sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  return viewer;
}

const day = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const eventInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    allDay: z.boolean(),
    startDate: day,
    endDate: day,
    startTime: time.nullable(),
    endTime: time.nullable(),
    location: z.string().trim().max(300).nullable(),
    forWhom: z.union([z.literal(OURS), z.uuid()]),
  })
  .refine((e) => e.endDate >= e.startDate, "ends before it starts")
  .refine((e) => e.allDay || (e.startTime !== null && e.endTime !== null), "times needed")
  .refine((e) => e.allDay || e.endDate > e.startDate || (e.endTime ?? "") >= (e.startTime ?? ""), "ends before it starts");

export const calendarPatchSchema = z
  .object({
    key: z.string().min(1).max(300),
    shown: z.boolean().optional(),
    owner: z.union([z.literal(OURS), z.uuid()]).optional(),
    colour: z.enum(CAL_COLOURS).optional(),
    privacy: z.enum(["full", "busy"]).optional(),
    kitchen: z.boolean().optional(),
    family: z.boolean().optional(),
  })
  .strict();
