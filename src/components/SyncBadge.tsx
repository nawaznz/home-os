"use client";

import { useEffect, useState } from "react";
import { useSync } from "@/client/sync/react";
import { Icon } from "./Icon";
import ui from "./ui.module.css";
import styles from "./SyncBadge.module.css";

type Connection = "live" | "sending" | "offline" | "unreachable" | "failed";

/**
 * Live, sending, offline (no signal), unreachable (signal, but the server is not answering) or
 * failed (the server answered, but refused the changes several times; retries have stopped).
 */
function useConnection(): { state: Connection; unsent: number } {
  const { status } = useSync();
  if (status.failed) return { state: "failed", unsent: status.unsent };
  if (!status.online) {
    const phoneOnline = typeof navigator !== "undefined" && navigator.onLine;
    return { state: phoneOnline ? "unreachable" : "offline", unsent: status.unsent };
  }
  return { state: status.unsent > 0 ? "sending" : "live", unsent: status.unsent };
}

/** The small pill beside the screen title. */
export function SyncBadge() {
  const { state, unsent } = useConnection();
  if (state === "live") {
    return (
      <span className={styles.live} role="status">
        <span className={styles.dot} aria-hidden />
        Live
      </span>
    );
  }
  if (state === "sending") {
    return (
      <span className={styles.sending} role="status">
        <Icon name="sync" size={14} />
        Sending {unsent}
      </span>
    );
  }
  return (
    <span className={styles.offline} role="status">
      <Icon name={state === "failed" ? "error" : "cloud_off"} size={14} />
      {state === "failed" ? "Not saved" : state === "offline" ? "Offline" : "Can't connect"}
    </span>
  );
}

/** Changes waiting this long count as stale on the kitchen screen. */
const STALE_MS = 60_000;

/**
 * The kitchen screen's connection mark: nothing while all is well. It appears only when the
 * connection is lost, changes have been waiting over a minute, or the server refused them.
 */
export function DashboardSyncMark({ className, buttonClassName }: { className: string; buttonClassName: string }) {
  const { engine } = useSync();
  const { state } = useConnection();
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (state !== "sending") return;
    const timer = setTimeout(() => setStale(true), STALE_MS);
    return () => {
      clearTimeout(timer);
      setStale(false);
    };
  }, [state]);

  if (state === "failed") {
    return (
      <button className={buttonClassName} onClick={() => engine?.retryNow()}>
        <Icon name="error" size={16} />
        Couldn&apos;t save · tap to try again
      </button>
    );
  }
  if (state === "offline" || state === "unreachable") {
    return (
      <span className={className} role="status">
        <Icon name="cloud_off" size={16} />
        {state === "offline" ? "Offline" : "Can't connect"}
      </span>
    );
  }
  if (state === "sending" && stale) {
    return (
      <span className={className} role="status">
        <Icon name="sync" size={16} />
        Not up to date
      </span>
    );
  }
  return null;
}

/** Shown on every phone tab once the server has refused this phone's changes several times. */
export function SaveFailedBanner() {
  const { engine } = useSync();
  const { state, unsent } = useConnection();
  if (state !== "failed") return null;
  const what = unsent === 1 ? "1 change" : `${unsent} changes`;
  return (
    <div className={ui.bannerError} role="alert">
      <Icon name="error" className={ui.bannerIcon} />
      <div className={styles.failedBody}>
        <p>
          <span className={ui.bannerTitle}>Couldn&apos;t save {what}.</span>
          Home refused {unsent === 1 ? "it" : "them"} several times, so this phone has stopped trying.{" "}
          {unsent === 1 ? "It's" : "They're"} still kept here.
        </p>
        <div className={styles.failedActions}>
          <button type="button" className={ui.secondary} onClick={() => engine?.retryNow()}>
            Try again
          </button>
          <button
            type="button"
            className={ui.linkMuted}
            onClick={() => {
              if (window.confirm(`Discard ${what} that couldn't be saved? This can't be undone.`)) engine?.discardUnsent();
            }}
          >
            Discard
          </button>
        </div>
      </div>
    </div>
  );
}

/** A fuller explanation at the top of a list, only while offline or unreachable. */
export function SyncBanner({ otherName }: { otherName: string | null }) {
  const { state, unsent } = useConnection();
  if (state === "live" || state === "sending" || state === "failed") return null;
  const others = otherName ? `${otherName} and the kitchen screen` : "the other devices";
  const waiting = unsent > 0 ? ` ${unsent === 1 ? "1 change is" : `${unsent} changes are`} waiting to send.` : "";
  if (state === "offline") {
    return (
      <div className={ui.bannerWarn} role="status">
        <Icon name="wifi_off" className={ui.bannerIcon} />
        <p>
          <span className={ui.bannerTitle}>You&apos;re offline. Everything still works.</span>
          Changes are saved on this phone and reach {others} when you&apos;re back online.{waiting}
        </p>
      </div>
    );
  }
  return (
    <div className={ui.bannerError} role="status">
      <Icon name="error" className={ui.bannerIcon} />
      <p>
        <span className={ui.bannerTitle}>Can&apos;t reach Home right now.</span>
        You have a signal, but the server isn&apos;t answering. Changes are saved on this phone and will send by
        themselves.{waiting}
      </p>
    </div>
  );
}
