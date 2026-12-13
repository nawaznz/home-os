/**
 * When the server keeps refusing a device's changes (an error answer, not a
 * lost connection), the device stops retrying after a few tries, keeps the
 * changes and says so, and "Try again" or "Discard" clears it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FAIL_LIMIT, SyncEngine } from "@/client/sync/engine";
import { memoryStore } from "@/client/sync/storage";
import { describeIssues, logRejected } from "@/server/log";
import { pushSchema } from "@/shared/sync/mutations";

const MILK = { type: "grocery.add", itemId: "11111111-1111-4111-8111-111111111111", name: "Milk" } as const;

/** A fake server whose push answer can be changed mid-test; counts the pushes it receives. */
function fakeServer(pushStatus: number) {
  const server = { pushStatus, pushes: 0, version: 0 };
  const http = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.startsWith("/api/sync") && init?.method === "POST") {
      server.pushes++;
      if (server.pushStatus !== 200) return Response.json({ error: "x" }, { status: server.pushStatus });
      server.version++;
      return Response.json({ version: server.version });
    }
    if (path.startsWith("/api/me")) return Response.json({ kind: "user", userId: "u", householdId: "h", name: "x", members: [] });
    return Response.json({ version: server.version, full: true, groceries: [], tasks: [], suggestions: [], history: [] });
  }) as typeof fetch;
  return { server, http };
}

const settle = () => new Promise((r) => setTimeout(r, 150));

describe("changes the server keeps refusing", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([500, 503, 422, 400])("stop retrying after %i answers in a row, keep the changes and say so", async (status) => {
    const { server, http } = fakeServer(status);
    const store = memoryStore();
    const engine = new SyncEngine(store, http, Date.now, { isOutdated: async () => false, retryMs: 5 });
    await engine.start();
    engine.mutate(MILK);
    await settle();
    await engine.saved();

    expect(server.pushes).toBe(FAIL_LIMIT);
    expect(engine.status.failed).toBe(true);
    expect(engine.status.online).toBe(true); // refused, not offline
    expect(engine.status.unsent).toBe(1);
    expect((await store.load())!.pending).toHaveLength(1);

    // No silent retries after that.
    await settle();
    expect(server.pushes).toBe(FAIL_LIMIT);
  });

  it("send when the person taps Try again and the server accepts", async () => {
    const { server, http } = fakeServer(500);
    const engine = new SyncEngine(memoryStore(), http, Date.now, { isOutdated: async () => false, retryMs: 5 });
    await engine.start();
    engine.mutate(MILK);
    await settle();
    expect(engine.status.failed).toBe(true);

    server.pushStatus = 200;
    engine.retryNow();
    expect(engine.status.failed).toBe(false);
    await settle();
    expect(engine.status.failed).toBe(false);
    expect(engine.status.unsent).toBe(0);
  });

  it("try the full few times again after Try again, then stop once more", async () => {
    const { server, http } = fakeServer(500);
    const engine = new SyncEngine(memoryStore(), http, Date.now, { isOutdated: async () => false, retryMs: 5 });
    await engine.start();
    engine.mutate(MILK);
    await settle();
    engine.retryNow();
    await settle();
    expect(server.pushes).toBe(FAIL_LIMIT * 2);
    expect(engine.status.failed).toBe(true);
  });

  it("go away when the person discards them", async () => {
    const { http } = fakeServer(500);
    const store = memoryStore();
    const engine = new SyncEngine(store, http, Date.now, { isOutdated: async () => false, retryMs: 5 });
    await engine.start();
    engine.mutate(MILK);
    await settle();
    engine.discardUnsent();
    await engine.saved();
    expect(engine.status.failed).toBe(false);
    expect(engine.status.unsent).toBe(0);
    expect(Object.keys(engine.view.groceries)).toHaveLength(0);
    expect((await store.load())!.pending).toHaveLength(0);
  });

  it("do not count a lost connection as a refusal", async () => {
    const { http: answer } = fakeServer(200);
    let offline = true;
    let tries = 0;
    const http = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (offline && init?.method === "POST") {
        tries++;
        throw new TypeError("Failed to fetch");
      }
      return answer(input, init);
    }) as typeof fetch;
    const engine = new SyncEngine(memoryStore(), http, Date.now, { isOutdated: async () => false, retryMs: 5 });
    await engine.start();
    engine.mutate(MILK);
    await new Promise((r) => setTimeout(r, 300));
    expect(tries).toBeGreaterThan(FAIL_LIMIT);
    expect(engine.status.failed).toBe(false);
    offline = false;
    engine.setOnline(true);
    await settle();
    expect(engine.status.unsent).toBe(0);
  });
});

describe("the server's log of refused changes", () => {
  it("names the error type and the fields, never what was sent", () => {
    const secret = "Nana's birthday present";
    const parsed = pushSchema.safeParse({ mutations: [{ type: "grocery.add", itemId: secret, name: 42 }] });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const text = describeIssues(parsed.error.issues);
    expect(text).toMatch(/^\d+ issue\(s\): /);
    expect(text).not.toContain(secret);
    expect(text).not.toContain("Nana");

    // A record key (which can be household text) is never written out.
    expect(describeIssues([{ code: "invalid_type", path: ["mutations", 0, "value", "Nana's present"] }])).toBe(
      "1 issue(s): invalid_type@mutations.#.value.*",
    );

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    logRejected(400, "bad_mutations", text);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^sync push rejected: 400 bad_mutations \(/));
    expect(log.mock.calls[0][0]).not.toContain(secret);
  });
});
