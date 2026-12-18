/**
 * Search engines and security: every response carries the noindex header and
 * the security headers, every page carries the noindex meta tag, the privacy
 * notice is public, and only a short, known list of API routes answers without
 * signing in.
 *
 * robots.txt is deliberately not relied on: Cloudflare rewrites it for the
 * whole zone, and a crawler must be able to fetch a page to see its noindex.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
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

describe("the noindex meta tag", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f)) files.push(p);
    }
  };
  walk("src/app");

  it("is set for every page by the root layout", () => {
    expect(readFileSync("src/app/layout.tsx", "utf8")).toMatch(/robots: \{ index: false, follow: false \}/);
  });

  it("is never turned off by a page or layout", () => {
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      const overrides = [...src.matchAll(/robots:\s*(\{[^}]*\}|"[^"]*"|'[^']*')/g)].map((m) => m[1]);
      for (const o of overrides) expect({ file: f, robots: o }).toEqual({ file: f, robots: expect.stringMatching(/index: false|noindex/) });
      expect({ file: f, indexTrue: /index:\s*true/.test(src) }).toEqual({ file: f, indexTrue: false });
    }
  });
});

describe("the privacy notice", () => {
  const page = readFileSync("src/app/privacy/page.tsx", "utf8");

  it("is reachable without signing in", () => {
    // The proxy sends signed-out visitors to sign-in only on the paths it matches ("/" matches only itself).
    const guarded = proxyConfig.matcher.filter((m) => m !== "/").map((m) => m.replace("/:path*", ""));
    for (const p of ["/privacy"]) expect(guarded.some((g) => p.startsWith(g))).toBe(false);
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
  // widget/feed takes a widget key instead of a session (tests/widget.test.ts).
  // widget/feed and arrive take a personal key instead of a sign-in.
  const PUBLIC = ["arrive", "auth/login", "auth/logout", "health", "pair/claim", "widget/feed"];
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
