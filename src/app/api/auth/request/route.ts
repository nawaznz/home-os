import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requestLoginCode } from "@/server/auth/login";
import { getDb } from "@/server/db/client";
import { sendLoginEmail } from "@/server/email";
import { badRequest, clientIp, sameOrigin } from "@/server/http";

const body = z.object({ email: z.email().max(254) });

/**
 * Sends a sign-in code. The reply is the same whether or not the address is
 * allowed, so it cannot be used to find out who the household's members are.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("bad_email");

  const result = await requestLoginCode(getDb(), parsed.data.email, clientIp(req));
  if (result.status === "rate_limited") {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  if (result.status === "sent") {
    try {
      await sendLoginEmail(result.email, result.code);
    } catch (err) {
      console.error((err as Error).message);
      return NextResponse.json({ error: "email_failed" }, { status: 502 });
    }
  }
  return NextResponse.json({ ok: true });
}
