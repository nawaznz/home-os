"use client";

import { useState } from "react";
import { isDriving, type Trip } from "@/shared/trips";
import type { StartResult } from "@/server/trips";
import { useSync } from "./sync/react";

/**
 * "On my way home" on a phone: the adult's own trip, the other adult's, and
 * the actions. Starting reads the phone's position once (a rough fix is
 * enough, and a recent one is fine), sends it for the drive time, and
 * forgets it. If location is refused or slow, the trip starts without an
 * arrival time.
 */

export type NoEta = StartResult["noEta"];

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

export function useTrip(now: number) {
  const { trips, viewer, engine } = useSync();
  const me = viewer?.kind === "user" ? viewer.userId : null;
  const [busy, setBusy] = useState<"start" | "home" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noEta, setNoEta] = useState<NoEta>(null);

  const mine = trips.find((t) => t.userId === me && isDriving(t, now)) ?? null;
  const others = trips.filter((t) => t.userId !== me && isDriving(t, now));

  async function send(body: object): Promise<Response | null> {
    try {
      return await fetch("/api/trips", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      return null;
    }
  }

  async function start() {
    if (busy) return;
    setBusy("start");
    setError(null);
    const position = await readPositionOnce();
    const res = await send({ action: "start", position });
    setBusy(null);
    if (!res?.ok) {
      setError(
        res?.status === 429 ? "That's a lot of trips this hour. Try again later." : "Couldn't start the trip. Check your connection and try again.",
      );
      return;
    }
    const result = (await res.json()) as StartResult;
    setNoEta(result.noEta);
    void engine?.pull();
  }

  async function end(how: "home" | "cancel") {
    if (busy) return;
    setBusy(how);
    setError(null);
    const res = await send({ action: how });
    setBusy(null);
    if (!res?.ok && res?.status !== 409) {
      setError("Couldn't reach Home OS. Try again in a moment.");
      return;
    }
    setNoEta(null);
    void engine?.pull();
  }

  return { mine, others, busy, error, noEta, start, home: () => end("home"), cancel: () => end("cancel") } as {
    mine: Trip | null;
    others: Trip[];
    busy: typeof busy;
    error: string | null;
    noEta: NoEta;
    start: () => Promise<void>;
    home: () => Promise<void>;
    cancel: () => Promise<void>;
  };
}
