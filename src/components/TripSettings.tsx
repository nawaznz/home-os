"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { people } from "@/client/people";
import { useSync } from "@/client/sync/react";
import { useSettings } from "@/client/use-settings";
import {
  CAR_BODIES,
  CAR_BODY_LABEL,
  CAR_COLOUR_LABEL,
  CAR_COLOURS,
  CAR_IMAGE_MAX_BYTES,
  CAR_IMAGE_TYPES,
  CAR_LOOK_LABEL,
  CAR_LOOKS,
  type CarBody,
  type CarColour,
} from "@/shared/cars";
import { PersonCar } from "./cars/PersonCar";
import { Icon } from "./Icon";
import { PhotoCrop } from "./PhotoCrop";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import row from "./GuestSettings.module.css";
import styles from "./TripSettings.module.css";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Settings for "On my way home": your car and face on the kitchen screen,
 * notifications on this phone, and the kitchen screen's announcements.
 */
export function TripSettings() {
  return (
    <>
      <CarCard />
      <PushCard />
      <AnnounceCard />
    </>
  );
}

function CarCard() {
  const { viewer, engine } = useSync();
  const { settings, update, canEdit } = useSettings();
  const look = settings["cars.look"];
  const me = people(viewer).find((p) => p.isMe) ?? null;
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  if (!me) return null;

  async function call(url: string, init: RequestInit, failText: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, init);
      if (!res.ok) throw new Error(String(res.status));
      void engine?.pull();
    } catch {
      setError(failText);
    } finally {
      setBusy(false);
    }
  }
  async function uploadCarImage(f: File) {
    if (!(CAR_IMAGE_TYPES as readonly string[]).includes(f.type)) {
      setError("Choose a PNG or WebP picture with a transparent background.");
      return;
    }
    if (f.size > CAR_IMAGE_MAX_BYTES) {
      setError("That picture is too big. Choose one under 600 KB.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/people/car-image", { method: "PUT", headers: { "content-type": f.type }, body: f });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(
          body?.error === "not_transparent"
            ? "That picture has no transparent background. Choose a PNG or WebP with the background removed."
            : body?.error === "too_big" || res.status === 413
              ? "That picture is too big. Choose one under 600 KB."
              : body?.error === "too_large_pixels"
                ? "That picture is too large. Choose one under 2000 pixels on each side."
                : "Couldn't save the car picture. Choose a PNG or WebP and try again.",
        );
        return;
      }
      void engine?.pull();
    } catch {
      setError("Couldn't save the car picture. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  const setCar = (car: { body?: CarBody; colour?: CarColour }) =>
    call(
      "/api/people",
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ car }) },
      "Couldn't change your car. Check your connection and try again.",
    );

  return (
    <section className={ui.group} aria-labelledby="settings-car">
      <h2 id="settings-car" className={ui.groupHead}>
        On my way home
      </h2>
      <div className={ui.card}>
        <div className={styles.preview}>
          <PersonCar person={me} look={look} moving className={styles.previewCar} />
          <p className={row.hint}>
            When you tap &quot;On my way home&quot;, your car drives across the kitchen screen with your face {look === "photo" ? "above it" : "in the window"}.
          </p>
        </div>

        {file ? (
          <PhotoCrop
            file={file}
            onCancel={() => setFile(null)}
            onDone={(jpeg) => {
              setFile(null);
              void call("/api/people/photo", { method: "PUT", headers: { "content-type": "image/jpeg" }, body: jpeg }, "Couldn't save the photo. Try again.");
            }}
          />
        ) : (
          <div className={row.row}>
            <span className={row.body}>
              <span className={row.label}>Your photo</span>
              <span className={row.hint}>{me.photo ? "Shown with your car" : `Until you add one, your car shows "${me.badge}"`}</span>
            </span>
            <label className={ui.secondary}>
              <Icon name="add_a_photo" size={18} />
              {me.photo ? "Change" : "Add"}
              <input
                type="file"
                name="face-photo"
                accept="image/*"
                className={styles.fileInput}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) setFile(f);
                }}
              />
            </label>
          </div>
        )}
        {me.photo && !file && (
          <div className={row.subRow}>
            <span className={row.hint}>Stored with the household&apos;s data. Only the two of you and the kitchen screen see it.</span>
            <button
              type="button"
              className={ui.linkMuted}
              disabled={busy}
              onClick={() => void call("/api/people/photo", { method: "DELETE" }, "Couldn't remove the photo. Try again.")}
            >
              Remove
            </button>
          </div>
        )}

        <div className={row.row}>
          <span className={row.body}>
            <span className={row.label}>Your car picture</span>
            <span className={row.hint}>
              {me.carImage
                ? "Used when the car style is Photo"
                : "A PNG or WebP with a transparent background, side view facing right, under 600 KB. Until you add one, the Photo style shows the Flat car."}
            </span>
          </span>
          <label className={ui.secondary}>
            <Icon name="directions_car" size={18} />
            {me.carImage ? "Change" : "Add"}
            <input
              type="file"
              name="car-image"
              accept={CAR_IMAGE_TYPES.join(",")}
              className={styles.fileInput}
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void uploadCarImage(f);
              }}
            />
          </label>
        </div>
        {me.carImage && (
          <div className={row.subRow}>
            <span className={row.hint}>Stored with the household&apos;s data, like your photo.</span>
            <button
              type="button"
              className={ui.linkMuted}
              disabled={busy}
              onClick={() => void call("/api/people/car-image", { method: "DELETE" }, "Couldn't remove the car picture. Try again.")}
            >
              Remove
            </button>
          </div>
        )}

        <div className={row.stackRow}>
          <span className={row.label}>{look !== "photo" ? "Your car" : me.carImage ? "Drawn car, for the other styles" : "Drawn car, until you add a picture"}</span>
          <div className={ui.chips} role="group" aria-label="Car body">
            {CAR_BODIES.map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={me.car.body === b}
                className={me.car.body === b ? ui.chipOn : ui.chip}
                disabled={busy}
                onClick={() => void setCar({ body: b })}
              >
                {CAR_BODY_LABEL[b]}
              </button>
            ))}
          </div>
          <div className={styles.swatches} role="group" aria-label="Car colour">
            {CAR_COLOURS.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={me.car.colour === c}
                aria-label={CAR_COLOUR_LABEL[c]}
                title={CAR_COLOUR_LABEL[c]}
                className={me.car.colour === c ? styles.swatchOn : styles.swatch}
                style={{ background: `var(--colour-car-${c})` }}
                disabled={busy}
                onClick={() => void setCar({ colour: c })}
              />
            ))}
          </div>
        </div>
        <div className={row.stackRow}>
          <span className={row.label}>Car style for both of you</span>
          <div className={ui.chips} role="group" aria-label="Car style">
            {CAR_LOOKS.map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={look === l}
                className={look === l ? ui.chipOn : ui.chip}
                disabled={!canEdit}
                onClick={() => update({ "cars.look": l })}
              >
                {CAR_LOOK_LABEL[l]}
              </button>
            ))}
          </div>
        </div>
        {error && <p className={row.error}>{error}</p>}
      </div>
    </section>
  );
}

type PushState = { publicKey: string | null; trips: boolean; subscribed: boolean };

const noSubscribe = () => () => {};

function pushSupport(): "ok" | "install" | "none" {
  if (typeof window === "undefined") return "none";
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  // iPhone: push works only in the app added to the Home Screen.
  if (ios && !standalone) return "install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "none";
  return "ok";
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ?? null;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function PushCard() {
  const { viewer } = useSync();
  const other = people(viewer).find((p) => !p.isMe) ?? null;
  // Worked out on the phone after the first render: the server can't know, and both must render alike.
  const support = useSyncExternalStore(noSubscribe, pushSupport, () => "none" as const);
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const reg = support === "ok" ? await registration() : null;
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      const q = sub ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : "";
      const res = await fetch(`/api/push${q}`, { cache: "no-store" });
      if (res.ok) setState((await res.json()) as PushState);
    } catch {
      // Offline: the card waits.
    }
  }, [support]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once from the server
    void load();
  }, [load]);

  async function turnOn() {
    if (!state?.publicKey) return;
    setBusy(true);
    setError(null);
    try {
      // Asked inside the tap: iPhone allows the question only then.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setError("Notifications are blocked for Home OS. Allow them in the phone's settings, then try again.");
        return;
      }
      const reg = await registration();
      if (!reg) {
        setError("This phone isn't ready for notifications yet. Close the app, open it again, then try again.");
        return;
      }
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.publicKey) }));
      const res = await fetch("/api/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      if (!res.ok) throw new Error(String(res.status));
      await load();
    } catch {
      setError("Couldn't turn notifications on. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setError(null);
    try {
      const reg = await registration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await fetch("/api/push", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      await load();
    } catch {
      setError("Couldn't turn notifications off. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function setTrips(on: boolean) {
    setState((s) => (s ? { ...s, trips: on } : s));
    await fetch("/api/push", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ trips: on }) }).catch(() => {});
  }

  return (
    <section className={ui.group} aria-labelledby="settings-push">
      <h2 id="settings-push" className={ui.groupHead}>
        Notifications
      </h2>
      <div className={ui.card}>
        {support === "install" ? (
          <p className={styles.text}>
            On iPhone, notifications work only in the app on your Home Screen. In Safari, tap Share, then Add to Home Screen. Open Home OS
            from there and come back to this card.
          </p>
        ) : support === "none" ? (
          <p className={styles.text}>This browser can&apos;t show notifications from Home OS.</p>
        ) : state && !state.publicKey ? (
          <p className={styles.text}>Notifications aren&apos;t set up on the server yet.</p>
        ) : (
          <>
            <div className={row.row}>
              <span className={row.body}>
                <span className={row.label}>This phone</span>
                <span className={row.hint}>{state?.subscribed ? "Notifications are on" : "Notifications are off"}</span>
              </span>
              {state?.subscribed ? (
                <button type="button" className={ui.linkMuted} disabled={busy} onClick={() => void turnOff()}>
                  Turn off
                </button>
              ) : (
                <button type="button" className={ui.secondary} disabled={busy || !state} onClick={() => void turnOn()}>
                  <Icon name="notifications" size={18} />
                  Turn on
                </button>
              )}
            </div>
            <div className={row.row}>
              <span className={row.body}>
                <span className={row.label}>{other ? `When ${other.name} is on the way home` : "When someone is on the way home"}</span>
                <span className={row.hint}>With the arrival time</span>
              </span>
              <Switch label="Trip notifications" on={state?.trips ?? true} disabled={!state} onChange={(v) => void setTrips(v)} />
            </div>
          </>
        )}
        {error && <p className={row.error}>{error}</p>}
      </div>
    </section>
  );
}

function AnnounceCard() {
  const { settings, update, canEdit } = useSettings();
  const { viewer } = useSync();
  const me = people(viewer).find((p) => p.isMe) ?? null;
  const on = settings["announce.enabled"];
  const [tested, setTested] = useState(false);
  useEffect(() => {
    if (!tested) return;
    const t = setTimeout(() => setTested(false), 8_000);
    return () => clearTimeout(t);
  }, [tested]);

  return (
    <section className={ui.group} aria-labelledby="settings-announce">
      <h2 id="settings-announce" className={ui.groupHead}>
        Announcements
      </h2>
      <div className={ui.card}>
        <div className={row.row}>
          <span className={row.body}>
            <span className={row.label}>Say it on the kitchen screen</span>
            <span className={row.hint}>A soft chime, then &quot;{me?.name ?? "Name"} is on the way home, arriving about …&quot;</span>
          </span>
          <Switch label="Announcements" on={on} disabled={!canEdit} onChange={(v) => update({ "announce.enabled": v })} />
        </div>
        {on && (
          <>
            <label className={row.row}>
              <span className={row.body}>
                <span className={row.label}>Volume</span>
              </span>
              <input
                type="range"
                name="announce-volume"
                min={10}
                max={100}
                step={10}
                value={settings["announce.volume"]}
                disabled={!canEdit}
                onChange={(e) => update({ "announce.volume": Number(e.target.value) })}
              />
            </label>
            <div className={row.row}>
              <span className={row.body}>
                <span className={row.label}>Quiet hours</span>
                <span className={row.hint}>Nothing is said; the car still shows</span>
              </span>
            </div>
            <div className={row.subRow}>
              <input
                name="announce-quiet-start"
                aria-label="Quiet from"
                className={row.time}
                type="time"
                value={settings["announce.quietStart"]}
                disabled={!canEdit}
                onChange={(e) => HHMM.test(e.target.value) && update({ "announce.quietStart": e.target.value })}
              />
              <span className={row.hint}>to</span>
              <input
                name="announce-quiet-end"
                aria-label="Quiet until"
                className={row.time}
                type="time"
                value={settings["announce.quietEnd"]}
                disabled={!canEdit}
                onChange={(e) => HHMM.test(e.target.value) && update({ "announce.quietEnd": e.target.value })}
              />
            </div>
            <div className={row.row}>
              <span className={row.body}>
                <span className={row.label}>Silent in guest mode</span>
              </span>
              <Switch
                label="Silent in guest mode"
                on={settings["announce.silentInGuest"]}
                disabled={!canEdit}
                onChange={(v) => update({ "announce.silentInGuest": v })}
              />
            </div>
            <div className={row.row}>
              <span className={row.body}>
                <span className={row.label}>Also say when someone is home</span>
              </span>
              <Switch label="Arrival announcement" on={settings["announce.arrival"]} disabled={!canEdit} onChange={(v) => update({ "announce.arrival": v })} />
            </div>
          </>
        )}
        <div className={row.row}>
          <span className={row.body}>
            <span className={row.hint}>
              {tested
                ? "Sent. The kitchen screen says it within a few seconds (after a tap, if its sound is off)."
                : "Plays on the kitchen screen, whatever the settings above say"}
            </span>
          </span>
          <button
            type="button"
            className={ui.secondary}
            disabled={!canEdit || !me}
            onClick={() => {
              if (!me) return;
              update({ "announce.test": { at: Date.now(), userId: me.id } });
              setTested(true);
            }}
          >
            <Icon name="campaign" size={18} />
            Test announcement
          </button>
        </div>
      </div>
    </section>
  );
}
