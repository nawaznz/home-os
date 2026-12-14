import { NextResponse, type NextRequest } from "next/server";
import { appAddress } from "@/server/app-url";
import { isDeepLinkTab } from "@/shared/widget";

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
    if (!hasSession && !hasDevice) return NextResponse.redirect(appAddress("/pair", req));
    return NextResponse.next();
  }
  if (!hasSession) {
    // Keep a widget's deep link (/?tab=…) so sign-in can return to that tab.
    const tab = req.nextUrl.searchParams.get("tab");
    const login = isDeepLinkTab(tab) ? `/login?tab=${tab}` : "/login";
    return NextResponse.redirect(appAddress(hasDevice ? "/dashboard" : login, req));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/calendar/:path*", "/prayer/:path*", "/settings/:path*", "/dashboard/:path*"],
};
