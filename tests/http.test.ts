import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { appAddress } from "@/server/app-url";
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

describe("redirects to this app", () => {
  // What a route handler sees on Railway: its own internal address, with the public host only in the forwarded headers.
  const internal = (headers: Record<string, string> = {}) =>
    new NextRequest("http://localhost:8080/api/calendar/callback?code=x", { headers: { host: "localhost:8080", ...headers } });
  const live = "https://home.example.org";

  it("go to APP_URL, never the internal address", () => {
    expect(appAddress("/settings?calendar=connected#calendars", internal(), live).href).toBe(
      "https://home.example.org/settings?calendar=connected#calendars",
    );
  });

  it("read APP_URL leniently", () => {
    for (const appUrl of [`${live}/`, `${live}/login`, "home.example.org", ` ${live} `]) {
      expect(appAddress("/login", internal(), appUrl).href).toBe(`${live}/login`);
    }
  });

  it("fall back to the proxy's forwarded host, then (local development) the request", () => {
    expect(appAddress("/login", internal({ "x-forwarded-host": "home.example.org", "x-forwarded-proto": "https" }), undefined).href).toBe(`${live}/login`);
    expect(appAddress("/login", new NextRequest("http://localhost:3100/calendar"), undefined).href).toBe("http://localhost:3100/login");
  });

  it("are never built from the request's own URL anywhere on the server", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk("src/app");
    walk("src/server");
    files.push("src/proxy.ts");
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect({ file: f, usesRequestUrl: /\b(req|request)\.url\b|nextUrl\.origin/.test(src) && !f.endsWith("app-url.ts") }).toEqual({ file: f, usesRequestUrl: false });
    }
  });
});
