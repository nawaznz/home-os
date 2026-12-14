"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

const MARK = "…";

/**
 * The longest run of whole words from the start of `text` that `fits`, with an
 * ellipsis, or the whole text if it fits as it is. Never cuts inside a word. A
 * single word too long for the space is returned whole, and the box clips it.
 */
export function wordTrim(text: string, fits: (candidate: string) => boolean): string {
  if (fits(text)) return text;
  const words = text.split(/\s+/).filter(Boolean);
  let lo = 1;
  let hi = words.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fits(cut(words, mid))) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best ? cut(words, best) : text;
}

/** The first n words with an ellipsis, without a dangling comma, dot or dash before it. */
function cut(words: string[], n: number): string {
  return words.slice(0, n).join(" ").replace(/[\s,.;:·–—-]+$/u, "") + MARK;
}

/**
 * Text on at most `lines` lines that wraps only between words and, if it is too
 * long, ends after the last whole word that fits, with an ellipsis. CSS alone
 * (text-overflow, line-clamp) cuts inside a word, so this measures: before the
 * screen is painted, it tries shorter runs of words in the box itself and keeps
 * the longest that fits. It measures again when the box changes width or the
 * fonts finish loading. `after` (a quantity, say) is always shown whole.
 */
export function WordClamp({
  text,
  lines = 1,
  className,
  after,
}: {
  text: string;
  lines?: number;
  className?: string;
  after?: ReactNode;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const key = `${lines}\u0000${text}`;
  const [fit, setFit] = useState<{ key: string; text: string } | null>(null);
  const [epoch, setEpoch] = useState(0);
  const shown = fit && fit.key === key ? fit.text : text;

  useLayoutEffect(() => {
    const el = box.current;
    // Change the text node React rendered, never replace it, and put it back after.
    const node = inner.current?.firstChild;
    if (!el || !(node instanceof Text)) return;
    const rendered = node.data;
    const fits = (candidate: string) => {
      node.data = candidate;
      return el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
    };
    const result = wordTrim(text, fits);
    node.data = rendered;
    setFit((cur) => (cur && cur.key === key && cur.text === result ? cur : { key, text: result }));
  }, [key, text, epoch]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - width) > 1) {
        width = el.clientWidth;
        setEpoch((n) => n + 1);
      }
    });
    ro.observe(el);
    let live = true;
    document.fonts?.ready.then(() => live && setEpoch((n) => n + 1));
    return () => {
      live = false;
      ro.disconnect();
    };
  }, []);

  const style: CSSProperties = {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: lines,
    overflow: "hidden",
    overflowWrap: "normal",
    wordBreak: "normal",
    whiteSpace: "normal",
    minWidth: 0,
  };
  return (
    <span ref={box} className={className} style={style} data-clamp={lines} title={shown === text ? undefined : text}>
      <span ref={inner}>{shown}</span>
      {after}
    </span>
  );
}
