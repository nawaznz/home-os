"use client";

import { useSync } from "@/client/sync/react";
import { Icon } from "./Icon";
import ui from "./ui.module.css";
import styles from "./SyncBadge.module.css";

type Connection = "live" | "sending" | "offline" | "unreachable";

/** Live, sending, offline (no signal) or unreachable (signal, but the server is not answering). */
function useConnection(): { state: Connection; unsent: number } {
  const { status } = useSync();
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
      <Icon name="cloud_off" size={14} />
      {state === "offline" ? "Offline" : "Can't connect"}
    </span>
  );
}

/** A fuller explanation at the top of a list, only while offline or unreachable. */
export function SyncBanner({ otherName }: { otherName: string | null }) {
  const { state, unsent } = useConnection();
  if (state === "live" || state === "sending") return null;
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
