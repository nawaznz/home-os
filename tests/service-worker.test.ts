/**
 * Runs the real public/sw.js in a sandbox with a fake cache and network, to
 * prove a new deploy always reaches an installed app that is online, and that
 * the app still opens offline.
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isOtherBuild } from "@/client/version";
import { SyncEngine } from "@/client/sync/engine";
import { memoryStore } from "@/client/sync/storage";

const ORIGIN = "https://home.example";
const source = readFileSync("public/sw.js", "utf8");

type FakeRequest = { url: string; method: string; mode: string };
type Handler = (event: Record<string, unknown>) => void;

function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: string | FakeRequest) => new URL(typeof r === "string" ? r : r.url, ORIGIN).href;
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return {
      match: async (r: string | FakeRequest) => m.get(key(r))?.clone(),
      put: async (r: string | FakeRequest, res: Response) => void m.set(key(r), res),
      keys: async () => [...m.keys()].map((url) => ({ url })),
      delete: async (r: string | { url: string }) => m.delete(key(typeof r === "string" ? r : r.url)),
    };
  };
  return {
    stores,
    api: {
      open,
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    },
  };
}

let handlers: Record<string, Handler>;
let network: { online: boolean; html: string; redirect: boolean };
let caches: ReturnType<typeof fakeCaches>;
let skipWaiting: ReturnType<typeof vi.fn>;
let claim: ReturnType<typeof vi.fn>;

beforeEach(() => {
  handlers = {};
  network = { online: true, html: "<html>build A</html>", redirect: false };
  caches = fakeCaches();
  skipWaiting = vi.fn(async () => {});
  claim = vi.fn(async () => {});
  const fetchImpl = async (req: FakeRequest | string) => {
    if (!network.online) throw new TypeError("Failed to fetch");
    const url = typeof req === "string" ? req : req.url;
    const res = new Response(url.includes("/_next/static/") ? `js for ${url}` : network.html, {
      status: 200,
      headers: { "content-type": "text/html" },
    });
    if (network.redirect) Object.defineProperty(res, "redirected", { value: true });
    return res;
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Handler) => (handlers[type] = fn),
    skipWaiting,
    clients: { claim },
  };
  vm.runInNewContext(source, { self, caches: caches.api, fetch: fetchImpl, Response, URL, console, setTimeout });
});

async function dispatchFetch(path: string, mode = "no-cors"): Promise<Response | undefined> {
  let responded: Promise<Response> | undefined;
  handlers.fetch({
    request: { url: ORIGIN + path, method: "GET", mode },
    respondWith: (p: Promise<Response>) => (responded = p),
  });
  return responded;
}

async function lifecycle(type: "install" | "activate") {
  const waits: Promise<unknown>[] = [];
  handlers[type]({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
  await Promise.all(waits);
}

describe("service worker updates", () => {
  it("a new worker takes over at once instead of waiting for every tab to close", async () => {
    await lifecycle("install");
    expect(skipWaiting).toHaveBeenCalled();
    await lifecycle("activate");
    expect(claim).toHaveBeenCalled();
  });

  it("activating removes caches from older workers", async () => {
    await caches.api.open("pages-v0");
    await caches.api.open("static-v0");
    await lifecycle("activate");
    expect(await caches.api.keys()).toEqual([]);
  });

  it("pages come from the network when online, so a new deploy is picked up on the next open", async () => {
    expect(await (await dispatchFetch("/", "navigate"))!.text()).toBe("<html>build A</html>");
    network.html = "<html>build B</html>";
    // A copy of build A is cached, but the network answer wins.
    expect(await (await dispatchFetch("/", "navigate"))!.text()).toBe("<html>build B</html>");
  });

  it("offline, the last page fetched is shown, and any page falls back to the home page", async () => {
    await dispatchFetch("/", "navigate");
    network.online = false;
    expect(await (await dispatchFetch("/", "navigate"))!.text()).toBe("<html>build A</html>");
    expect(await (await dispatchFetch("/settings", "navigate"))!.text()).toBe("<html>build A</html>");
  });

  it("does not keep a redirect to sign-in as the offline copy", async () => {
    network.redirect = true;
    await dispatchFetch("/", "navigate");
    network.online = false;
    const res = await dispatchFetch("/", "navigate");
    expect(res!.status).toBe(503);
  });

  it("never caches the API", async () => {
    expect(await dispatchFetch("/api/sync?since=0")).toBeUndefined();
    expect(await dispatchFetch("/api/health")).toBeUndefined();
  });

  it("built files are cached by their unique names, so a new build never gets an old file", async () => {
    const a = await (await dispatchFetch("/_next/static/chunks/app-abc123.js"))!.text();
    network.online = false;
    expect(await (await dispatchFetch("/_next/static/chunks/app-abc123.js"))!.text()).toBe(a);
  });
});

describe("pages from an older build", () => {
  it("notice the server is on another build", () => {
    expect(isOtherBuild("b2", "b1")).toBe(true);
    expect(isOtherBuild("b1", "b1")).toBe(false);
    expect(isOtherBuild(null, "b1")).toBe(false);
    expect(isOtherBuild("", "b1")).toBe(false);
  });

  it("keep their unsent changes when the server refuses them, for the new build to send", async () => {
    const http = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.startsWith("/api/sync") && init?.method === "POST") return new Response("{}", { status: 400 });
      if (path.startsWith("/api/me")) return Response.json({ kind: "user", userId: "u", householdId: "h", name: "x", members: [] });
      return Response.json({ version: 0, full: true, groceries: [], tasks: [], suggestions: [], history: [] });
    }) as typeof fetch;
    const store = memoryStore();
    const engine = new SyncEngine(store, http, Date.now, { isOutdated: async () => true });
    await engine.start();
    engine.mutate({ type: "grocery.add", itemId: "11111111-1111-4111-8111-111111111111", name: "Milk" });
    await new Promise((r) => setTimeout(r, 50));
    await engine.saved();
    expect(engine.status.unsent).toBe(1);
    expect((await store.load())!.pending).toHaveLength(1);
  });
});
