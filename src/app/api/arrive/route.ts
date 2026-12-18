import type { NextRequest } from "next/server";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { clientIp } from "@/server/http";
import { hashToken } from "@/server/auth/crypto";
import { logSafely } from "@/server/log";
import { arriveByKey, looksLikeArrivalKey } from "@/server/trips/arrive";

/**
 * Arriving by home Wi-Fi: a phone automation calls this, with the adult's
 * arrival key as "Authorization: Bearer <key>", when the phone joins the home
 * Wi-Fi. During a trip it ends the trip as home (the kitchen screen welcomes
 * them); otherwise it does nothing. Only from the kitchen screen's network,
 * unless the household turned that check off. No sign-in: the key is all.
 * Logs outcomes only, never the key or an address.
 */
export async function POST(req: NextRequest) {
  const db = getDb();
  const ip = clientIp(req);
  const key = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
  try {
    if (!looksLikeArrivalKey(key)) {
      await hit(db, `arrive-bad:${ip}`, LIMITS.arriveBadKeyPerIp);
      return Response.json({ error: "bad_key" }, { status: 401 });
    }
    if (!(await hit(db, `arrive:${hashToken(key)}`, LIMITS.arrivePerKey))) return Response.json({ error: "too_many" }, { status: 429 });
    const result = await arriveByKey(db, key, ip);
    console.log(`arrive: ${result}`);
    if (result === "bad_key") {
      if (!(await hit(db, `arrive-bad:${ip}`, LIMITS.arriveBadKeyPerIp))) return Response.json({ error: "too_many" }, { status: 429 });
      return Response.json({ error: "bad_key" }, { status: 401 });
    }
    if (result === "not_home_network") return Response.json({ error: "not_home_network" }, { status: 403 });
    return Response.json({ result });
  } catch (err) {
    logSafely("arrive failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
