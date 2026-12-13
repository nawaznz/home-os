"use client";

import { useState } from "react";
import { useSettings } from "@/client/use-settings";
import type { Location } from "@/shared/settings";
import { Icon } from "./Icon";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./HomeLocation.module.css";

type Place = Location;

/**
 * Where prayer times and weather are worked out for. Search finds suburbs and
 * towns; "Use this phone's location" takes the exact spot. Only the
 * coordinates and a short label are kept, in the household's settings.
 */
export function HomeLocation() {
  const { settings, update, canEdit } = useSettings();
  const current = settings.location;
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [pending, setPending] = useState<Place | null>(null);

  function reset() {
    setEditing(false);
    setQuery("");
    setPlaces(null);
    setPending(null);
    setError(null);
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (query.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/places?q=${encodeURIComponent(query.trim())}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setPlaces(((await res.json()) as { places: Place[] }).places);
    } catch {
      setError("Couldn't search just now. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function useHere() {
    if (!("geolocation" in navigator)) return setError("This phone can't share its location.");
    setBusy(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBusy(false);
        // Four decimal places is about 10 metres: plenty for prayer times.
        const round = (n: number) => Math.round(n * 10_000) / 10_000;
        setPending({ lat: round(pos.coords.latitude), lon: round(pos.coords.longitude), label: "" });
        setLabel("Home");
      },
      () => {
        setBusy(false);
        setError("Couldn't get this phone's location. Allow location for this app, or search instead.");
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  function choose(p: Place) {
    setPending(p);
    setLabel(p.label);
  }

  function save() {
    if (!pending || !label.trim()) return;
    update({ location: { lat: pending.lat, lon: pending.lon, label: label.trim().slice(0, 120) } });
    reset();
  }

  return (
    <section className={ui.group} aria-labelledby="settings-location">
      <h2 id="settings-location" className={ui.groupHead}>
        Home location
      </h2>
      <div className={ui.card}>
        {!editing && (
          <div className={styles.current}>
            <Icon name="location_on" className={styles.pin} />
            <div className={ui.rowBody}>
              <span className={ui.rowTitleStrong}>{current ? current.label : "Not set"}</span>
              <span className={ui.rowMeta}>
                {current ? "Used for prayer times and weather" : "Needed for prayer times and weather"}
              </span>
            </div>
            {canEdit && (
              <button className={ui.link} onClick={() => setEditing(true)}>
                {current ? "Change" : "Set"}
              </button>
            )}
          </div>
        )}

        {editing && !pending && (
          <div className={styles.edit}>
            <form className={styles.searchRow} onSubmit={search} role="search">
              <input name="place"
                className={ui.input}
                type="search"
                placeholder="Suburb or town"
                aria-label="Suburb or town"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoFocus
              />
              <button className={ui.secondary} type="submit" disabled={busy || query.trim().length < 2}>
                <Icon name="search" size={18} />
                Search
              </button>
            </form>
            {places && places.length === 0 && <p className={styles.text}>No places found. Try a nearby suburb.</p>}
            {places && places.length > 0 && (
              <ul className={ui.list}>
                {places.map((p) => (
                  <li key={`${p.lat},${p.lon}`}>
                    <button className={styles.place} onClick={() => choose(p)}>
                      {p.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button className={`${ui.secondary} ${ui.wide}`} onClick={useHere} disabled={busy}>
              <Icon name="my_location" size={18} />
              Use this phone&apos;s location
            </button>
            {error && <p className={styles.error}>{error}</p>}
            <button className={ui.linkMuted} onClick={reset}>
              Cancel
            </button>
          </div>
        )}

        {editing && pending && (
          <div className={styles.edit}>
            <label className={ui.field}>
              Name shown on the screens
              <input name="label" className={ui.input} value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <p className={styles.text}>Only this name and the map position are kept, not an address.</p>
            <div className={styles.actions}>
              <button className={ui.linkMuted} onClick={reset}>
                Cancel
              </button>
              <button className={ui.button} onClick={save} disabled={!label.trim()}>
                Save
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** When the kitchen screen dims for the night. The night look ends at Fajr. */
export function NightStart() {
  const { settings, update, canEdit } = useSettings();
  return (
    <label className={styles.nightRow}>
      <span className={ui.rowBody}>
        <span className={ui.rowTitleStrong}>Night look from</span>
        <span className={ui.rowMeta}>Dims the kitchen screen until Fajr</span>
      </span>
      <input name="night-start"
        className={styles.time}
        type="time"
        value={settings["night.start"]}
        disabled={!canEdit}
        onChange={(e) => {
          if (/^([01]\d|2[0-3]):[0-5]\d$/.test(e.target.value)) update({ "night.start": e.target.value });
        }}
      />
    </label>
  );
}

export function MorningBrief() {
  const { settings, update, canEdit } = useSettings();
  return (
    <div className={styles.nightRow}>
      <span className={ui.rowBody}>
        <span className={ui.rowTitleStrong}>Morning brief</span>
        <span className={ui.rowMeta}>From 6 to 9 am: today&apos;s weather, bins and open tasks first</span>
      </span>
      <Switch
        label="Morning brief"
        on={settings["brief.enabled"]}
        disabled={!canEdit}
        onChange={(v) => update({ "brief.enabled": v })}
      />
    </div>
  );
}
