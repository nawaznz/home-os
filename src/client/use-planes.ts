"use client";

import { useEffect, useState } from "react";
import type { PlanesResponse } from "@/shared/planes";

/** How often the kitchen screen asks. The server reuses one reading for 20 seconds whoever asks. */
export const PLANES_POLL_MS = 20_000;

/**
 * Planes near home, asked for every 20 seconds while the screen is visible and
 * `active` (not at night, not in guest mode unless allowed). Stops asking when
 * hidden, so an idle tab costs nothing.
 */
export function usePlanes(active: boolean): PlanesResponse | null {
  const [data, setData] = useState<PlanesResponse | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/planes", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as PlanesResponse;
        if (alive) setData(body);
      } catch {
        // Offline: keep what we have until the next try.
      }
    };
    void load();
    const timer = setInterval(load, PLANES_POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active]);
  // When inactive, show nothing (a stale reading would come back when it reactivates; the next poll replaces it).
  return active ? data : null;
}
