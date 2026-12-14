import { after, connection, type NextRequest } from "next/server";
import { appOrigin } from "@/server/app-url";
import { googleConfig } from "@/server/calendar/google";
import { syncHousehold } from "@/server/calendar/sync";
import { getDb } from "@/server/db/client";
import { clientIp } from "@/server/http";
import { logSafely } from "@/server/log";
import { serveWidgetFeed } from "@/server/widget/serve";

/**
 * The home screen widget's feed. Signed in with a personal widget key, not a
 * session: this is the only route that accepts one, and the key can do nothing
 * else. See src/server/widget.
 */
export async function GET(req: NextRequest) {
  // Per request, never at build time.
  await connection();
  const db = getDb();
  try {
    return await serveWidgetFeed({
      db,
      authorization: req.headers.get("authorization"),
      ifNoneMatch: req.headers.get("if-none-match"),
      ip: clientIp(req),
      appUrl: appOrigin(req),
      onServed: (householdId) =>
        after(() => syncHousehold(db, householdId, { google: googleConfig() }).catch((err) => logSafely("calendar sync failed", err))),
    });
  } catch (err) {
    logSafely("widget feed failed", err);
    return Response.json({ error: "server" }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
