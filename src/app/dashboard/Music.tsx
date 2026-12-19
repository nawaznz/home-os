"use client";

import type { PointerEvent } from "react";
import { Icon } from "@/components/Icon";
import { SLEEP_MINUTES } from "@/client/music";
import type { Music } from "@/client/use-music";
import { clockText } from "@/shared/prayer";
import styles from "./music.module.css";

/**
 * Music on the kitchen screen: a small button beside Guest mode, and while
 * music is on, a slim bar in its place (title, pause, next). A tap on the
 * bar's title opens the Music overlay. Nothing here plays by itself.
 */

/** Taps here must not count as a tap on the screen (night peek, closing things). */
const keep = (e: PointerEvent) => e.stopPropagation();

/**
 * `labelClassName` adds the word "Songs" beside the note (the day view only, beside Guest mode). That class
 * hides it whenever a status note is on the row, as Guest mode's label does; the button's own note hides it too.
 */
export function MusicButton({ music, unlock, labelClassName }: { music: Music; unlock: () => void; labelClassName?: string }) {
  if (music.songs.length === 0) return null;
  return (
    <>
      <button
        type="button"
        className={styles.button}
        aria-label="Play music"
        title="Play music"
        onPointerDown={keep}
        onClick={() => {
          unlock();
          music.start();
        }}
      >
        <Icon name="music_note" size={16} />
        {labelClassName && <span className={`${labelClassName} ${styles.label}`}>Songs</span>}
      </button>
      {music.view.message && (
        <span className={styles.note} role="status">
          {music.view.message}
        </span>
      )}
    </>
  );
}

export function MusicBar({ music, unlock, onOpen }: { music: Music; unlock: () => void; onOpen: () => void }) {
  const { view } = music;
  const paused = view.status === "paused";
  return (
    <div className={styles.bar} role="group" aria-label="Music">
      <button type="button" className={styles.barTitle} onPointerDown={keep} onClick={onOpen} aria-label={`Music: ${view.song?.title ?? "starting"}. Open`}>
        <Icon name="music_note" size={16} />
        <span className={styles.title}>{view.testing ? "Test song" : (view.song?.title ?? "Starting…")}</span>
      </button>
      <button
        type="button"
        className={styles.barButton}
        aria-label={paused ? "Play" : "Pause"}
        onPointerDown={keep}
        onClick={() => {
          unlock();
          music.toggle();
        }}
      >
        <Icon name={paused ? "play_arrow" : "pause"} size={20} />
      </button>
      <button
        type="button"
        className={styles.barButton}
        aria-label="Next song"
        onPointerDown={keep}
        onClick={() => {
          unlock();
          music.next();
        }}
      >
        <Icon name="skip_next" size={20} />
      </button>
    </div>
  );
}

/** The inside of the Music overlay: big buttons, Lullabies only, the sleep timer and the songs. */
export function MusicPanel({ music, unlock, onClose }: { music: Music; unlock: () => void; onClose: () => void }) {
  const { view, songs, cache } = music;
  const on = view.status !== "off";
  const paused = view.status === "paused" || view.status === "off";
  const lullabies = songs.filter((s) => s.lullaby).length;
  const shown = view.lullabiesOnly ? songs.filter((s) => s.lullaby) : songs;
  const sleepMinutes = view.sleepMinutes;
  const tap = (fn: () => void) => () => {
    unlock();
    fn();
  };
  return (
    <div className={styles.panel}>
      <div className={styles.now}>
        <p className={styles.nowTitle}>{on ? (view.testing ? "Test song" : (view.song?.title ?? "Starting…")) : "Music is off"}</p>
        <p className={styles.nowHint}>
          {view.status === "waiting"
            ? "Paused for the azan or an announcement; it carries on afterwards"
            : view.sleepAt !== null && on
              ? `Stops at ${clockText(view.sleepAt)}`
              : on
                ? "Shuffled. Stops by itself after two hours"
                : `${songs.length} ${songs.length === 1 ? "song" : "songs"}, played on shuffle`}
        </p>
      </div>
      <div className={styles.controls}>
        <button type="button" className={styles.big} onClick={tap(() => (on ? music.toggle() : music.start()))}>
          <Icon name={paused ? "play_arrow" : "pause"} size={36} />
          {paused ? "Play" : "Pause"}
        </button>
        <button type="button" className={styles.big} onClick={tap(() => music.next())}>
          <Icon name="skip_next" size={36} />
          Next
        </button>
        <button
          type="button"
          className={styles.big}
          disabled={!on}
          onClick={() => {
            music.stop();
            onClose();
          }}
        >
          <Icon name="stop" size={36} />
          Stop
        </button>
      </div>
      <div className={styles.options}>
        <button
          type="button"
          className={view.lullabiesOnly ? styles.chipOn : styles.chip}
          aria-pressed={view.lullabiesOnly}
          disabled={lullabies === 0}
          onClick={() => music.setLullabiesOnly(!view.lullabiesOnly)}
        >
          <Icon name="bedtime" size={20} />
          Lullabies only{lullabies === 0 ? " (none marked)" : ""}
        </button>
        <span className={styles.optionsLabel}>Sleep timer</span>
        <button type="button" className={sleepMinutes === null ? styles.chipOn : styles.chip} aria-pressed={sleepMinutes === null} onClick={() => music.setSleep(null)}>
          Off
        </button>
        {SLEEP_MINUTES.map((m) => (
          <button key={m} type="button" className={sleepMinutes === m ? styles.chipOn : styles.chip} aria-pressed={sleepMinutes === m} onClick={() => music.setSleep(m)}>
            {m} min
          </button>
        ))}
      </div>
      <ol className={styles.list}>
        {shown.map((s) => {
          const current = view.song?.id === s.id && on;
          return (
            <li key={s.id}>
              <button type="button" className={current ? styles.songOn : styles.song} aria-current={current || undefined} onClick={tap(() => music.playSong(s.id))}>
                <Icon name={current ? "volume_up" : "music_note"} size={20} />
                <span className={styles.songTitle}>{s.title}</span>
                {s.lullaby && <Icon name="bedtime" size={18} className={styles.lullaby} />}
              </button>
            </li>
          );
        })}
      </ol>
      <p className={styles.saved}>
        {cache.full
          ? `The iPad is out of room: ${cache.saved} of ${cache.total} songs saved on this screen. The rest play only with a signal.`
          : cache.saved < cache.total
            ? `${cache.saved} of ${cache.total} songs saved on this screen${cache.downloading ? ", saving the rest" : ". The rest are saved when there's a signal"}.`
            : `All ${cache.total} songs saved on this screen: they play without a signal.`}
      </p>
    </div>
  );
}
