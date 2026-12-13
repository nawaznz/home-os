"use client";

import { useSync } from "@/client/sync/react";
import styles from "./SyncBadge.module.css";

/** Shown only when it matters: offline, or changes still waiting to send. */
export function SyncBadge() {
  const { status } = useSync();
  if (status.online && status.unsent === 0) return null;
  const text = !status.online
    ? status.unsent > 0
      ? `Offline · ${status.unsent} to send`
      : "Offline"
    : `Sending ${status.unsent}…`;
  return (
    <span className={status.online ? styles.badge : styles.offline} role="status">
      {text}
    </span>
  );
}
