"use client";

import { useSyncExternalStore } from "react";

/**
 * The current time, refreshed every 15 seconds, to the minute. Pages are built
 * ahead of time with no clock, so the server snapshot is 0 and the real time
 * fills in on the device.
 */
export function useNow() {
  return useSyncExternalStore(subscribe, () => Math.floor(Date.now() / 60_000) * 60_000, () => 0);
}

function subscribe(onChange: () => void) {
  const t = setInterval(onChange, 15_000);
  return () => clearInterval(t);
}
