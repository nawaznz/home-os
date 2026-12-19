/*
 * Home OS service worker. Lets the installed app open with no signal.
 *
 * - Pages: network first; if offline, the last copy of that page (or of the home page).
 * - Built files under /_next/static: cache first. Their names change with every build.
 * - Icons and the manifest: cache, refreshed in the background.
 * - /api: never cached. List data lives in IndexedDB, managed by the app.
 * - Songs: the kitchen screen keeps its own copies in "songs-v1" (src/client/song-cache.ts).
 *   This worker never serves from it, but keeps it when it updates.
 */

const PAGES = "pages-v1";
const STATIC = "static-v1";
const SONGS = "songs-v1";
const KEEP = [PAGES, STATIC, SONGS];
const STATIC_LIMIT = 300;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (!KEEP.includes(key)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

/** The page sends the built files it loaded before this worker was in control. */
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "cache-assets" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC);
      for (const url of data.urls) {
        const u = new URL(url, self.location.origin);
        if (u.origin !== self.location.origin || !u.pathname.startsWith("/_next/static/")) continue;
        if (await cache.match(u.href)) continue;
        try {
          const res = await fetch(u.href);
          if (res.ok) await cache.put(u.href, res);
        } catch {
          // Offline; try again next launch.
        }
      }
      await trim(cache, STATIC_LIMIT);
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    event.respondWith(page(req, url));
  } else if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(req));
  } else if (
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname.startsWith("/apple-icon") ||
    url.pathname.startsWith("/icon")
  ) {
    event.respondWith(staleWhileRevalidate(req));
  }
});

async function page(req, url) {
  const cache = await caches.open(PAGES);
  try {
    const res = await fetch(req);
    // Keep only real pages, not a redirect to sign-in.
    if (res.ok && !res.redirected) await cache.put(url.pathname, res.clone());
    return res;
  } catch {
    const cached = (await cache.match(url.pathname)) || (await cache.match("/"));
    if (cached) return cached;
    return new Response("<h1>Offline</h1><p>Open Home OS again when you have a signal.</p>", {
      headers: { "content-type": "text/html; charset=utf-8" },
      status: 503,
    });
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(req, res.clone());
    trim(cache, STATIC_LIMIT);
  }
  return res;
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(req);
  const fresh = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit || fresh;
}

async function trim(cache, limit) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - limit; i++) await cache.delete(keys[i]);
}

/*
 * Push: "On my way home" from the other adult, "Home yet?" for your own trip,
 * and the reminders. The server sends { title, body, url, tag, actions? }.
 * iOS requires every push to show a notification. Buttons (actions) show
 * where the platform has them (Android Chrome); elsewhere a tap opens `url`.
 */
const TRIP_ACTIONS = ["home", "late", "stopped"];

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Home OS", body: event.data ? event.data.text() : "" };
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Home OS";
  const actions = Array.isArray(data.actions)
    ? data.actions
        .filter((a) => a && TRIP_ACTIONS.includes(a.action) && typeof a.title === "string")
        .map((a) => ({ action: a.action, title: a.title.slice(0, 40) }))
    : [];
  const max = (self.Notification && self.Notification.maxActions) || 0;
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : "",
      tag: typeof data.tag === "string" ? data.tag : undefined,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/" },
      ...(actions.length && max > 0 ? { actions: actions.slice(0, max) } : {}),
    }),
  );
});

/** Opens the app at `url`, or brings an open one to the front there. */
async function openApp(url) {
  const href = new URL(url, self.location.origin).href;
  const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of open) {
    if (new URL(client.url).origin === self.location.origin && "focus" in client) {
      await client.focus();
      if ("navigate" in client) await client.navigate(href).catch(() => {});
      return;
    }
  }
  await self.clients.openWindow(href);
}

/** "I'm home" or "Stopped on the way" from "Home yet?", sent without opening the app. */
async function tripAction(action) {
  try {
    const res = await fetch("/api/trips", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    return res.ok || res.status === 409;
  } catch {
    return false;
  }
}

/**
 * A tap on the notification opens the app at its address. On "Home yet?":
 * I'm home and Stopped on the way are sent straight away (the app opens on
 * the trip card if that fails); Running late opens the app, which reads a
 * fresh position for the new arrival time.
 */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  const action = event.action;
  event.waitUntil(
    (async () => {
      if (action === "home" || action === "stopped") {
        if (await tripAction(action === "home" ? "home" : "stop")) return;
        return openApp("/?trip=check");
      }
      if (action === "late") return openApp("/?trip=late");
      return openApp(url);
    })(),
  );
});
