/**
 * Search engines and security: every response carries noindex and the security
 * headers, robots.txt turns every crawler away, the privacy notice is public,
 * and only a short, known list of API routes answers without signing in.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import robots from "@/app/robots";
import { config as proxyConfig } from "@/proxy";
import { securityHeaders } from "@/server/security-headers";

const byKey = (h: { key: string; value: string }[]) => Object.fromEntries(h.map((x) => [x.key.toLowerCase(), x.value]));

describe("headers on every response", () => {
  it("are applied to every path", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === "/:path*");
    expect(all).toBeDefined();
    expect(byKey(all!.headers)["x-robots-tag"]).toMatch(/noindex/);
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("say noindex and set the standard security headers", () => {
    const h = byKey(securityHeaders(false));
    expect(h["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["referrer-policy"]).toBe("no-referrer");
    expect(h["strict-transport-security"]).toMatch(/max-age=\d{8}/);
    expect(h["permissions-policy"]).toMatch(/camera=\(\)/);
    const csp = h["content-security-policy"];
    for (const part of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "connect-src 'self'"]) {
      expect(csp).toContain(part);
    }
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/https?:/);
  });

  it("relax only what local development needs, and skip HSTS on plain http", () => {
    const h = byKey(securityHeaders(true));
    expect(h["content-security-policy"]).toContain("unsafe-eval");
    expect(h["strict-transport-security"]).toBeUndefined();
    expect(h["x-robots-tag"]).toMatch(/noindex/);
  });
});

describe("robots.txt", () => {
  it("disallows everything for every crawler", () => {
    expect(robots().rules).toEqual({ userAgent: "*", disallow: "/" });
  });
});

describe("the privacy notice", () => {
  const page = readFileSync("src/app/privacy/page.tsx", "utf8");

  it("is reachable without signing in", () => {
    // The proxy sends signed-out visitors to sign-in only on the paths it matches ("/" matches only itself).
    const guarded = proxyConfig.matcher.filter((m) => m !== "/").map((m) => m.replace("/:path*", ""));
    for (const p of ["/privacy", "/robots.txt"]) expect(guarded.some((g) => p.startsWith(g))).toBe(false);
  });

  it("is not indexed and says what the Google data is for and how to disconnect", () => {
    expect(page).toMatch(/robots: \{ index: false, follow: false \}/);
    expect(page).toMatch(/never sold/);
    expect(page).toMatch(/Limited Use/);
    expect(page).toMatch(/Disconnect/);
    expect(page).toMatch(/myaccount\.google\.com\/connections/);
  });

  it("names no one and gives no contact details", () => {
    expect(page).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(page).not.toMatch(/nawazahmed|\+64|\b0\d{1,2}[ -]?\d{3}/i);
  });
});

describe("routes that answer without signing in", () => {
  const PUBLIC = ["auth/login", "auth/logout", "health", "pair/claim"];
  const routes: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f === "route.ts") routes.push(path.relative("src/app/api", dir).split(path.sep).join("/"));
    }
  };
  walk("src/app/api");

  it("are only the known ones; every other route checks who is asking", () => {
    for (const r of routes) {
      const src = readFileSync(`src/app/api/${r}/route.ts`, "utf8");
      const checks = /\b(viewerFor|adultFor)\(/.test(src);
      expect({ route: r, checks: checks || PUBLIC.includes(r) }).toEqual({ route: r, checks: true });
    }
    for (const r of PUBLIC) expect(routes).toContain(r);
  });

  it("health says only whether the app is up and its build", () => {
    const src = readFileSync("src/app/api/health/route.ts", "utf8");
    expect(src).toMatch(/\{ ok: true, build: process\.env\.APP_BUILD_ID \?\? null \}/);
  });
});
