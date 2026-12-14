import type { WidgetError } from "@/shared/widget";
import { hit, LIMITS } from "../auth/rate-limit";
import type { Db } from "../db/client";
import { cachedFeed } from "./cache";
import { buildWidgetFeed } from "./feed";
import { widgetKeyOwner } from "./keys";

export type FeedRequest = {
  db: Db;
  /** The Authorization header: "Bearer hosw_…". */
  authorization: string | null;
  ifNoneMatch: string | null;
  ip: string;
  appUrl: string;
  now?: number;
  /** Called after a good request, to refresh stale calendars once the reply has gone. */
  onServed?: (householdId: string) => void;
};

/**
 * Answers a widget's request for its feed. The key comes only in the
 * Authorization header (never the address, which ends up in logs). Unknown and
 * turned-off keys get the same answer. Rate limited per key and, for bad keys,
 * per network address. Nothing about the key or the feed is logged.
 */
export async function serveWidgetFeed(r: FeedRequest): Promise<Response> {
  const now = r.now ?? Date.now();
  const key = /^Bearer\s+(\S+)$/i.exec(r.authorization?.trim() ?? "")?.[1] ?? null;
  if (!key) return refuse(401, "no_key");

  const owner = await widgetKeyOwner(r.db, key, now);
  if (!owner) {
    const within = await hit(r.db, `widget-bad:${r.ip}`, LIMITS.widgetBadKeyPerIp, now);
    return within ? refuse(401, "revoked") : refuse(429, "rate_limited", LIMITS.widgetBadKeyPerIp.windowMs);
  }
  if (!(await hit(r.db, `widget:${owner.keyId}`, LIMITS.widgetPerKey, now))) {
    return refuse(429, "rate_limited", LIMITS.widgetPerKey.windowMs);
  }

  const { body, etag } = await cachedFeed(r.db, owner, () => buildWidgetFeed(r.db, owner, r.appUrl, now), now);
  r.onServed?.(owner.householdId);
  const headers = {
    "content-type": "application/json",
    // Personal data: never kept by Cloudflare or any other cache on the way.
    "cache-control": "private, no-store",
    etag,
  };
  if (r.ifNoneMatch && r.ifNoneMatch.split(",").some((t) => t.trim() === etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { status: 200, headers });
}

function refuse(status: 401 | 429, error: WidgetError["error"], retryMs?: number): Response {
  const headers: Record<string, string> = { "cache-control": "no-store" };
  if (retryMs) headers["retry-after"] = String(Math.ceil(retryMs / 1000));
  return Response.json({ error } satisfies WidgetError, { status, headers });
}
