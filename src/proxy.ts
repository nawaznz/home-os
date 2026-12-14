import { NextResponse, type NextRequest } from "next/server";

/**
 * Sends visitors with no sign-in cookie to the right place. This only checks a
 * cookie is present; every API route checks it is valid, and the app returns to
 * sign-in if the API says it is not.
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSession = req.cookies.has("hos_session");
  const hasDevice = req.cookies.has("hos_device");

  if (pathname.startsWith("/dashboard")) {
    if (!hasSession && !hasDevice) return NextResponse.redirect(new URL("/pair", req.url));
    return NextResponse.next();
  }
  if (!hasSession) {
    return NextResponse.redirect(new URL(hasDevice ? "/dashboard" : "/login", req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/calendar/:path*", "/prayer/:path*", "/settings/:path*", "/dashboard/:path*"],
};
