import { NextResponse, type NextRequest } from "next/server";
import { endSession, SESSION_COOKIE } from "@/server/auth/viewer";
import { getDb } from "@/server/db/client";
import { badRequest, clearAuthCookie, sameOrigin } from "@/server/http";

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token) await endSession(getDb(), token);
  const res = NextResponse.json({ ok: true });
  clearAuthCookie(res, SESSION_COOKIE);
  return res;
}
