"use client";

import { useRef, useState } from "react";
import { grocerySuggestions } from "@/client/lists";
import { useSync } from "@/client/sync/react";
import { useQuickAdd, type QuickAddOutcome } from "@/client/use-quick-add";
import styles from "./QuickAddBox.module.css";

type Props = {
  target: "groceries" | "tasks";
  taskOwner: string;
  onOutcome: (outcome: QuickAddOutcome) => void;
  large?: boolean;
};

/** The one box for adding anything. Return adds; the box stays focused for the next item. */
export function QuickAddBox({ target, taskOwner, onOutcome, large }: Props) {
  const { view, history } = useSync();
  const { submit, busy } = useQuickAdd(target, taskOwner);
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestions = target === "groceries" ? grocerySuggestions(text, history, view) : [];

  async function send(value: string) {
    if (!value.trim() || busy) return;
    setText("");
    const outcome = await submit(value);
    if (outcome) {
      onOutcome(outcome);
      // A failed sort keeps the text so nothing typed is lost.
      if (outcome.error) setText(value);
    }
    inputRef.current?.focus();
  }

  return (
    <div className={large ? styles.wrapLarge : styles.wrap}>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <input
          ref={inputRef}
          className={styles.input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={target === "tasks" ? "Add a task, or anything" : "Add milk, eggs, dentist Friday 2pm…"}
          aria-label="Quick add"
          enterKeyHint="done"
          autoComplete="off"
          autoCorrect="on"
          autoCapitalize="sentences"
          readOnly={busy}
        />
        <button className={styles.add} type="submit" disabled={busy || !text.trim()} aria-label="Add">
          {busy ? <span className={styles.spinner} aria-label="Sorting" /> : "Add"}
        </button>
      </form>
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
                {s.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
