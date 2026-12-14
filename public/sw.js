/*
 * Home OS service worker. Lets the installed app open with no signal.
 *
 * - Pages: network first; if offline, the last copy of that page (or of the home page).
 * - Built files under /_next/static: cache first. Their names change with every build.
 * - Icons and the manifest: cache, refreshed in the background.
 * - /api: never cached. List data lives in IndexedDB, managed by the app.
 */

const PAGES = "pages-v1";
const STATIC = "static-v1";
const KEEP = [PAGES, STATIC];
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
 * Push: "On my way home" from the other adult. The server sends
 * { title, body, url, tag }. iOS requires every push to show a notification.
 */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Home OS", body: event.data ? event.data.text() : "" };
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Home OS";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : "",
      tag: typeof data.tag === "string" ? data.tag : undefined,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/" },
    }),
  );
});

/** Tapping the notification opens the app, or brings an open one to the front. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of open) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          await client.focus();
          if ("navigate" in client) await client.navigate(url).catch(() => {});
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
