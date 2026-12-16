"use client";

import { useCallback, useEffect, useState } from "react";
import type { Vote, WeekendResponse } from "@/shared/weekend";
import { REMOTE_EVENT } from "./use-calendar";

const REFRESH_MS = 5 * 60_000;

export type AddResult = "added" | "no_calendar" | "failed";

/** This weekend's events from /api/weekend, with adding one to the family calendar and (on a phone) a thumb on one. */
export function useWeekend(enabled: boolean) {
  const [data, setData] = useState<WeekendResponse | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/weekend", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as WeekendResponse);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const run = () => void load();
    run();
    const timer = setInterval(run, REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && run();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", run);
    window.addEventListener(REMOTE_EVENT, run);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", run);
      window.removeEventListener(REMOTE_EVENT, run);
      // Nothing is kept once it is off, such as in guest mode.
      setData(null);
    };
  }, [enabled, load]);

  const send = (body: object) =>
    fetch("/api/weekend", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const add = async (id: string): Promise<AddResult> => {
    try {
      const res = await send({ action: "add", id });
      if (!res.ok) return ((await res.json()) as { error?: string }).error === "no_calendar" ? "no_calendar" : "failed";
      await load();
      return "added";
    } catch {
      return "failed";
    }
  };
  const vote = async (id: string, value: Vote): Promise<boolean> => {
    try {
      const ok = (await send({ action: "vote", id, vote: value })).ok;
      await load();
      return ok;
    } catch {
      return false;
    }
  };
  return { data: enabled ? data : null, failed, add, vote, reload: load };
}

export const ADD_TEXT: Record<Exclude<AddResult, "added">, string> = {
  no_calendar: "No family calendar is chosen yet. Pick one in Settings on a phone.",
  failed: "Couldn't add it. Try again in a minute.",
};
