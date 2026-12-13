"use client";

import { useEffect, useRef, type ReactNode } from "react";
import ui from "./ui.module.css";

/** A panel that slides up from the bottom. Tap outside or press Escape to close. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className={ui.overlay} onClick={onClose}>
      <div
        ref={ref}
        className={ui.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className={ui.sheetTitle}>{title}</h2>
        {children}
      </div>
    </div>
  );
}
