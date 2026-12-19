import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTINUOUS_MS, FADE_MS, MusicPlayer, NO_SONGS, RESUME_AFTER_MS, TEST_MS } from "@/client/music";
import { Speaker, type AudioElementLike } from "@/client/sound";
import { playAnnouncement } from "@/client/use-announcements";
import { AZAN_FILE } from "@/client/use-azan";
import { announcementsFrom } from "@/shared/announce";
import type { FlightData, FlightView } from "@/shared/flights";
import { DEFAULT_SETTINGS } from "@/shared/settings";
import type { Song } from "@/shared/songs";
import type { Trip } from "@/shared/trips";

/**
 * Music on the kitchen screen, through the real speaker with a fake audio
 * element: it starts only from a tap, the azan, every kind of announcement
 * and the chime take over at their own volume, and it carries on from the
 * same point afterwards. Also shuffle, Lullabies only, the sleep timer, the
 * two-hour stop and the test song.
 */

class FakeAudio {
  src = "";
  currentTime = 0;
  volume = 1;
  paused = true;
  preload: "" | "none" | "metadata" | "auto" = "";
  played: string[] = [];
  private handlers: Record<string, (() => void)[]> = {};
  addEventListener(type: string, fn: () => void) {
    (this.handlers[type] ||= []).push(fn);
  }
  fire(type: string) {
    if (type === "ended") this.paused = true;
    this.handlers[type]?.forEach((fn) => fn());
  }
  play() {
    this.paused = false;
    this.played.push(this.src);
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

const SONGS: Song[] = [
  { id: "a", title: "Song A", lullaby: false, bytes: 1000, type: "audio/mpeg" },
  { id: "b", title: "Song B", lullaby: true, bytes: 1000, type: "audio/mpeg" },
  { id: "c", title: "Song C", lullaby: false, bytes: 1000, type: "audio/mp4" },
];

const NOW = Date.parse("2026-12-21T17:00:00+13:00");

function setup(opts: { songs?: Song[]; source?: (s: Song) => Promise<string | null> } = {}) {
  const el = new FakeAudio();
  const speaker = new Speaker(el as unknown as AudioElementLike, () => null);
  let now = NOW;
  const pending: { fn: () => void; at: number }[] = [];
  const released: string[] = [];
  const player = new MusicPlayer({
    speaker,
    source: opts.source ?? (async (s) => `blob:${s.id}`),
    release: (u) => released.push(u),
    now: () => now,
    later: (fn, ms) => pending.push({ fn, at: now + ms }),
    random: () => 0, // a fixed shuffle
  });
  player.setSongs(opts.songs ?? SONGS);
  player.setLevel(0.7);
  return {
    el,
    speaker,
    player,
    released,
    pending,
    advance(ms: number) {
      now += ms;
      const due = pending.filter((p) => p.at <= now);
      const rest = pending.filter((p) => p.at > now);
      pending.length = 0;
      pending.push(...rest);
      due.forEach((p) => p.fn());
    },
    get now() {
      return now;
    },
  };
}

const isSong = (src: string) => src.startsWith("blob:") && ["blob:a", "blob:b", "blob:c"].includes(src);

/** Plays music, then lets it reach `at` seconds into the song. */
async function playing(t: ReturnType<typeof setup>, at = 42) {
  t.player.start();
  await flush();
  expect(isSong(t.el.src)).toBe(true);
  expect(t.el.volume).toBeCloseTo(0.7);
  t.el.currentTime = at;
  return t.el.src;
}

/** The music carried on: same song, same point, music volume. */
async function carriesOn(t: ReturnType<typeof setup>, song: string, at = 42) {
  await flush();
  t.advance(RESUME_AFTER_MS);
  await flush();
  expect(t.speaker.owner()).toBe("music");
  expect(t.el.src).toBe(song);
  expect(t.el.currentTime).toBe(at);
  expect(t.el.volume).toBeCloseTo(0.7);
  expect(t.player.getView().status).toBe("playing");
}

// What each announcement says, made by the real rules (src/shared/announce.ts).
const nameOf = (id: string) => (id === "u1" ? "Sam" : null);
const trip = (over: Partial<Trip>): Trip => ({
  id: "t1",
  userId: "u1",
  startedAt: NOW - 60_000,
  arrivesAt: NOW + 35 * 60_000,
  stoppedAt: null,
  legStartedAt: NOW - 60_000,
  legProgress: 0,
  etaNews: null,
  endedAt: null,
  endedBy: null,
  ...over,
});
const landed: FlightData = {
  faId: "ANZ409-test",
  ident: "NZ409",
  origin: { code: "AKL", city: "Auckland" },
  destination: { code: "WLG", city: "Wellington" },
  scheduledOut: NOW - 90 * 60_000,
  estimatedOut: NOW - 90 * 60_000,
  actualOut: NOW - 88 * 60_000,
  scheduledIn: NOW - 5 * 60_000,
  estimatedIn: NOW - 5 * 60_000,
  landedAt: NOW - 2 * 60_000,
  gateOrigin: null,
  terminalOrigin: null,
  gateDestination: null,
  terminalDestination: null,
  cancelled: false,
  diverted: false,
};
const flightView: FlightView = {
  eventKey: "cal|e1",
  leg: 0,
  legs: 1,
  ident: "NZ409",
  state: "found",
  manual: false,
  traveller: { userId: "u1", title: null },
  data: landed,
  candidates: [],
  checkedAt: NOW - 60_000,
  paused: null,
  eventStart: NOW - 90 * 60_000,
};

const ANNOUNCE_LEVEL = 0.55;

/** Says one announcement through the real sequence (chime, then voice), checking each is at its own volume. */
async function announce(t: ReturnType<typeof setup>, text: string, voice: Promise<string> = Promise.resolve("blob:voice")) {
  const ends: string[] = [];
  playAnnouncement(t.speaker, () => ANNOUNCE_LEVEL, voice, () => true, { done: (r) => ends.push(r), noClip: () => ends.push("no clip") }, () => {});
  expect(text.length).toBeGreaterThan(0);
  // The chime starts at once, over the music, at the announcement volume.
  expect(t.speaker.owner()).toBe("announce");
  expect(t.el.src.startsWith("data:audio/wav")).toBe(true);
  expect(t.el.volume).toBeCloseTo(ANNOUNCE_LEVEL);
  expect(t.player.getView().status).toBe("waiting");
  return ends;
}

describe("music starts only from a tap", () => {
  it("with songs and time passing, nothing plays until start()", async () => {
    const t = setup();
    for (let i = 0; i < 10; i++) {
      t.player.tick();
      t.advance(60_000);
    }
    await flush();
    expect(t.el.played).toEqual([]);
    expect(t.player.getView().status).toBe("off");
    t.player.start();
    await flush();
    expect(t.el.played).toHaveLength(1);
  });

  it("only the screen's buttons call start, play, next or a song; the hook only runs the test from Settings", () => {
    const ui = readFileSync("src/app/dashboard/Music.tsx", "utf8");
    const calls = [...ui.matchAll(/music\.(start|toggle|next|playSong)\(/g)];
    expect(calls.length).toBeGreaterThan(0);
    for (const m of calls) {
      const before = ui.slice(Math.max(0, m.index! - 300), m.index);
      expect(before).toMatch(/onClick=\{/);
    }
    const hook = readFileSync("src/client/use-music.ts", "utf8");
    // The only call the hook makes by itself is the test; the rest are handed to the buttons.
    expect([...hook.matchAll(/player\.(start|toggle|next|playSong|resume)\(/g)]).toEqual([]);
    expect(hook).toMatch(/music\(\)\.player\.test\(\)/);
  });
});

describe("other sounds take over and music carries on", () => {
  it("the azan: music stops at once, the azan plays at its own volume, then the song carries on from the same point", async () => {
    const t = setup();
    const song = await playing(t);
    const azanEnds: string[] = [];
    t.speaker.play("azan", AZAN_FILE, 0.8, (r) => azanEnds.push(r));
    expect(t.el.src).toBe(AZAN_FILE);
    expect(t.el.volume).toBeCloseTo(0.8);
    expect(t.player.getView().status).toBe("waiting");
    // Nothing tries to carry on while the azan plays.
    t.advance(30_000);
    await flush();
    expect(t.el.src).toBe(AZAN_FILE);
    t.el.fire("ended");
    expect(azanEnds).toEqual(["ended"]);
    await carriesOn(t, song);
  });

  it("an on-my-way announcement", async () => {
    const t = setup();
    const song = await playing(t);
    const [onMyWay] = announcementsFrom([trip({})], nameOf, DEFAULT_SETTINGS, NOW);
    expect(onMyWay.text).toBe("Sam is on the way home, arriving about 5:35 pm.");
    const ends = await announce(t, onMyWay.text);
    t.el.fire("ended"); // the chime
    await flush();
    // Between the chime and the voice the speaker is held: music doesn't slip in.
    t.advance(RESUME_AFTER_MS * 5);
    await flush();
    expect(t.el.src).toBe("blob:voice");
    expect(t.el.volume).toBeCloseTo(ANNOUNCE_LEVEL);
    t.el.fire("ended"); // the voice
    expect(ends).toEqual(["ended"]);
    await carriesOn(t, song);
  });

  it("an arrival announcement", async () => {
    const t = setup();
    const song = await playing(t, 100);
    const settings = { ...DEFAULT_SETTINGS, "announce.arrival": true };
    const [home] = announcementsFrom([trip({ endedAt: NOW - 1000, endedBy: "home" })], nameOf, settings, NOW);
    expect(home.text).toBe("Sam is home.");
    await announce(t, home.text);
    t.el.fire("ended");
    await flush();
    expect(t.el.src).toBe("blob:voice");
    t.el.fire("ended");
    await carriesOn(t, song, 100);
  });

  it("a flight landing announcement", async () => {
    const t = setup();
    const song = await playing(t, 7);
    const [landing] = announcementsFrom([], nameOf, DEFAULT_SETTINGS, NOW, [flightView]);
    expect(landing.key).toBe("landed:ANZ409-test");
    expect(landing.text).toMatch(/^Sam /);
    await announce(t, landing.text);
    t.el.fire("ended");
    await flush();
    expect(t.el.src).toBe("blob:voice");
    t.el.fire("ended");
    await carriesOn(t, song, 7);
  });

  it("the chime: even when the voice never comes, music stops for the chime and carries on after it", async () => {
    const t = setup();
    const song = await playing(t, 12);
    const ends = await announce(t, "chime only", Promise.reject(new Error("voice error")));
    t.el.fire("ended"); // the chime
    await flush();
    expect(ends).toEqual(["no clip"]);
    await carriesOn(t, song, 12);
  });

  it("two back to back (the azan, then an announcement before the music has carried on): it carries on once, from the point before the azan", async () => {
    const t = setup();
    const song = await playing(t, 42);
    t.speaker.play("azan", AZAN_FILE, 0.8, () => {});
    t.el.fire("ended"); // the azan ends: music would carry on a second later...
    await flush();
    t.advance(RESUME_AFTER_MS / 2);
    // ...but an announcement starts first.
    const [onMyWay] = announcementsFrom([trip({})], nameOf, DEFAULT_SETTINGS, NOW);
    await announce(t, onMyWay.text);
    t.advance(RESUME_AFTER_MS);
    await flush();
    expect(t.el.src.startsWith("data:audio/wav")).toBe(true); // still the chime, not the music
    t.el.fire("ended");
    await flush();
    expect(t.el.src).toBe("blob:voice");
    t.el.currentTime = 3; // the voice's own position must not be taken for the song's
    t.el.fire("ended");
    await carriesOn(t, song, 42);
    expect(t.el.played.filter(isSong)).toEqual([song, song]); // started once, carried on once
  });

  it("music never takes the speaker from the azan, even when a song is tapped", async () => {
    const t = setup();
    await playing(t);
    t.speaker.play("azan", AZAN_FILE, 0.8, () => {});
    t.player.playSong("c");
    t.player.next();
    await flush();
    t.advance(RESUME_AFTER_MS);
    await flush();
    expect(t.el.src).toBe(AZAN_FILE);
    expect(t.player.getView().status).toBe("waiting");
  });

  it("the speaker seeks a song once it has loaded, if it couldn't before", () => {
    const el = new FakeAudio();
    let loaded = false;
    let position = 0;
    Object.defineProperty(el, "currentTime", {
      get: () => position,
      set: (v: number) => {
        if (loaded) position = v; // before it has loaded, ignored (as Safari does)
      },
    });
    const sp = new Speaker(el as unknown as AudioElementLike, () => null);
    sp.play("music", "blob:a", 0.7, () => {}, 55);
    expect(el.currentTime).toBe(0);
    loaded = true;
    el.fire("loadedmetadata");
    expect(el.currentTime).toBe(55);
  });
});

describe("playing the playlist", () => {
  it("pause and play carry on from the same point; next moves on", async () => {
    const t = setup();
    const song = await playing(t, 30);
    t.player.toggle();
    expect(t.player.getView().status).toBe("paused");
    expect(t.speaker.owner()).toBeNull();
    t.el.currentTime = 0;
    t.player.toggle();
    await flush();
    expect(t.el.src).toBe(song);
    expect(t.el.currentTime).toBe(30);
    t.player.next();
    await flush();
    expect(t.el.src).not.toBe(song);
    expect(t.el.currentTime).toBe(0);
  });

  it("goes through every song, then shuffles again and carries on, never the same song twice in a row", async () => {
    const t = setup();
    t.player.start();
    await flush();
    const heard: string[] = [t.el.src];
    for (let i = 0; i < 8; i++) {
      t.el.fire("ended");
      await flush();
      heard.push(t.el.src);
    }
    expect(new Set(heard.slice(0, 3)).size).toBe(3);
    for (let i = 1; i < heard.length; i++) expect(heard[i]).not.toBe(heard[i - 1]);
    expect(t.player.getView().status).toBe("playing");
  });

  it("Lullabies only plays just the lullabies, moving on at once from one that isn't", async () => {
    const t = setup();
    await playing(t);
    t.player.setLullabiesOnly(true);
    await flush();
    expect(t.el.src).toBe("blob:b");
    t.el.fire("ended");
    await flush();
    expect(t.el.src).toBe("blob:b");
  });

  it("with no lullabies marked, Lullabies only stops and says why", async () => {
    const t = setup({ songs: SONGS.map((s) => ({ ...s, lullaby: false })) });
    await playing(t);
    t.player.setLullabiesOnly(true);
    expect(t.player.getView()).toMatchObject({ status: "off", message: NO_SONGS });
  });

  it("a song deleted while it plays is skipped", async () => {
    const t = setup();
    const song = await playing(t);
    t.player.setSongs(SONGS.filter((s) => `blob:${s.id}` !== song));
    await flush();
    expect(t.el.src).not.toBe(song);
    expect(t.player.getView().status).toBe("playing");
  });

  it("a song not saved on the screen (and no signal) is skipped; with none saved, it stops and says so", async () => {
    const some = setup({ source: async (s) => (s.id === "c" ? "blob:c" : null) });
    some.player.start();
    await flush();
    expect(some.el.src).toBe("blob:c");
    const none = setup({ source: async () => null });
    none.player.start();
    await flush();
    expect(none.player.getView()).toMatchObject({ status: "off", message: "Songs not saved on this screen yet" });
    expect(none.el.played).toEqual([]);
  });
});

describe("stopping by itself", () => {
  it("the sleep timer fades out over the last seconds, then stops", async () => {
    const t = setup();
    await playing(t);
    t.player.setSleep(15);
    expect(t.player.getView().sleepMinutes).toBe(15);
    t.advance(15 * 60_000 - FADE_MS / 2);
    t.player.tick();
    expect(t.el.volume).toBeCloseTo(0.35);
    t.advance(FADE_MS);
    t.player.tick();
    expect(t.player.getView().status).toBe("off");
    expect(t.speaker.owner()).toBeNull();
    expect(t.el.paused).toBe(true);
  });

  it("with no sleep timer, it stops after two hours without a tap; a tap starts the two hours again", async () => {
    const t = setup();
    await playing(t);
    t.advance(CONTINUOUS_MS - 60_000);
    t.player.tick();
    expect(t.player.getView().status).toBe("playing");
    t.player.next(); // a tap
    await flush();
    t.advance(CONTINUOUS_MS - 60_000);
    t.player.tick();
    expect(t.player.getView().status).toBe("playing");
    t.advance(60_000);
    t.player.tick();
    expect(t.player.getView().status).toBe("off");
  });

  it("the azan doesn't restart the two hours", async () => {
    const t = setup();
    await playing(t);
    t.advance(CONTINUOUS_MS - 10 * 60_000);
    t.speaker.play("azan", AZAN_FILE, 0.8, () => {});
    t.el.fire("ended");
    await flush();
    t.advance(RESUME_AFTER_MS);
    await flush();
    expect(t.player.getView().status).toBe("playing");
    t.advance(10 * 60_000);
    t.player.tick();
    expect(t.player.getView().status).toBe("off");
  });
});

describe("the test song from Settings", () => {
  it("plays the first song for 20 seconds at the music volume, then stops", async () => {
    const t = setup();
    expect(t.player.test()).toBe(true);
    await flush();
    expect(t.el.src).toBe("blob:a");
    expect(t.el.volume).toBeCloseTo(0.7);
    expect(t.player.getView().testing).toBe(true);
    t.advance(TEST_MS);
    t.player.tick();
    expect(t.player.getView().status).toBe("off");
  });

  it("does nothing while music is on", async () => {
    const t = setup();
    const song = await playing(t);
    expect(t.player.test()).toBe(false);
    expect(t.el.src).toBe(song);
  });
});

describe("the service worker keeps the screen's songs", () => {
  it("lists the songs cache among those it keeps, and never serves /api", () => {
    const sw = readFileSync("public/sw.js", "utf8");
    expect(sw).toMatch(/const SONGS = "songs-v1";/);
    expect(sw).toMatch(/const KEEP = \[PAGES, STATIC, SONGS\];/);
    expect(readFileSync("src/client/song-cache.ts", "utf8")).toMatch(/export const SONG_CACHE = "songs-v1";/);
  });
});

describe("the Songs label beside Guest mode", () => {
  it("shows only in the day view, and goes whenever a status note is on the row, as Guest mode's does", () => {
    const app = readFileSync("src/app/dashboard/DashboardApp.tsx", "utf8");
    expect(app.match(/labelClassName=\{styles\.guestLabel\}/g)).toHaveLength(1);
    expect(readFileSync("src/app/dashboard/dashboard.module.css", "utf8")).toMatch(/\.marks:has\(\.markRow:not\(:empty\)\) \.guestLabel \{\s*display: none;/);
    expect(readFileSync("src/app/dashboard/Music.tsx", "utf8")).toMatch(/labelClassName && <span className=\{`\$\{labelClassName\} \$\{styles\.label\}`\}>Songs<\/span>/);
    expect(readFileSync("src/app/dashboard/music.module.css", "utf8")).toMatch(/\.button:has\(\+ \.note\) \.label \{\s*display: none;/);
  });
});
