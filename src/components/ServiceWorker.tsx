"use client";

import { useEffect } from "react";

/** Registers the offline service worker and hands it the files this page already loaded. */
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(async () => {
        const ready = await navigator.serviceWorker.ready;
        const urls = performance
          .getEntriesByType("resource")
          .map((e) => e.name)
          .filter((u) => u.includes("/_next/static/"));
        ready.active?.postMessage({ type: "cache-assets", urls });
      })
      .catch((err) => console.error("service worker failed", err));
  }, []);
  return null;
}
