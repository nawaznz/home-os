"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { people } from "@/client/people";
import { SyncEngine } from "@/client/sync/engine";
import { useSync } from "@/client/sync/react";
import { indexedDbStore } from "@/client/sync/storage";
import { CLIENT_BUILD } from "@/client/version";
import { SongSettings } from "./SongSettings";
import { AzanSettings, LookPreview } from "./AzanSettings";
import { BinSettings } from "./BinSettings";
import { CalendarSettings } from "./calendar/CalendarSettings";
import { GrocerySettings } from "./GrocerySettings";
import { RenewalSettings } from "./RenewalSettings";
import { FlightSettings } from "./FlightSettings";
import { ShoppingSettings } from "./ShoppingSettings";
import { WeekendSettings } from "./WeekendSettings";
import { GuestSettings } from "./GuestSettings";
import { PlaneSettings } from "./PlaneSettings";
import { WidgetSettings } from "./WidgetSettings";
import { TripSettings } from "./TripSettings";
import { HomeLocation, MorningBrief, NightStart } from "./HomeLocation";
import { Icon } from "./Icon";
import ui from "./ui.module.css";
import styles from "./SettingsPanel.module.css";

type Device = { id: string; name: string; lastSeenAt: string };
type Pairing = { code: string; expiresAt: string };

/** Who is signed in, pairing and unpairing kitchen screens, and signing out. */
export function SettingsPanel() {
  const { viewer } = useSync();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const household = people(viewer);
  const me = household.find((p) => p.isMe);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/devices", { cache: "no-store" });
      if (res.status === 401) return window.location.replace("/login");
      if (!res.ok) throw new Error(String(res.status));
      setDevices(((await res.json()) as { devices: Device[] }).devices);
      setError(null);
    } catch {
      setError("Settings need a connection. Try again when you're online.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once from the server
    void load();
  }, [load]);

  async function makeCode() {
    setBusy(true);
    try {
      const res = await fetch("/api/pair", { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      setPairing(await res.json());
      setError(null);
    } catch {
      setError("Couldn't make a code. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function unpair(id: string) {
    try {
      const res = await fetch("/api/devices", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) throw new Error(String(res.status));
      void load();
    } catch {
      setError("Couldn't unpair that screen. Try again when you're online.");
    }
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    await new SyncEngine(indexedDbStore()).signOut();
    window.location.replace("/login");
  }

  return (
    <div className={styles.stack}>
      {error && (
        <div className={ui.bannerError} role="alert">
          <Icon name="error" className={ui.bannerIcon} />
          <p style={{ flex: 1 }}>{error}</p>
          <button type="button" className={styles.retry} onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      <section className={ui.group} aria-labelledby="settings-you">
        <div className={ui.groupHead}>
          <h2 id="settings-you" className={styles.groupTitle}>
            Household
          </h2>
        </div>
        <div className={ui.card}>
          <ul className={ui.list}>
            {household.map((p) => (
              <li key={p.id} className={styles.personRow}>
                <span className={styles.avatar} style={{ background: p.colour }} aria-hidden>
                  {p.initial}
                </span>
                <span className={styles.personName}>{p.name}</span>
                {p.isMe && <span className={ui.rowSide}>Signed in on this phone</span>}
              </li>
            ))}
          </ul>
        </div>
        <p className={styles.note}>Each person&apos;s colour marks what they added and the tasks that are theirs.</p>
      </section>

      <TripSettings />

      <CalendarSettings />

      <GrocerySettings />
      <ShoppingSettings />
      <WeekendSettings />
      <RenewalSettings />
      <FlightSettings />

      <HomeLocation />

      <AzanSettings />
      <SongSettings />

      <GuestSettings />
      <PlaneSettings />

      <BinSettings />

      <section className={ui.group} aria-labelledby="settings-screens">
        <div className={ui.groupHead}>
          <h2 id="settings-screens" className={styles.groupTitle}>
            Kitchen screen
          </h2>
        </div>
        {pairing ? (
          <PairingCode pairing={pairing} onDone={() => (setPairing(null), void load())} />
        ) : (
          <div className={ui.card}>
            <NightStart />
            <MorningBrief />
            <LookPreview />
            {devices && devices.length > 0 && (
              <ul className={ui.list}>
                {devices.map((d) => (
                  <li key={d.id} className={styles.deviceRow}>
                    <Icon name="tv" className={styles.deviceIcon} />
                    <div className={ui.rowBody}>
                      <span className={ui.rowTitleStrong}>{d.name}</span>
                      <span className={ui.rowMeta}>
                        Last seen{" "}
                        {new Date(d.lastSeenAt).toLocaleString("en-NZ", {
                          timeZone: "Pacific/Auckland",
                          day: "numeric",
                          month: "short",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <button className={ui.linkMuted} onClick={() => void unpair(d.id)}>
                      Unpair
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {devices && devices.length === 0 && (
              <p className={styles.cardText}>No screen paired yet. Pair the kitchen iPad so it shows the lists without signing in.</p>
            )}
            <div className={styles.cardFoot}>
              <button className={`${ui.secondary} ${ui.wide}`} onClick={() => void makeCode()} disabled={busy}>
                <Icon name="tv" size={18} />
                Pair a screen
              </button>
            </div>
          </div>
        )}
      </section>

      <WidgetSettings />

      <section className={ui.group} aria-labelledby="settings-phone">
        <div className={ui.groupHead}>
          <h2 id="settings-phone" className={styles.groupTitle}>
            This phone
          </h2>
        </div>
        <div className={ui.card}>
          <p className={styles.cardText}>
            {me ? `Signed in as ${me.name}. ` : ""}You stay signed in for a year while you use the app.
          </p>
          <div className={styles.cardFoot}>
            <button className={`${ui.danger} ${ui.wide}`} onClick={() => void signOut()}>
              <Icon name="logout" size={18} />
              Sign out of this phone
            </button>
          </div>
        </div>
      </section>

      <p className={styles.version}>Version {CLIENT_BUILD}</p>
    </div>
  );
}

/** The six-digit code, large enough to read across to the iPad, with time left. */
function PairingCode({ pairing, onDone }: { pairing: Pairing; onDone: () => void }) {
  const left = useSecondsLeft(pairing.expiresAt);
  const expired = left <= 0;
  const digits = `${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}`;
  const host = useSyncExternalStore(
    noop,
    () => window.location.host,
    () => "this app's address",
  );
  return (
    <div className={ui.card}>
      <div className={styles.pairing}>
        <p className={styles.cardText} style={{ padding: 0 }}>
          On the iPad, open <strong>{host}/dashboard</strong> in Safari and type this code:
        </p>
        <p className={expired ? styles.codeExpired : styles.code} aria-label={`Code ${pairing.code.split("").join(" ")}`}>
          {digits}
        </p>
        <p className={styles.codeMeta}>
          {expired
            ? "This code has expired. Make a new one."
            : `Works once · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left`}
        </p>
      </div>
      <div className={styles.cardFoot}>
        <button className={`${ui.button} ${ui.wide}`} onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

const noop = () => () => {};

function useSecondsLeft(expiresAt: string) {
  const end = new Date(expiresAt).getTime();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, Math.round((end - now) / 1000));
}
