"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { missingFrom, type Usual, type UsualResponse } from "@/shared/shopping";
import { newId } from "./ids";
import { findOnList } from "./lists";
import { useSync } from "./sync/react";
import { REMOTE_EVENT } from "./use-calendar";

const REFRESH_MS = 5 * 60_000;
/** After a tick, wait for it to reach the server before asking again. */
const AFTER_TICK_MS = 2_500;

/**
 * What the household usually buys around the coming shop and has not put on
 * the list, from /api/groceries/usual, with the three things to do about each.
 * Looked up again when something is ticked, when the other adult chooses
 * something, and every few minutes. Off (and empty) in guest mode.
 */
export function useUsual(enabled = true) {
  const { view, mutate } = useSync();
  const [data, setData] = useState<UsualResponse | null>(null);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const groceries = Object.values(view.groceries).filter((g) => g.deletedAt === null);
  const ticked = groceries.filter((g) => g.checked).map((g) => g.id).sort().join();

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/groceries/usual", { cache: "no-store" });
      if (!res.ok) return;
      setData((await res.json()) as UsualResponse);
      setGone(new Set());
    } catch {
      // Offline: keep what is shown.
    }
  }, []);

  // Again once a tick has been saved: it is a purchase. (Opening is covered below.)
  const lastTicked = useRef(ticked);
  useEffect(() => {
    if (!enabled || lastTicked.current === ticked) return;
    const t = setTimeout(() => {
      lastTicked.current = ticked;
      void load();
    }, AFTER_TICK_MS);
    return () => clearTimeout(t);
  }, [enabled, load, ticked]);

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
    };
  }, [enabled, load]);

  const open = groceries.filter((g) => !g.checked).map((g) => g.name);
  const usual = enabled && data ? missingFrom(data.usual, open).filter((u) => !gone.has(u.key)) : [];

  /** One tap: back on the list. An item still in the trolley from last time is unticked instead of doubled. */
  const add = (u: Usual) => {
    const existing = findOnList(view, u.name);
    if (existing?.checked) mutate({ type: "grocery.check", itemId: existing.id, checked: false });
    else if (!existing) mutate({ type: "grocery.add", itemId: newId(), name: u.name });
  };
  /** Returns false if it couldn't be saved (offline), and the item comes back. */
  const choose = async (action: "skip" | "stop" | "resume", item: { key: string; name: string }): Promise<boolean> => {
    if (action !== "resume") setGone((s) => new Set(s).add(item.key));
    try {
      const res = await fetch("/api/groceries/usual", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, name: item.name }),
      });
      if (!res.ok) throw new Error(String(res.status));
      await load();
      return true;
    } catch {
      setGone((s) => new Set([...s].filter((k) => k !== item.key)));
      return false;
    }
  };
  return { usual, open: open.length, shopped: data?.shopped ?? false, loaded: enabled && data !== null && !data.hidden, data, add, choose, reload: load };
}
