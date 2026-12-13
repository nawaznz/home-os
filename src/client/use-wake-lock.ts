"use client";

import { useEffect } from "react";

/**
 * Asks the browser to keep the screen on (Screen Wake Lock, iPadOS 16.4 and
 * later). The lock is dropped whenever the page is hidden, so it is asked for
 * again each time the page is shown. Guided Access and Auto-Lock "Never" on the
 * iPad remain the main safeguard.
 */
export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const request = async () => {
      try {
        lock = await navigator.wakeLock.request("screen");
      } catch {
        // Refused (low battery, not visible): try again on the next visibility change.
      }
    };
    void request();
    const onVisible = () => document.visibilityState === "visible" && void request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
    };
  }, [enabled]);
}
