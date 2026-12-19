"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** How long a tap on "+2" shows every note before they fold back to one line. */
const OPEN_MS = 30_000;
/** Room kept at the end of the line for the "+2" chip. */
const CHIP_ROOM = 56;

/**
 * The kitchen screen's status notes ("Sound off", "Screen may sleep") on one
 * line that never wraps. Notes that don't fit are folded into a "+2" chip at the
 * end; a tap on it shows them all for half a minute. Before the screen is
 * painted, it measures the notes in place and hides the ones past the edge, so
 * the line never pushes the prayer times down. Earlier notes win: the order in
 * StatusMarks is the order of importance.
 */
export function MarkRow({ children, className, chipClassName }: { children: ReactNode; className: string; chipClassName: string }) {
  const row = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(0);
  const [open, setOpen] = useState(false);
  const [epoch, setEpoch] = useState(0);

  // Whenever the notes may have changed (`children` is new on each render of StatusMarks). Cheap, and it
  // settles at once: the same count sets no state.
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const notes = ([...el.children] as HTMLElement[]).filter((c) => !c.hasAttribute("data-more"));
    for (const n of notes) n.style.display = "";
    if (open) return;
    const width = el.clientWidth;
    const left = el.getBoundingClientRect().left;
    const fits = (n: HTMLElement, room: number) => n.getBoundingClientRect().right - left <= room + 0.5;
    let shown = notes.length;
    if (!notes.every((n) => fits(n, width))) {
      shown = 0;
      while (shown < notes.length && fits(notes[shown], width - CHIP_ROOM)) shown++;
    }
    notes.slice(shown).forEach((n) => (n.style.display = "none"));
    setHidden(notes.length - shown);
  }, [children, open, epoch]);

  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - width) > 1) {
        width = el.clientWidth;
        setEpoch((n) => n + 1);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setOpen(false), OPEN_MS);
    return () => clearTimeout(t);
  }, [open]);

  return (
    <div ref={row} className={className} data-open={open || undefined}>
      {children}
      {hidden > 0 && !open && (
        <button
          type="button"
          data-more
          className={chipClassName}
          aria-label={`${hidden} more ${hidden === 1 ? "note" : "notes"}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setOpen(true)}
        >
          +{hidden}
        </button>
      )}
    </div>
  );
}
