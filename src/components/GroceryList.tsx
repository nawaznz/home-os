"use client";

import { useState } from "react";
import { sortedGroceries } from "@/client/lists";
import { useSync } from "@/client/sync/react";
import type { Grocery } from "@/shared/sync/types";
import { Sheet } from "./Sheet";
import ui from "./ui.module.css";

/** The grocery list: tap the circle to tick, tap the name to edit. Ticked items sink to the bottom. */
export function GroceryList() {
  const { view, mutate } = useSync();
  const [editing, setEditing] = useState<Grocery | null>(null);
  const items = sortedGroceries(view);
  const open = items.filter((g) => !g.checked);
  const ticked = items.filter((g) => g.checked);

  if (items.length === 0) {
    return <p className={ui.empty}>The list is empty. Type above to add something.</p>;
  }

  const row = (g: Grocery) => (
    <li key={g.id} className={ui.row}>
      <button
        className={ui.check}
        onClick={() => mutate({ type: "grocery.check", itemId: g.id, checked: !g.checked })}
        aria-label={g.checked ? `Untick ${g.name}` : `Tick ${g.name}`}
        aria-pressed={g.checked}
      >
        <span className={g.checked ? ui.boxOn : ui.box}>{g.checked ? "✓" : ""}</span>
      </button>
      <button className={ui.rowBody} onClick={() => setEditing(g)}>
        <span className={g.checked ? ui.rowTitleDone : ui.rowTitle}>
          {g.name}
          {g.quantity ? ` · ${g.quantity}` : ""}
        </span>
        {g.note && <span className={ui.rowMeta}>{g.note}</span>}
      </button>
    </li>
  );

  return (
    <>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{open.map(row)}</ul>
      {ticked.length > 0 && (
        <>
          <div className={ui.sectionHead}>
            <span>Ticked ({ticked.length})</span>
            <button
              className={ui.link}
              onClick={() => mutate({ type: "grocery.clearChecked", itemIds: ticked.map((g) => g.id) })}
            >
              Clear ticked
            </button>
          </div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{ticked.map(row)}</ul>
        </>
      )}
      {editing && <GroceryEditSheet item={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function GroceryEditSheet({ item, onClose }: { item: Grocery; onClose: () => void }) {
  const { mutate } = useSync();
  const [name, setName] = useState(item.name);
  const [quantity, setQuantity] = useState(item.quantity ?? "");
  const [note, setNote] = useState(item.note ?? "");

  function save() {
    const patch: { name?: string; quantity?: string | null; note?: string | null } = {};
    if (name.trim() && name.trim() !== item.name) patch.name = name.trim();
    if ((quantity.trim() || null) !== item.quantity) patch.quantity = quantity.trim() || null;
    if ((note.trim() || null) !== item.note) patch.note = note.trim() || null;
    if (Object.keys(patch).length) mutate({ type: "grocery.update", itemId: item.id, patch });
    onClose();
  }

  return (
    <Sheet title="Edit item" onClose={onClose}>
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className={ui.field}>
          Name
          <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={ui.field}>
          How many (optional)
          <input className={ui.input} value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="2, 1kg, a dozen" />
        </label>
        <label className={ui.field}>
          Note (optional)
          <input className={ui.input} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Brand, size, which aisle" />
        </label>
        <div className={ui.sheetActions}>
          <button
            type="button"
            className={ui.danger}
            onClick={() => {
              mutate({ type: "grocery.delete", itemId: item.id });
              onClose();
            }}
          >
            Delete
          </button>
          <button type="submit" className={ui.button}>
            Save
          </button>
        </div>
      </form>
    </Sheet>
  );
}
