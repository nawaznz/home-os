"use client";

import { createContext, use, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { MutationInput } from "@/shared/sync/mutations";
import { SyncEngine } from "./engine";
import { indexedDbStore } from "./storage";

const EngineContext = createContext<SyncEngine | null>(null);

const POLL_MS = 60_000;

/**
 * Owns the device's sync engine: loads the offline copy, listens for live
 * changes, and catches up whenever the app comes back to the front or the
 * network returns. iOS closes connections in the background, so returning to
 * the app always pulls.
 */
export function SyncProvider({ children, signInPath }: { children: ReactNode; signInPath: string }) {
  const [engine] = useState(() => (typeof window === "undefined" ? null : new SyncEngine(indexedDbStore())));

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
          engine.onRemoteVersion((JSON.parse(e.data) as { version: number }).version);
          engine.setOnline(true);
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
    view: engine?.view ?? { groceries: {}, tasks: {}, suggestions: {} },
    history: engine?.history ?? {},
    viewer: engine?.viewer ?? null,
    status: engine?.status ?? { ready: false, online: true, unsent: 0, signedOut: false },
    mutate: (input: MutationInput) => engine?.mutate(input),
  };
}
