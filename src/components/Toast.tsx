"use client";

import { useEffect } from "react";
import ui from "./ui.module.css";

export type ToastState = { id: number; message: string; undo?: () => void } | null;

/** A short message at the bottom with an optional Undo. Goes away after a few seconds. */
export function Toast({ toast, onDone }: { toast: ToastState; onDone: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(onDone, toast.undo ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [toast, onDone]);
  if (!toast) return null;
  return (
    <div className={ui.toast} role="status" aria-live="polite">
      <span className={ui.toastText}>{toast.message}</span>
      {toast.undo && (
        <button
          className={ui.toastAction}
          onClick={() => {
            toast.undo?.();
            onDone();
          }}
        >
          Undo
        </button>
      )}
    </div>
  );
}
