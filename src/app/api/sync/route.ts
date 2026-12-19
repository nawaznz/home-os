import { after, type NextRequest } from "next/server";
import { pushSchema } from "@/shared/sync/mutations";
import { getDb } from "@/server/db/client";
import { mayReceivePersonal } from "@/server/guest";
import { badRequest, clientIp, guestModeOn, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { recordDeviceNetwork } from "@/server/trips/arrive";
import { pullChanges } from "@/server/sync/pull";
import { pushMutations } from "@/server/sync/push";
import { sortUnsorted } from "@/server/aisles";
import { audienceOf } from "@/server/sync/visibility";
import { describeIssues, logRejected, logSafely } from "@/server/log";

/** Changes after ?since=N (0 for everything). In guest mode a device gets no lists (see pullChanges). */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const since = Number(req.nextUrl.searchParams.get("since") ?? "0");
  if (!Number.isFinite(since) || since < 0) return badRequest();
  // The kitchen screen's network, hashed, for arriving by home Wi-Fi.
  if (viewer.kind === "device") {
    const ip = clientIp(req);
    after(() => recordDeviceNetwork(getDb(), viewer.deviceId, ip).catch((err) => logSafely("device network failed", err)));
  }
  try {
    return Response.json(await pullChanges(getDb(), viewer.householdId, Math.floor(since), audienceOf(viewer)));
  } catch (err) {
    logSafely("sync pull failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}

/** Applies a batch of queued changes from a device. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) {
    logRejected(400, "cross_origin");
    return badRequest();
  }
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const parsed = pushSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    logRejected(400, "bad_mutations", describeIssues(parsed.error.issues));
    return badRequest("bad_mutations");
  }
  // The kitchen screen can't change lists in guest mode; it has cleared its copy.
  if (!(await mayReceivePersonal(getDb(), viewer))) return guestModeOn();
  const actorId = viewer.kind === "user" ? viewer.userId : null;
  try {
    const result = await pushMutations(getDb(), viewer.householdId, actorId, parsed.data.mutations);
    // New groceries the save couldn't place are sorted into aisles after the reply is sent.
    if (parsed.data.mutations.some((m) => m.type === "grocery.add" || m.type === "grocery.update")) {
      after(() => sortUnsorted(getDb(), viewer.householdId).catch((err) => logSafely("aisle sort failed", err)));
    }
    return Response.json(result);
  } catch (err) {
    logSafely("sync push failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
