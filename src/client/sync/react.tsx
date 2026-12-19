"use client";

import { createContext, use, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { MutationInput } from "@/shared/sync/mutations";
import { emptyState } from "@/shared/sync/types";
import type { Renewal } from "@/shared/renewals";
import type { Trip } from "@/shared/trips";

/** One stable empty state for before the engine starts. */
const EMPTY = emptyState();
import { GUEST_OFF } from "@/shared/guest";
import { IDLE_STATUS, SyncEngine } from "./engine";
import { indexedDbStore } from "./storage";
import { fetchServerBuild, isOtherBuild, reloadWhenSafe } from "../version";

/** Asks the server which build it runs; if it is not this page's, reload soon. */
async function checkBuild(): Promise<boolean> {
  const outdated = isOtherBuild(await fetchServerBuild());
  if (outdated) reloadWhenSafe();
  return outdated;
}

const EngineContext = createContext<SyncEngine | null>(null);

const POLL_MS = 60_000;

/**
 * Owns the device's sync engine: loads the offline copy, listens for live
 * changes, and catches up whenever the app comes back to the front or the
 * network returns. iOS closes connections in the background, so returning to
 * the app always pulls.
 */
export function SyncProvider({ children, signInPath }: { children: ReactNode; signInPath: string }) {
  const [engine] = useState(() => (typeof window === "undefined" ? null : new SyncEngine(indexedDbStore(), undefined, undefined, { isOutdated: checkBuild })));

  useEffect(() => {
    if (!engine) return;
    void engine.start();

    let source: EventSource | null = null;
    let reopenTimer: ReturnType<typeof setTimeout> | null = null;
    const open = () => {
      source?.close();
      source = new EventSource("/api/stream");
      source.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data) as { version: number; build?: string };
          if (isOtherBuild(msg.build)) reloadWhenSafe();
          engine.onRemoteVersion(msg.version);
          engine.setOnline(true);
          // Calendars aren't in the sync engine; tell their hook to look again.
          if (msg.version === -1) window.dispatchEvent(new Event("hos:remote"));
        } catch {
          // Ignore a malformed message.
        }
      };
      source.onerror = () => {
        // The browser retries by itself unless the server refused; then retry ourselves.
        if (source?.readyState === EventSource.CLOSED && !reopenTimer) {
          reopenTimer = setTimeout(() => {
            reopenTimer = null;
            open();
          }, 10_000);
        }
      };
    };
    open();

    const catchUp = () => {
      if (document.visibilityState !== "visible") return;
      if (!source || source.readyState === EventSource.CLOSED) open();
      void checkBuild();
      void engine.pull();
    };
    const online = () => {
      engine.setOnline(true);
      catchUp();
    };
    const offline = () => engine.setOnline(false);
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    window.addEventListener("pageshow", catchUp);
    const poll = setInterval(() => void engine.pull(), POLL_MS);

    return () => {
      source?.close();
      if (reopenTimer) clearTimeout(reopenTimer);
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      window.removeEventListener("pageshow", catchUp);
      clearInterval(poll);
    };
  }, [engine]);

  const signedOut = useSyncExternalStore(
    engine?.subscribe ?? noopSubscribe,
    () => engine?.status.signedOut ?? false,
    () => false,
  );
  useEffect(() => {
    if (signedOut) window.location.replace(signInPath);
  }, [signedOut, signInPath]);

  return <EngineContext value={engine}>{children}</EngineContext>;
}

const noopSubscribe = () => () => {};
const emptySet: ReadonlySet<string> = new Set();
const noTrips: Trip[] = [];
const noRenewals: Renewal[] = [];

/** The device's current view of the household, re-rendering on every change. */
export function useSync() {
  const engine = use(EngineContext);
  useSyncExternalStore(
    engine?.subscribe ?? noopSubscribe,
    () => engine?.tick ?? 0,
    () => 0,
  );
  return {
    engine,
    view: engine?.view ?? EMPTY,
    history: engine?.history ?? {},
    viewer: engine?.viewer ?? null,
    guest: engine?.guest ?? GUEST_OFF,
    trips: engine?.trips ?? noTrips,
    renewals: engine?.renewals ?? noRenewals,
    unsentIds: engine?.unsentIds ?? emptySet,
    status: engine?.status ?? IDLE_STATUS,
    mutate: (input: MutationInput) => engine?.mutate(input),
  };
}
