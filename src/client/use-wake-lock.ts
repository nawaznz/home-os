"use client";

import { useEffect, useState } from "react";
import { keepScreenOn, type WakeEnv, type WakeStatus } from "./wake-lock";

/**
 * Keeps the screen on while `enabled` (see wake-lock.ts) and returns whether
 * the lock is held, so the dashboard can show "Screen may sleep" when it is not.
 */
export function useWakeLock(enabled: boolean): WakeStatus {
  const [status, setStatus] = useState<WakeStatus>("asking");
  useEffect(() => {
    if (!enabled) return;
    const env: WakeEnv = {
      wakeLock: "wakeLock" in navigator ? (navigator.wakeLock as WakeEnv["wakeLock"]) : undefined,
      doc: document,
      win: window,
      setInterval: (fn, ms) => window.setInterval(fn, ms),
      clearInterval: (id) => window.clearInterval(id as number),
    };
    return keepScreenOn(env, setStatus);
  }, [enabled]);
  return status;
}
