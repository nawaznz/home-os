"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { REMOTE_EVENT } from "@/client/use-calendar";
import { useSettings } from "@/client/use-settings";
import { clockText } from "@/shared/prayer";
import { SONG_LIMITS, SONG_UPLOAD_TEXT, sizeText, type Song, type SongsResponse, type SongUploadError } from "@/shared/songs";
import { Icon } from "./Icon";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./SongSettings.module.css";

/**
 * Settings, Songs: the kitchen screen's playlist. Drop MP3 or M4A files (many
 * at once, best from a laptop), each uploaded on its own with a progress bar.
 * Titles come from the files' own tags, else their names; edit them, mark
 * lullabies, reorder, delete. Also the music volume, with a test song.
 * Limits: 60 songs, 500 MB in all, 50 MB a file. Adults only.
 */

type Upload = { key: string; name: string; bytes: number; sent: number; state: "waiting" | "sending" | "done" | "failed"; error?: string };

const ACCEPT = ".mp3,.m4a,audio/mpeg,audio/mp4,audio/x-m4a";
const looksLikeSong = (f: File) => /\.(mp3|m4a)$/i.test(f.name) || f.type === "audio/mpeg" || f.type === "audio/mp4" || f.type === "audio/x-m4a";

/** Sends one file; resolves with the error, if any. XMLHttpRequest, for its upload progress. */
function sendFile(file: File, onProgress: (sent: number) => void): Promise<SongUploadError | null> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/songs");
    xhr.setRequestHeader("x-song-name", encodeURIComponent(file.name));
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(null);
      let error: SongUploadError = "server";
      try {
        const body = JSON.parse(xhr.responseText) as { error?: string };
        if (body.error && body.error in SONG_UPLOAD_TEXT) error = body.error as SongUploadError;
      } catch {
        // Keep "server".
      }
      resolve(error);
    };
    xhr.onerror = () => resolve("server");
    xhr.send(file);
  });
}

async function call(path: string, method: string, body?: unknown): Promise<boolean> {
  try {
    const res = await fetch(path, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function SongSettings() {
  const { settings, update, canEdit } = useSettings();
  const [data, setData] = useState<SongsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [over, setOver] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const [testAt, setTestAt] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const queue = useRef<{ key: string; file: File }[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/songs", { cache: "no-store" });
      if (!res.ok) throw new Error();
      setData((await res.json()) as SongsResponse);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load
    void load();
    const again = () => void load();
    window.addEventListener(REMOTE_EVENT, again);
    return () => window.removeEventListener(REMOTE_EVENT, again);
  }, [load]);

  const patchUpload = (key: string, patch: Partial<Upload>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...patch } : u)));

  const pump = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    while (queue.current.length) {
      const { key, file } = queue.current.shift()!;
      patchUpload(key, { state: "sending" });
      const error = await sendFile(file, (sent) => patchUpload(key, { sent }));
      patchUpload(key, error ? { state: "failed", error: SONG_UPLOAD_TEXT[error] } : { state: "done", sent: file.size });
      if (!error) await load();
    }
    busy.current = false;
  }, [load]);

  const add = (files: FileList | File[]) => {
    const fresh: Upload[] = [];
    for (const file of [...files]) {
      const key = `${file.name}:${file.size}:${Math.random().toString(36).slice(2)}`;
      const upload: Upload = { key, name: file.name, bytes: file.size, sent: 0, state: "waiting" };
      if (!looksLikeSong(file)) Object.assign(upload, { state: "failed", error: SONG_UPLOAD_TEXT.not_audio });
      else if (file.size > SONG_LIMITS.fileBytes) Object.assign(upload, { state: "failed", error: SONG_UPLOAD_TEXT.too_big });
      else queue.current.push({ key, file });
      fresh.push(upload);
    }
    setUploads((list) => [...list.filter((u) => u.state !== "done"), ...fresh]);
    void pump();
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (canEdit && e.dataTransfer.files.length) add(e.dataTransfer.files);
  };

  const songs = data?.songs ?? [];
  const change = async (id: string, patch: { title?: string; lullaby?: boolean }) => {
    setData((d) => (d ? { ...d, songs: d.songs.map((s) => (s.id === id ? { ...s, ...patch } : s)) } : d));
    if (!(await call(`/api/songs/${id}`, "PATCH", patch))) void load();
  };
  const move = async (id: string, by: -1 | 1) => {
    const ids = songs.map((s) => s.id);
    const i = ids.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setData((d) => (d ? { ...d, songs: ids.map((x) => d.songs.find((s) => s.id === x)!) } : d));
    if (!(await call("/api/songs/order", "POST", { ids }))) void load();
  };
  const remove = async (id: string) => {
    setConfirmDelete(null);
    setData((d) => (d ? { ...d, songs: d.songs.filter((s) => s.id !== id), totalBytes: d.totalBytes - (d.songs.find((s) => s.id === id)?.bytes ?? 0) } : d));
    if (!(await call(`/api/songs/${id}`, "DELETE"))) void load();
  };

  const volume = draft ?? settings["music.volume"];
  const commit = () => {
    if (draft !== null && draft !== settings["music.volume"]) update({ "music.volume": draft });
    setDraft(null);
  };

  return (
    <section className={ui.group} aria-labelledby="settings-songs">
      <h2 id="settings-songs" className={ui.groupHead}>
        Songs
      </h2>
      <div className={ui.card}>
        {data && !data.configured && (
          <p className={styles.warn} role="status">
            Song storage isn&apos;t set up yet: the server needs the songs bucket&apos;s variables (see SPEC.md, Songs).
          </p>
        )}
        <div
          className={over ? styles.dropOver : styles.drop}
          onDragOver={(e) => {
            e.preventDefault();
            if (canEdit) setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <Icon name="upload" size={28} />
          <p className={styles.dropText}>Drop MP3 or M4A files here, as many as you like</p>
          <button type="button" className={ui.secondary} disabled={!canEdit} onClick={() => input.current?.click()}>
            Choose files
          </button>
          <input
            ref={input}
            name="songs"
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) add(e.target.files);
              e.target.value = "";
            }}
          />
          <p className={styles.hint}>
            {songs.length} of {SONG_LIMITS.count} songs · {sizeText(data?.totalBytes ?? 0)} of 500 MB · 50 MB a file at most
          </p>
        </div>

        {uploads.length > 0 && (
          <ul className={styles.uploads} aria-label="Uploads">
            {uploads.map((u) => (
              <li key={u.key} className={styles.upload}>
                <span className={styles.uploadName}>{u.name}</span>
                <span className={u.state === "failed" ? styles.uploadError : styles.uploadState}>
                  {u.state === "waiting" && "Waiting"}
                  {u.state === "sending" && `${Math.round((100 * u.sent) / Math.max(1, u.bytes))}%`}
                  {u.state === "done" && "Added"}
                  {u.state === "failed" && u.error}
                </span>
                <span className={styles.bar} aria-hidden>
                  <span
                    className={u.state === "failed" ? styles.barFailed : styles.barFill}
                    style={{ width: `${u.state === "done" || u.state === "failed" ? 100 : Math.round((100 * u.sent) / Math.max(1, u.bytes))}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}

        {failed && !data && <p className={styles.warn}>Couldn&apos;t load the songs. Check the connection.</p>}
        {songs.length > 0 && (
          <ol className={styles.list}>
            {songs.map((s, i) => (
              <SongRow
                key={s.id}
                song={s}
                first={i === 0}
                last={i === songs.length - 1}
                canEdit={canEdit}
                confirming={confirmDelete === s.id}
                onTitle={(title) => change(s.id, { title })}
                onLullaby={(lullaby) => change(s.id, { lullaby })}
                onMove={(by) => move(s.id, by)}
                onDelete={() => (confirmDelete === s.id ? remove(s.id) : setConfirmDelete(s.id))}
                onCancel={() => setConfirmDelete(null)}
              />
            ))}
          </ol>
        )}

        <label className={styles.row}>
          <span className={styles.label}>Music volume</span>
          <input
            name="music-volume"
            className={styles.slider}
            type="range"
            min={10}
            max={100}
            step={10}
            value={volume}
            disabled={!canEdit}
            onChange={(e) => setDraft(Number(e.target.value))}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
          <span className={styles.value}>{volume}%</span>
        </label>
        <div className={styles.foot}>
          <button
            type="button"
            className={`${ui.secondary} ${ui.wide}`}
            disabled={!canEdit || songs.length === 0}
            onClick={() => {
              const at = Date.now();
              update({ "music.test": at });
              setTestAt(at);
            }}
          >
            <Icon name="music_note" size={18} />
            Play a test song
          </button>
          <p className={styles.hint} role="status">
            {testAt
              ? `Sent at ${clockText(testAt)}. The kitchen screen plays the first song for 20 seconds at this volume, unless music is already on. If it shows "Sound off", tap the screen first.`
              : "Plays the first song on the kitchen screen for 20 seconds at this volume. The azan and announcements keep their own volumes."}
          </p>
        </div>
      </div>
    </section>
  );
}

function SongRow({
  song,
  first,
  last,
  canEdit,
  confirming,
  onTitle,
  onLullaby,
  onMove,
  onDelete,
  onCancel,
}: {
  song: Song;
  first: boolean;
  last: boolean;
  canEdit: boolean;
  confirming: boolean;
  onTitle: (t: string) => void;
  onLullaby: (on: boolean) => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(song.title);
  const [seen, setSeen] = useState(song.title);
  // A rename from elsewhere replaces the box's text (unless it's being typed in).
  if (song.title !== seen) {
    setSeen(song.title);
    setTitle(song.title);
  }
  const save = () => {
    const t = title.trim();
    if (!t) return setTitle(song.title);
    if (t !== song.title) onTitle(t);
  };
  return (
    <li className={styles.song}>
      <input
        name={`song-title-${song.id}`}
        aria-label="Song title"
        className={`${ui.input} ${styles.title}`}
        value={title}
        maxLength={SONG_LIMITS.title}
        disabled={!canEdit}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setTitle(song.title);
        }}
      />
      <span className={styles.size}>{sizeText(song.bytes)}</span>
      <span className={styles.lullaby}>
        <Icon name="bedtime" size={18} />
        <Switch label={`Lullaby: ${song.title}`} on={song.lullaby} disabled={!canEdit} onChange={onLullaby} />
      </span>
      <button type="button" className={ui.iconButton} aria-label="Move up" disabled={!canEdit || first} onClick={() => onMove(-1)}>
        <Icon name="arrow_upward" size={20} />
      </button>
      <button type="button" className={ui.iconButton} aria-label="Move down" disabled={!canEdit || last} onClick={() => onMove(1)}>
        <Icon name="arrow_downward" size={20} />
      </button>
      {confirming ? (
        <span className={styles.confirm}>
          <button type="button" className={ui.danger} onClick={onDelete}>
            Delete
          </button>
          <button type="button" className={ui.linkMuted} onClick={onCancel}>
            Keep
          </button>
        </span>
      ) : (
        <button type="button" className={ui.iconButton} aria-label={`Delete ${song.title}`} disabled={!canEdit} onClick={onDelete}>
          <Icon name="delete" size={20} />
        </button>
      )}
    </li>
  );
}
