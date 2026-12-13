"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { SyncEngine } from "@/client/sync/engine";
import { indexedDbStore } from "@/client/sync/storage";
import { CLIENT_BUILD } from "@/client/version";
import ui from "@/components/ui.module.css";
import styles from "../auth.module.css";

type Me = { kind: "user"; name: string } | { kind: "device"; name: string };
type Device = { id: string; name: string; lastSeenAt: string };

/** Who is signed in, pairing and unpairing dashboards, and signing out. */
export default function SettingsPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/me", { cache: "no-store" });
      if (res.status === 401) return window.location.replace("/login");
      setMe(await res.json());
      const d = await fetch("/api/devices", { cache: "no-store" });
      if (d.ok) setDevices(((await d.json()) as { devices: Device[] }).devices);
    } catch {
      setError("Settings need a connection.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once from the server
    void load();
  }, [load]);

  async function makeCode() {
    const res = await fetch("/api/pair", { method: "POST" });
    if (res.ok) setPairing(await res.json());
    else setError("Couldn't make a code. Try again.");
  }

  async function unpair(id: string) {
    await fetch("/api/devices", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
    void load();
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    await new SyncEngine(indexedDbStore()).signOut();
    window.location.replace("/login");
  }

  return (
    <main className={styles.page}>
      <Link href="/" className={ui.link} style={{ alignSelf: "flex-start", paddingLeft: 0 }}>
        ← Back
      </Link>
      <h1 className={styles.title}>Settings</h1>
      {me && <p className={styles.hint}>Signed in as {me.name}.</p>}

      <section className={styles.form}>
        <h2 style={{ margin: 0, fontSize: "var(--text-lg)" }}>Wall dashboard</h2>
        {pairing ? (
          <div className={ui.card}>
            <p className={styles.hint} style={{ marginBottom: "var(--space-2)" }}>
              On the iPad, open this app&apos;s address and go to /pair. Enter:
            </p>
            <p className={styles.code} style={{ fontSize: "var(--text-2xl)", margin: 0, fontWeight: 700 }}>
              {pairing.code}
            </p>
            <p className={ui.rowMeta}>Works once, for 10 minutes.</p>
          </div>
        ) : (
          <button className={ui.ghost} onClick={makeCode}>
            Pair a dashboard
          </button>
        )}
        {devices.length > 0 && (
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {devices.map((d) => (
              <li key={d.id} className={ui.row}>
                <div className={ui.rowBody}>
                  <span className={ui.rowTitle}>{d.name}</span>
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
                <button className={ui.link} onClick={() => unpair(d.id)}>
                  Unpair
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <button className={ui.danger} onClick={signOut}>
        Sign out of this phone
      </button>
      {error && <p className={styles.message}>{error}</p>}
      <p className={ui.rowMeta}>Version {CLIENT_BUILD}</p>
    </main>
  );
}
