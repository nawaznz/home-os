import type { NextRequest } from "next/server";
import { z } from "zod";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { addRenewal, deleteRenewal, editRenewal, moveRenewal, type ChangeResult } from "@/server/renewals";
import { MAX_REPEAT_MONTHS } from "@/shared/renewals";
import { isRealDate } from "@/shared/time";

const day = z.string().refine(isRealDate);
const fields = {
  name: z.string().trim().min(1).max(80),
  dueOn: day,
  repeatMonths: z.number().int().min(1).max(MAX_REPEAT_MONTHS).nullable(),
  owner: z.union([z.literal("both"), z.uuid()]),
  note: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .transform((v) => v || null),
};

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), ...fields }),
  z.object({ action: z.literal("edit"), id: z.uuid(), ...fields }),
  /** "Renewed", and its Undo: only if the due date is still `from`. */
  z.object({ action: z.literal("move"), id: z.uuid(), from: day, to: day }),
  z.object({ action: z.literal("delete"), id: z.uuid() }),
]);

const valuesOf = (i: { name: string; dueOn: string; repeatMonths: number | null; owner: string; note: string | null }) => ({
  name: i.name,
  dueOn: i.dueOn,
  repeatMonths: i.repeatMonths,
  owner: i.owner,
  note: i.note,
});

const STATUS: Record<Exclude<ChangeResult, "ok">, number> = { not_found: 404, moved: 409, full: 409, bad_owner: 400 };

/**
 * Renewals (rego, WOF): add, edit, mark renewed (move the due date) or delete.
 * Adults only; shared by both, so either can change any of them. Devices hear
 * of a change through the usual sync (renewals ride with every pull).
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const db = getDb();
  const who = { userId: viewer.userId, householdId: viewer.householdId };
  if (!(await hit(db, `renewal:${who.userId}`, LIMITS.renewalPerUser))) return Response.json({ error: "too_many" }, { status: 429 });
  try {
    const input = parsed.data;
    let result: ChangeResult;
    let id: string | undefined;
    switch (input.action) {
      case "add":
        ({ result, id } = await addRenewal(db, who, valuesOf(input)));
        break;
      case "edit":
        result = await editRenewal(db, who, input.id, valuesOf(input));
        break;
      case "move":
        result = await moveRenewal(db, who, input.id, input.from, input.to);
        break;
      case "delete":
        result = await deleteRenewal(db, who, input.id);
        break;
    }
    return result === "ok" ? Response.json({ ok: true, id }) : Response.json({ error: result }, { status: STATUS[result] });
  } catch (err) {
    logSafely("renewal change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
