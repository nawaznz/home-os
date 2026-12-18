"use client";

import { useEffect, useRef, useState } from "react";
import { isActive, REFRESH_EVERY_MS, type Trip } from "@/shared/trips";
import type { NoEta, RecalcResult, StartResult } from "@/server/trips";
import { useSync } from "./sync/react";

/**
 * "On my way home" on a phone: the adult's own trip, the other adult's, and
 * the actions. Starting, carrying on and running late read the phone's
 * position once (a rough fix is enough, and a recent one is fine), send it
 * for the drive time, and forget it. If location is refused or slow, the trip
 * goes on without an arrival time.
 *
 * While a trip is out, opening the app (or coming back to it) refreshes the
 * arrival time quietly, but only if location is already allowed, so it never
 * asks; the server does it at most every few minutes and never while stopped.
 * Not when "Home yet?" opened the app: then the card asks instead.
 */

export type { NoEta };
export type TripBusy = "start" | "home" | "cancel" | "stop" | "resume" | "late" | null;

export function readPositionOnce(timeoutMs = 8_000): Promise<{ lat: number; lon: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    const giveUp = setTimeout(() => resolve(null), timeoutMs + 500);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(giveUp);
        resolve({ lat: p.coords.latitude, lon: p.coords.longitude });
      },
      () => {
        clearTimeout(giveUp);
        resolve(null);
      },
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 2 * 60_000 },
    );
  });
}

/** Whether location is already allowed, so reading it won't ask. False when the browser can't say. */
async function locationAllowed(): Promise<boolean> {
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
    return status?.state === "granted";
  } catch {
    return false;
  }
}

async function send(body: object): Promise<Response | null> {
  try {
    return await fetch("/api/trips", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    return null;
  }
}

export function useTrip(now: number) {
  const { trips, viewer, engine } = useSync();
  const me = viewer?.kind === "user" ? viewer.userId : null;
  const [busy, setBusy] = useState<TripBusy>(null);
  const [error, setError] = useState<string | null>(null);
  const [noEta, setNoEta] = useState<NoEta>(null);

  const mine = trips.find((t) => t.userId === me && isActive(t, now)) ?? null;
  const others = trips.filter((t) => t.userId !== me && isActive(t, now));

  async function act(kind: Exclude<TripBusy, null>, withPosition: boolean) {
    if (busy) return;
    setBusy(kind);
    setError(null);
    const position = withPosition ? await readPositionOnce() : undefined;
    const res = await send({ action: kind, ...(withPosition ? { position } : {}) });
    setBusy(null);
    if (!res?.ok && res?.status !== 409) {
      setError(
        res?.status === 429
          ? "That's a lot of changes this hour. Try again later."
          : kind === "start"
            ? "Couldn't start the trip. Check your connection and try again."
            : "Couldn't reach Home OS. Try again in a moment.",
      );
      return;
    }
    if (res.ok && withPosition) setNoEta(((await res.json()) as StartResult | RecalcResult).noEta);
    else setNoEta(null);
    void engine?.pull();
  }

  // The app opened, or came back to the front, during a trip on the road: a quiet new arrival time.
  const tripId = mine && mine.stoppedAt === null ? mine.id : null;
  // Opened from "Home yet?" (/?trip=…): no quiet refresh, so the card can ask.
  const lastRefresh = useRef(0);
  useEffect(() => {
    if (/[?&]trip=/.test(window.location.search)) lastRefresh.current = Date.now();
  }, []);
  useEffect(() => {
    if (!tripId) return;
    const refresh = async () => {
      if (document.visibilityState !== "visible" || Date.now() - lastRefresh.current < REFRESH_EVERY_MS) return;
      lastRefresh.current = Date.now();
      if (!(await locationAllowed())) return;
      const position = await readPositionOnce();
      if (!position) return;
      const res = await send({ action: "refresh", position });
      if (res?.ok) void engine?.pull();
    };
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [tripId, engine]);

  return {
    mine,
    others,
    busy,
    error,
    noEta,
    start: () => act("start", true),
    home: () => act("home", false),
    cancel: () => act("cancel", false),
    stop: () => act("stop", false),
    resume: () => act("resume", true),
    late: () => act("late", true),
  } as {
    mine: Trip | null;
    others: Trip[];
    busy: TripBusy;
    error: string | null;
    noEta: NoEta;
    start: () => Promise<void>;
    home: () => Promise<void>;
    cancel: () => Promise<void>;
    stop: () => Promise<void>;
    resume: () => Promise<void>;
    late: () => Promise<void>;
  };
}
