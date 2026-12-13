import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { sameOrigin } from "@/server/http";

// Behind Railway's proxy, Next.js sees the request as plain http on the public host.
const behindProxy = (origin: string | null, extra: Record<string, string> = {}) => {
  const headers: Record<string, string> = { host: "home-os-production.up.railway.app", ...extra };
  if (origin) headers.origin = origin;
  return new NextRequest("http://home-os-production.up.railway.app/api/auth/login", { method: "POST", headers });
};

describe("sameOrigin", () => {
  const site = "https://home-os-production.up.railway.app";

  it("accepts the app's own https page even though the app sees http", () => {
    expect(sameOrigin(behindProxy(site), undefined)).toBe(true);
  });

  it("does not depend on APP_URL being typed exactly", () => {
    const internal = new NextRequest("http://localhost:8080/api/auth/login", {
      method: "POST",
      headers: { origin: site, host: "localhost:8080" },
    });
    for (const appUrl of [site, `${site}/`, `${site}/login`, "home-os-production.up.railway.app", ` ${site} `]) {
      expect(sameOrigin(internal, appUrl)).toBe(true);
    }
    expect(sameOrigin(internal, undefined)).toBe(false);
  });

  it("uses the forwarded host when the proxy rewrites Host", () => {
    const req = new NextRequest("http://localhost:8080/api/sync", {
      method: "POST",
      headers: { origin: site, host: "localhost:8080", "x-forwarded-host": "home-os-production.up.railway.app" },
    });
    expect(sameOrigin(req, undefined)).toBe(true);
  });

  it("rejects another site", () => {
    expect(sameOrigin(behindProxy("https://evil.example"), site)).toBe(false);
    expect(sameOrigin(behindProxy("https://home-os-production.up.railway.app.evil.example"), site)).toBe(false);
    expect(sameOrigin(behindProxy("null"), site)).toBe(false);
  });

  it("allows requests with no Origin header (same-origin GET-style fetches, scripts)", () => {
    expect(sameOrigin(behindProxy(null), site)).toBe(true);
  });
});
