"use client";

import { useEffect, useState } from "react";
import type { WeatherResponse } from "@/shared/weather";

const REFRESH_MS = 10 * 60_000;

/**
 * Weather for the home location, refreshed every 10 minutes, when the screen
 * comes back into view, and when the network returns. Keeps the last reading
 * if a refresh fails; `stale` is then set by the server or by age.
 */
export function useWeather(locationKey: string | null): WeatherResponse | null {
  const [data, setData] = useState<WeatherResponse | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/weather", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as WeatherResponse;
        if (alive) setData(body);
      } catch {
        // Offline: keep what we have.
      }
    };
    void load();
    const timer = setInterval(load, REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", load);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", load);
    };
  }, [locationKey]);
  return data;
}
