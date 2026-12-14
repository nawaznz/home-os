import type { NextRequest } from "next/server";

/**
 * An address on this app, for redirects. Never built from the request's own
 * URL: behind Railway's proxy that is the internal http://localhost:8080, which
 * the browser can't reach. APP_URL decides (read leniently: a missing scheme
 * means https, and any path is ignored). Without it, the proxy's forwarded host
 * is used, and only in local development the request itself.
 */
export function appAddress(path: string, req: NextRequest, appUrl = process.env.APP_URL): URL {
  return new URL(path, appOrigin(req, appUrl));
}

export function appOrigin(req: NextRequest, appUrl = process.env.APP_URL): string {
  const configured = appUrl?.trim();
  if (configured) {
    try {
      return new URL(configured.includes("://") ? configured : `https://${configured}`).origin;
    } catch {
      // Fall through to the forwarded host.
    }
  }
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (host) {
    const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "http" ? "http" : "https";
    return `${proto}://${host}`;
  }
  return req.nextUrl.origin;
}
