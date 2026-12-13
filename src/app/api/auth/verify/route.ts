import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { verifyLoginCode } from "@/server/auth/login";
import { SESSION_COOKIE } from "@/server/auth/viewer";
import { getDb } from "@/server/db/client";
import { badRequest, clientIp, sameOrigin, setAuthCookie } from "@/server/http";

const body = z.object({ email: z.email().max(254), code: z.string().trim().max(10) });

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();

  const result = await verifyLoginCode(getDb(), parsed.data.email, parsed.data.code, clientIp(req));
  if (result.status === "rate_limited") return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  if (result.status === "invalid") return NextResponse.json({ error: "invalid_code" }, { status: 400 });

  const res = NextResponse.json({ ok: true });
  setAuthCookie(res, SESSION_COOKIE, result.token, result.expiresAt);
  return res;
}
