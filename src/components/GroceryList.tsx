"use client";

import { useState } from "react";
import { agoLabel, justAddedByOthers, sortedGroceries } from "@/client/lists";
import { otherPerson, personById } from "@/client/people";
import { useSync } from "@/client/sync/react";
import { useNow } from "@/client/use-now";
import { useSettings } from "@/client/use-settings";
import { AISLES, aisleLabel, groupByAisle, isAisle, type AisleId } from "@/shared/aisles";
import type { Grocery } from "@/shared/sync/types";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { UsualGroceries } from "./UsualGroceries";
import { SyncBanner } from "./SyncBadge";
import ui from "./ui.module.css";
import styles from "./lists.module.css";

/** The grocery list: tap the box to tick, the name to edit. Ticked items move to "In the trolley". */
export function GroceryList() {
  const { view, viewer, mutate, unsentIds, status } = useSync();
  const now = useNow();
  const { settings } = useSettings();
  const byAisle = settings["groceries.aisles"];
  const [editing, setEditing] = useState<Grocery | null>(null);
  const items = sortedGroceries(view);
  const open = items.filter((g) => !g.checked);
  const ticked = items.filter((g) => g.checked);
  const fresh = justAddedByOthers(view, viewer, now);
  const freshIds = new Set(fresh.map((g) => g.id));
  const other = otherPerson(viewer);
  const latest = fresh[0];
  const latestBy = latest ? personById(viewer, latest.addedBy) : null;

  const row = (g: Grocery) => {
    const by = personById(viewer, g.addedBy);
    const isNew = freshIds.has(g.id);
    const queued = !status.online && unsentIds.has(g.id);
    return (
      <li key={g.id} className={isNew ? ui.rowNew : ui.row}>
        <button
          className={ui.check}
          onClick={() => mutate({ type: "grocery.check", itemId: g.id, checked: !g.checked })}
          aria-label={g.checked ? `Untick ${g.name}` : `Tick ${g.name}`}
          aria-pressed={g.checked}
        >
          <span className={g.checked ? ui.boxOn : isNew ? ui.boxNew : ui.box}>
            {g.checked && <Icon name="check" size={16} />}
          </span>
        </button>
        <button className={ui.rowBody} onClick={() => setEditing(g)}>
          <span className={g.checked ? ui.rowTitleDone : isNew ? ui.rowTitleNew : ui.rowTitle}>
            {g.name}
            {g.quantity ? ` (${g.quantity})` : ""}
          </span>
          {g.note && !g.checked && <span className={ui.rowMeta}>{g.note}</span>}
        </button>
        {queued ? (
          <span className={ui.queued}>
            <Icon name="schedule" size={12} />
            Waiting
          </span>
        ) : isNew && by ? (
          <span className={ui.tag} style={{ background: by.colour }}>
            {by.name} · new
          </span>
        ) : by ? (
          <span className={ui.rowSide}>{by.name}</span>
        ) : null}
      </li>
    );
  };

  return (
    <div className={styles.stack}>
      <SyncBanner otherName={other?.name ?? null} />

      {latest && latestBy && (
        <div className={styles.justAdded} role="status">
          <span className={ui.avatar} style={{ background: latestBy.colour }} aria-hidden>
            {latestBy.initial}
          </span>
          <p className={styles.justAddedText}>
            <strong>{latestBy.name}</strong> just added <strong>{latest.name}</strong>
            {fresh.length > 1 ? ` and ${fresh.length - 1} more` : ""}
          </p>
          <span className={styles.ago}>{agoLabel(latest.createdAt, now)}</span>
        </div>
      )}

      <UsualGroceries />

      {items.length === 0 && (
        <div className={ui.card}>
          <div className={ui.empty}>
            <span className={ui.emptyIcon}>
              <Icon name="shopping_basket" size={24} />
            </span>
            <h2 className={ui.emptyTitle}>The list is empty</h2>
            <p className={ui.emptyText}>
              Type below to add something.{other ? ` ${other.name} sees it straight away.` : ""}
            </p>
          </div>
        </div>
      )}

      {open.length === 0 && ticked.length > 0 && (
        <div className={ui.card}>
          <div className={ui.empty}>
            <span className={ui.emptyIcon}>
              <Icon name="check" size={24} />
            </span>
            <h2 className={ui.emptyTitle}>All in the trolley</h2>
          </div>
        </div>
      )}

      {open.length > 0 &&
        (byAisle ? (
          groupByAisle(open).map((g) => (
            <section
              key={g.aisle ?? "new"}
              className={ui.group}
              aria-labelledby={g.aisle ? `aisle-${g.aisle}` : undefined}
              aria-label={g.aisle ? undefined : "Just added"}
            >
              {g.aisle && (
                <div className={ui.groupHead}>
                  <h2 id={`aisle-${g.aisle}`} className={styles.groupTitle}>
                    {aisleLabel(g.aisle)}
                  </h2>
                </div>
              )}
              <div className={ui.card}>
                <ul className={ui.list}>{g.items.map(row)}</ul>
              </div>
            </section>
          ))
        ) : (
          <section className={ui.group} aria-label="To buy">
            <div className={ui.card}>
              <ul className={ui.list}>{open.map(row)}</ul>
            </div>
          </section>
        ))}

      {ticked.length > 0 && (
        <section className={ui.group} aria-labelledby="trolley-head">
          <div className={ui.groupHead}>
            <h2 id="trolley-head" className={styles.groupTitle}>
              In the trolley ({ticked.length})
            </h2>
            <button
              className={ui.groupAction}
              onClick={() => mutate({ type: "grocery.clearChecked", itemIds: ticked.map((g) => g.id) })}
            >
              Clear done
            </button>
          </div>
          <div className={ui.cardLow}>
            <ul className={ui.list}>{ticked.map(row)}</ul>
          </div>
        </section>
      )}

      {editing && <GroceryEditSheet item={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function GroceryEditSheet({ item, onClose }: { item: Grocery; onClose: () => void }) {
  const { mutate, viewer } = useSync();
  const [name, setName] = useState(item.name);
  const [quantity, setQuantity] = useState(item.quantity ?? "");
  const [note, setNote] = useState(item.note ?? "");
  const [aisle, setAisle] = useState<AisleId | "">(isAisle(item.category) ? item.category : "");
  const { settings } = useSettings();
  const by = personById(viewer, item.addedBy);

  function save() {
    const patch: { name?: string; quantity?: string | null; note?: string | null; category?: AisleId } = {};
    if (name.trim() && name.trim() !== item.name) patch.name = name.trim();
    if ((quantity.trim() || null) !== item.quantity) patch.quantity = quantity.trim() || null;
    if ((note.trim() || null) !== item.note) patch.note = note.trim() || null;
    if (aisle && aisle !== item.category) patch.category = aisle;
    if (Object.keys(patch).length) mutate({ type: "grocery.update", itemId: item.id, patch });
    onClose();
  }

  return (
    <Sheet title="Edit item" onClose={onClose}>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className={ui.field}>
          Name
          <input name="name"
            className={name.trim() ? ui.input : ui.inputInvalid}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoCapitalize="sentences"
          />
        </label>
        <label className={ui.field}>
          How many (optional)
          <input name="quantity" className={ui.input} value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="2, 1 kg, a dozen" />
        </label>
        <label className={ui.field}>
          Note (optional)
          <input name="note" className={ui.input} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Brand, size, flavour" />
        </label>
        {settings["groceries.aisles"] && (
          <label className={ui.field}>
            Aisle
            <select name="aisle" className={ui.input} value={aisle} onChange={(e) => setAisle(e.target.value as AisleId)}>
              {aisle === "" && <option value="">Sorting…</option>}
              {AISLES.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className={ui.hint}>
          {by ? `Added by ${by.name}` : "Added from the kitchen screen"}
          {" · "}
          {new Date(item.createdAt).toLocaleString("en-NZ", {
            timeZone: "Pacific/Auckland",
            weekday: "short",
            day: "numeric",
            month: "short",
            hour: "numeric",
            minute: "2-digit",
          })}
        </p>
        <div className={ui.sheetActions}>
          <button
            type="button"
            className={ui.danger}
            onClick={() => {
              mutate({ type: "grocery.delete", itemId: item.id });
              onClose();
            }}
          >
            <Icon name="delete" size={18} />
            Delete
          </button>
          <button type="submit" className={ui.button} disabled={!name.trim()}>
            Save
          </button>
        </div>
      </form>
    </Sheet>
  );
}
