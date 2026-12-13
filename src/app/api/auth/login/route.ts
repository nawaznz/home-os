import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { login } from "@/server/auth/login";
import { SESSION_COOKIE } from "@/server/auth/viewer";
import { getDb } from "@/server/db/client";
import { badRequest, clientIp, sameOrigin, setAuthCookie } from "@/server/http";

const body = z.object({ username: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) });

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await login(getDb(), parsed.data.username, parsed.data.password, clientIp(req));
  if (result.status === "rate_limited") return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  if (result.status === "invalid") return NextResponse.json({ error: "invalid" }, { status: 401 });

  const res = NextResponse.json({ ok: true });
  setAuthCookie(res, SESSION_COOKIE, result.token, result.expiresAt);
  return res;
}
