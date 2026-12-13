"use client";

import { useSyncExternalStore } from "react";

/**
 * The current time to the second, for the kitchen screen's clock and
 * countdowns. The server snapshot is 0; the real time fills in on the device.
 */
export function useClock(everyMs = 1000) {
  return useSyncExternalStore(
    (onChange) => {
      const t = setInterval(onChange, everyMs);
      return () => clearInterval(t);
    },
    () => Math.floor(Date.now() / everyMs) * everyMs,
    () => 0,
  );
}
