"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icon";
import ui from "./ui.module.css";

/** A panel that slides up from the bottom. Tap outside, the close button or Escape to close. */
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
        <div className={ui.sheetHead}>
          <h2 className={ui.sheetTitle}>{title}</h2>
          <button type="button" className={ui.iconButton} onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
