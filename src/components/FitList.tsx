"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * A list for the kitchen screen, which never scrolls: it shows as many rows as
 * fit in the space it is given, then "and N more". Each time the items or the
 * space change, it renders every row and the "and N more" line, measures
 * before the screen is painted, and keeps as many rows as fit with that line.
 *
 * With `tighten`, rows start roomy (a task title on two lines, say) and, if not
 * every row up to `max` fits, the bottom row is drawn tight and the list
 * measured again, then the next row up, until they all fit or none is roomy.
 * Every pass happens before paint, so nothing flickers.
 *
 * With `onHidden`, there is no "and N more" line: the count goes to the caller
 * (for the panel's heading, say), so the rows get that line's height too.
 */
export function FitList<T>({
  items,
  render,
  keyOf,
  className,
  moreClassName,
  onMore,
  isHeading,
  max,
  moreText = (n) => `and ${n} more`,
  tighten = false,
  onHidden,
}: {
  items: T[];
  /** `roomy` is false for rows that must be drawn tight to fit (only with `tighten`). */
  render: (item: T, roomy: boolean) => ReactNode;
  keyOf: (item: T) => string;
  className?: string;
  moreClassName?: string;
  /** If given, "and N more" is a button that calls it. */
  onMore?: () => void;
  /** Headings never end the list on their own and are not counted in "and N more". */
  isHeading?: (item: T) => boolean;
  /** At most this many rows, even when more would fit. */
  max?: number;
  /** The line for the rows left out; "and N more" by default. */
  moreText?: (hidden: number) => string;
  /** Draw rows tighter, from the bottom up, until all the rows up to `max` fit. */
  tighten?: boolean;
  /** Instead of an "and N more" line, tell the caller how many rows are left out (0 when all show). */
  onHidden?: (hidden: number) => void;
}) {
  const box = useRef<HTMLUListElement>(null);
  // Rows that may show; the rest only count towards "and N more".
  const candidates = max !== undefined && items.length > max ? items.slice(0, max) : items;
  const capped = candidates.length < items.length;
  const rows = candidates.map(keyOf).join("|");
  // How many rows, from the top, are drawn roomy. All of them until a measurement says otherwise.
  const [trial, setTrial] = useState<{ for: string; roomy: number } | null>(null);
  const roomy = trial && trial.for === rows ? trial.roomy : candidates.length;
  const signature = `${rows}#${roomy}`;
  const [layout, setLayout] = useState<{ for: string; height: number; width: number; shown: number } | null>(null);
  const measured = useRef<{ height: number; width: number } | null>(null);

  // Start a fresh measurement when the items change.
  const measuring = layout === null || layout.for !== signature;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !measuring) return;
    const limit = el.clientHeight + 1;
    const children = [...el.children] as HTMLElement[];
    // While measuring, the last child is the "and N more" line, rendered to learn its height (none with onHidden).
    const moreHeight = onHidden ? 0 : children.pop()!.offsetHeight;
    // The list is positioned, so offsetTop is measured from its top.
    const bottoms = children.map((row) => row.offsetTop + row.offsetHeight);
    const last = bottoms[candidates.length - 1] ?? 0;
    let shown: number;
    if (last <= limit && (!capped || last + moreHeight <= limit)) {
      shown = candidates.length;
    } else {
      // As many rows as leave room for the "and N more" line underneath.
      shown = 0;
      while (shown < bottoms.length && bottoms[shown] + moreHeight <= limit) shown++;
    }
    if (tighten && shown < candidates.length && roomy > 0) {
      setTrial({ for: rows, roomy: roomy - 1 });
      return;
    }
    measured.current = { height: el.clientHeight, width: el.clientWidth };
    setLayout({ for: signature, ...measured.current, shown });
  }, [measuring, signature, candidates.length, capped, tighten, roomy, rows, onHidden]);

  // Measure again when the space changes (rotation, a panel appearing). Width matters too: titles wrap.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const cur = measured.current;
      if (!cur || (Math.abs(cur.height - el.clientHeight) <= 1 && Math.abs(cur.width - el.clientWidth) <= 1)) return;
      measured.current = null;
      setTrial(null); // More room may mean every row can be roomy again.
      setLayout(null);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = measuring ? candidates.length : layout.shown;
  let end = shown;
  if (!measuring && isHeading) while (end > 0 && isHeading(items[end - 1])) end--;
  const visible = candidates.slice(0, end);
  const hidden = measuring ? items.length : items.slice(end).filter((item) => !isHeading?.(item)).length;
  // Tell the caller once the rows are settled; the count it shows is outside this list, so it can't change the fit.
  useLayoutEffect(() => {
    if (onHidden && !measuring) onHidden(hidden);
  }, [onHidden, measuring, hidden]);
  return (
    <ul ref={box} className={className} style={{ overflow: "hidden", minHeight: 0, position: "relative" }}>
      {visible.map((item, i) => (
        <li key={keyOf(item)}>{render(item, i < roomy)}</li>
      ))}
      {!onHidden && (hidden > 0 || measuring) && (
        <li className={moreClassName}>
          {onMore ? (
            <button type="button" onClick={onMore}>
              {moreText(hidden)}
            </button>
          ) : (
            moreText(hidden)
          )}
        </li>
      )}
    </ul>
  );
}
