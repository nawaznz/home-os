import { songFileUrl, type Song } from "@/shared/songs";

/**
 * The kitchen screen's own copy of every song, so music plays with no signal.
 *
 * - Kept in the page's cache storage ("songs-v1"), one entry per song. The
 *   service worker keeps this cache across updates and never serves from it:
 *   Safari plays media from a service worker unreliably, so a song is played
 *   from an in-memory copy of the cached file instead.
 * - After each change to the playlist it deletes copies of songs that are
 *   gone and downloads the missing ones, one at a time. If the iPad has
 *   cleared its storage, the next check downloads them all again.
 * - It asks the browser to keep its storage ("persistent"), which an
 *   installed Home Screen app is usually granted.
 * - If storage is full, it stops and says how many are not saved; those
 *   still play from the network while there is a signal.
 */

export const SONG_CACHE = "songs-v1";

export type CacheState = { saved: number; total: number; full: boolean; downloading: boolean };

type CacheApi = Pick<CacheStorage, "open">;

export class SongCache {
  private state: CacheState = { saved: 0, total: 0, full: false, downloading: false };
  private listeners = new Set<() => void>();
  private run = 0;
  private persistAsked = false;

  private readonly caches: CacheApi | null;
  private readonly http: typeof fetch;
  private readonly online: () => boolean;

  constructor(caches?: CacheApi | null, http?: typeof fetch, online?: () => boolean) {
    this.caches = caches !== undefined ? caches : browserCaches();
    this.http = http ?? ((...a) => fetch(...a));
    this.online = online ?? (() => typeof navigator === "undefined" || navigator.onLine !== false);
  }

  getState = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(patch: Partial<CacheState>) {
    const next = { ...this.state, ...patch };
    if ((Object.keys(next) as (keyof CacheState)[]).every((k) => next[k] === this.state[k])) return;
    this.state = next;
    this.listeners.forEach((fn) => fn());
  }

  /** Brings the copies in line with the playlist. A newer call stops an older one. */
  async refresh(songs: Song[]): Promise<void> {
    const run = ++this.run;
    if (!this.caches) return this.set({ saved: 0, total: songs.length, full: false, downloading: false });
    const cache = await this.caches.open(SONG_CACHE);
    const wanted = new Map(songs.map((s) => [new URL(songFileUrl(s.id), base()).href, s]));
    const have = new Set<string>();
    for (const req of await cache.keys()) {
      if (wanted.has(req.url)) have.add(req.url);
      else await cache.delete(req);
    }
    if (run !== this.run) return;
    const missing = [...wanted.keys()].filter((u) => !have.has(u));
    this.set({ saved: have.size, total: songs.length, full: false, downloading: missing.length > 0 && this.online() });
    if (missing.length === 0 || !this.online()) return this.set({ downloading: false });
    if (!this.persistAsked) {
      this.persistAsked = true;
      void navigator.storage?.persist?.().catch(() => false);
    }
    let saved = have.size;
    for (const url of missing) {
      if (run !== this.run) return;
      try {
        const res = await this.http(url, { cache: "no-store", credentials: "same-origin" });
        if (!res.ok) continue;
        await cache.put(url, res);
        saved++;
        this.set({ saved });
      } catch (err) {
        if (isQuotaError(err)) return this.set({ full: true, downloading: false });
        if (!this.online()) break;
      }
    }
    if (run === this.run) this.set({ downloading: false });
  }

  /** A playable address: this screen's copy, else the server's (while there is a signal), else null. */
  async source(song: Song): Promise<string | null> {
    const url = new URL(songFileUrl(song.id), base()).href;
    if (this.caches) {
      try {
        const cache = await this.caches.open(SONG_CACHE);
        const hit = await cache.match(url);
        if (hit) {
          const blob = await hit.blob();
          return URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: song.type }));
        }
      } catch {
        // Fall through to the network.
      }
    }
    return this.online() ? songFileUrl(song.id) : null;
  }
}

/** Lets go of an in-memory copy (addresses that aren't one are left alone). */
export function releaseSource(url: string) {
  if (url.startsWith("blob:")) URL.revokeObjectURL(url);
}

function browserCaches(): CacheApi | null {
  if (typeof window === "undefined") return null;
  return typeof window.caches === "undefined" ? null : window.caches;
}

function base(): string {
  return typeof location !== "undefined" ? location.origin : "http://localhost";
}

function isQuotaError(err: unknown): boolean {
  return err instanceof DOMException && (err.name === "QuotaExceededError" || err.code === 22);
}
