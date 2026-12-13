import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { claimPairingCode } from "@/server/auth/pairing";
import { DEVICE_COOKIE } from "@/server/auth/viewer";
import { getDb } from "@/server/db/client";
import { badRequest, clientIp, sameOrigin, setAuthCookie } from "@/server/http";

const body = z.object({ code: z.string().trim().max(10), name: z.string().max(60).optional() });

/** The dashboard swaps a pairing code for its long-lived device cookie. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const result = await claimPairingCode(getDb(), parsed.data.code, parsed.data.name ?? "Dashboard", clientIp(req));
  if (result.status === "rate_limited") return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  if (result.status === "invalid") return NextResponse.json({ error: "invalid_code" }, { status: 400 });
  const res = NextResponse.json({ ok: true });
  setAuthCookie(res, DEVICE_COOKIE, result.token, result.expiresAt);
  return res;
}
