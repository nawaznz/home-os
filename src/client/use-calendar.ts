"use client";

import { useCallback, useEffect, useState } from "react";
import type { EventsResponse } from "@/shared/calendar";

const REFRESH_MS = 60_000;
const CACHE_KEY = "hos.calendar";
/** Fired by the sync provider when the server says something changed (calendars included). */
export const REMOTE_EVENT = "hos:remote";

type Cached = { range: string; data: EventsResponse };

function readCache(range: string): EventsResponse | null {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as Cached | null;
    return c && c.range === range ? c.data : null;
  } catch {
    return null;
  }
}

/**
 * The household's merged calendar from `from` to `to` (Auckland dates), kept
 * on this device so it opens without signal. Refreshed every minute, when the
 * screen comes back into view, when the network returns, and when the server
 * announces a change. In guest mode the server sends nothing and the copy here
 * is cleared too.
 */
export function useCalendar(from: string | null, to: string | null) {
  const range = from && to ? `${from}..${to}` : null;
  const [data, setData] = useState<EventsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!range) return;
    let alive = true;
    const cached = readCache(range);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show the offline copy straight away
    if (cached) setData(cached);
    const load = async () => {
      try {
        const [f, t] = range.split("..");
        const res = await fetch(`/api/calendar/events?from=${f}&to=${t}`, { cache: "no-store" });
        if (!res.ok) {
          if (alive) setFailed(true);
          return;
        }
        const body = (await res.json()) as EventsResponse;
        if (!alive) return;
        setData(body);
        setFailed(false);
        if (body.hidden) localStorage.removeItem(CACHE_KEY);
        else localStorage.setItem(CACHE_KEY, JSON.stringify({ range, data: body } satisfies Cached));
      } catch {
        if (alive) setFailed(true);
      }
    };
    void load();
    const timer = setInterval(load, REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", load);
    window.addEventListener(REMOTE_EVENT, load);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", load);
      window.removeEventListener(REMOTE_EVENT, load);
    };
  }, [range, tick]);

  return { data: range ? data : null, failed, refresh };
}
