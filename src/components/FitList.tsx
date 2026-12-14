"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * A list for the kitchen screen, which never scrolls: it shows as many rows as
 * fit in the space it is given, then "and N more". Each time the items or the
 * space change, it renders every row and the "and N more" line, measures
 * before the screen is painted, and keeps as many rows as fit with that line.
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
}: {
  items: T[];
  render: (item: T) => ReactNode;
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
}) {
  const box = useRef<HTMLUListElement>(null);
  // Rows that may show; the rest only count towards "and N more".
  const candidates = max !== undefined && items.length > max ? items.slice(0, max) : items;
  const capped = candidates.length < items.length;
  const signature = candidates.map(keyOf).join("|");
  const [layout, setLayout] = useState<{ for: string; height: number; width: number; shown: number } | null>(null);

  // Start a fresh measurement when the items change.
  const measuring = layout === null || layout.for !== signature;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !measuring) return;
    const limit = el.clientHeight + 1;
    const children = [...el.children] as HTMLElement[];
    // While measuring, the last child is the "and N more" line, rendered to learn its height.
    const more = children.pop()!;
    const moreHeight = more.offsetHeight;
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
    setLayout({ for: signature, height: el.clientHeight, width: el.clientWidth, shown });
  }, [measuring, signature, candidates.length, capped]);

  // Measure again when the space changes (rotation, a panel appearing). Width matters too: titles wrap.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setLayout((cur) =>
        cur && (Math.abs(cur.height - el.clientHeight) > 1 || Math.abs(cur.width - el.clientWidth) > 1) ? null : cur,
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = measuring ? candidates.length : layout.shown;
  let end = shown;
  if (!measuring && isHeading) while (end > 0 && isHeading(items[end - 1])) end--;
  const visible = candidates.slice(0, end);
  const hidden = measuring ? items.length : items.slice(end).filter((item) => !isHeading?.(item)).length;
  return (
    <ul ref={box} className={className} style={{ overflow: "hidden", minHeight: 0, position: "relative" }}>
      {visible.map((item) => (
        <li key={keyOf(item)}>{render(item)}</li>
      ))}
      {(hidden > 0 || measuring) && (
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
