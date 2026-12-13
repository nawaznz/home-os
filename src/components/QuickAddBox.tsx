"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { grocerySuggestions } from "@/client/lists";
import { useSync } from "@/client/sync/react";
import { useQuickAdd, type QuickAddOutcome } from "@/client/use-quick-add";
import { Icon } from "./Icon";
import styles from "./QuickAddBox.module.css";

type Props = {
  target: "groceries" | "tasks";
  taskOwner: string;
  onOutcome: (outcome: QuickAddOutcome) => void;
  /** "dock": the phone's bar above the tab bar. "large": the kitchen screen. */
  variant: "dock" | "large";
  /** Shown just above the bar, such as the summary of what was added. */
  above?: ReactNode;
};

/** The one box for adding anything. Return adds; the box stays focused for the next item. */
export function QuickAddBox({ target, taskOwner, onOutcome, variant, above }: Props) {
  const { view, history, viewer } = useSync();
  const { submit, busy } = useQuickAdd(target, taskOwner);
  const [text, setText] = useState("");
  // The lock makes the tasks from the next add private. It switches itself off after each add.
  const canLock = target === "tasks" && viewer?.kind === "user";
  const [locked, setLocked] = useState(false);
  const privateNext = canLock && locked;
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestions = target === "groceries" ? grocerySuggestions(text, history, view) : [];
  useKeyboardInset(variant === "dock");

  async function send(value: string) {
    if (!value.trim() || busy) return;
    setText("");
    setLocked(false);
    const outcome = await submit(value, { privateTasks: privateNext });
    if (outcome) {
      onOutcome(outcome);
      // A failed sort keeps the text so nothing typed is lost.
      if (outcome.error) {
        setText(value);
        setLocked(privateNext);
      }
    }
    inputRef.current?.focus();
  }

  return (
    <div className={variant === "dock" ? styles.dock : styles.large}>
      {above}
      {suggestions.length > 0 && (
        <ul className={styles.suggestions} aria-label="Suggestions">
          {suggestions.map((s) => (
            <li key={s.nameKey}>
              <button
                type="button"
                className={styles.suggestion}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void send(s.name)}
              >
                <Icon name="add" size={16} />
                {s.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className={privateNext ? styles.formPrivate : styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <Icon name="bolt" size={variant === "large" ? 28 : 20} className={styles.bolt} />
        <input name="quick-add"
          ref={inputRef}
          className={styles.input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            privateNext ? "Add a private task…" : target === "tasks" ? "Add a task, or anything…" : "Add milk, eggs, dentist Fri 2pm…"
          }
          aria-label="Quick add"
          enterKeyHint="done"
          autoComplete="off"
          autoCorrect="on"
          autoCapitalize="sentences"
          readOnly={busy}
        />
        {canLock && !busy && (
          <button
            type="button"
            className={privateNext ? styles.lockOn : styles.lock}
            aria-pressed={privateNext}
            aria-label="Private: only you will see the tasks you add next"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setLocked((on) => !on)}
          >
            <Icon name={privateNext ? "lock" : "lock_open"} size={18} />
            {privateNext && "Private"}
          </button>
        )}
        {busy ? (
          <span className={styles.busy} role="status" aria-label="Sorting">
            <span className={styles.spinner} aria-hidden />
          </span>
        ) : (
          <button className={styles.add} type="submit" disabled={!text.trim()} aria-label="Add">
            <Icon name="add" size={variant === "large" ? 28 : 22} />
          </button>
        )}
      </form>
    </div>
  );
}

/**
 * Keeps the docked bar just above the on-screen keyboard. iOS does not shrink
 * the page for the keyboard, so the gap is measured from the visual viewport
 * and published as --keyboard-inset on <html>.
 */
function useKeyboardInset(enabled: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!enabled || !vv) return;
    const root = document.documentElement;
    const update = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      root.style.setProperty("--keyboard-inset", `${Math.round(inset)}px`);
      root.toggleAttribute("data-keyboard", inset > 80);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      root.style.removeProperty("--keyboard-inset");
      root.removeAttribute("data-keyboard");
    };
  }, [enabled]);
}
