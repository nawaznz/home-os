"use client";

import { useEffect, useState } from "react";
import type { Leave, LeaveResponse } from "@/shared/leave";
import { REMOTE_EVENT } from "./use-calendar";

const REFRESH_MS = 5 * 60_000;

/**
 * Leave now: drive times to the next events with a place, soonest first, from
 * /api/leave. Refreshed every five minutes (the server keeps each answer ten
 * minutes, so this costs little), when the screen comes back into view, when
 * the network returns and when the calendar changes. Not kept on the device:
 * a stale leave-by time is worse than none. Empty in guest mode.
 */
export function useLeave(enabled = true): Leave[] {
  const [leave, setLeave] = useState<Leave[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/leave", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as LeaveResponse;
        if (alive) setLeave(body.leave);
      } catch {
        // Offline: keep what is shown; it drops off once each event starts.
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
  }, [enabled]);
  return enabled ? leave : [];
}
