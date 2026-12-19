"use client";

import { useEffect, useState } from "react";
import { useSettings } from "@/client/use-settings";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./GuestSettings.module.css";

type Usage = { day: number; month: number; dayLimit: number; monthLimit: number; flightLimit: number; configured: boolean };

/**
 * Flights on the calendar: this adult's flight news (departed, delayed, landed,
 * cancelled, about the other adult's or a shared flight), the kitchen screen's
 * landing announcement for the household, and this month's FlightAware lookups
 * against the hard limits.
 */
export function FlightSettings() {
  const { settings, update, canEdit } = useSettings();
  const [push, setPush] = useState<boolean | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/push", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ flights?: boolean }>) : null))
      .then((d) => live && d && setPush(d.flights ?? true))
      .catch(() => {});
    fetch("/api/flights", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Usage>) : null))
      .then((d) => live && d && setUsage(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  async function change(v: boolean) {
    const was = push;
    setPush(v);
    const res = await fetch("/api/push", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ flights: v }) }).catch(() => null);
    if (!res?.ok) setPush(was);
  }
  return (
    <section className={ui.group} aria-labelledby="settings-flights">
      <h2 id="settings-flights" className={ui.groupHead}>
        Flights
      </h2>
      <div className={ui.card}>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Flight news</span>
            <span className={styles.hint}>When a flight on the calendar leaves, is delayed 20 minutes or more, lands or is cancelled. Not for your own flights. Only for you</span>
          </span>
          <Switch label="Flight news" on={push ?? true} disabled={push === null} onChange={(v) => void change(v)} />
        </div>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Say landings on the kitchen screen</span>
            <span className={styles.hint}>&ldquo;Name has landed in Wellington.&rdquo; Not in quiet hours or guest mode, and never over the azan</span>
          </span>
          <Switch label="Landing announcement" on={settings["announce.flights"]} disabled={!canEdit} onChange={(v) => update({ "announce.flights": v })} />
        </div>
      </div>
      {usage && (
        <p className={ui.hint}>
          {usage.configured
            ? `Live status lookups this month: ${usage.month} of ${usage.monthLimit} (today ${usage.day} of ${usage.dayLimit}, at most ${usage.flightLimit} per flight). At a limit, lookups stop and the last status shows with its time.`
            : "Live flight status isn't set up on the server, so flights show without it."}
        </p>
      )}
    </section>
  );
}
