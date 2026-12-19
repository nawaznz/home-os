/**
 * Songs: one playlist of children's songs, played on the kitchen screen.
 * The files are kept in a private storage bucket (src/server/songs); the
 * kitchen screen keeps its own copy of each so it plays without a signal.
 */

export const SONG_LIMITS = {
  /** Songs in the playlist. */
  count: 60,
  /** All the files together. */
  totalBytes: 500 * 1024 * 1024,
  /** One file. */
  fileBytes: 50 * 1024 * 1024,
  /** A title, in characters. */
  title: 120,
} as const;

export type SongType = "audio/mpeg" | "audio/mp4";

export type Song = {
  id: string;
  title: string;
  lullaby: boolean;
  bytes: number;
  type: SongType;
};

export type SongsResponse = {
  songs: Song[];
  totalBytes: number;
  /** False when no storage is set up (the bucket's variables are missing). */
  configured: boolean;
};

/** Why an upload was refused. */
export type SongUploadError =
  | "not_set_up"
  | "too_many"
  | "too_big"
  | "full"
  | "not_audio"
  | "protected"
  | "rate"
  | "server";

export const SONG_UPLOAD_TEXT: Record<SongUploadError, string> = {
  not_set_up: "Song storage isn't set up yet",
  too_many: `The playlist is full (${SONG_LIMITS.count} songs)`,
  too_big: "Too big (50 MB at most)",
  full: "Not enough room left (500 MB in all)",
  not_audio: "Not an MP3 or M4A file",
  protected: "Copy-protected; it can't be played here",
  rate: "Too many uploads; try again in an hour",
  server: "Couldn't upload; try again",
};

/** The address a song's file is served from (to signed-in or paired devices only). */
export const songFileUrl = (id: string) => `/api/songs/${id}/file`;

/** A title from a file name: no extension, no leading track number, underscores as spaces. */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[a-z0-9]{2,4}$/i, "");
  const cleaned = base
    .replace(/[_]+/g, " ")
    // A track number: "01 - ", "3. ", "02 " (but not the 7 in "7 Little Steps").
    .replace(/^\s*(?:\d{1,3}\s*[-._)]\s*|0\d\s+)(?=\S)/, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleanTitle(cleaned || base) || "Untitled song";
}

/** Trimmed, one line, at most SONG_LIMITS.title characters. */
export function cleanTitle(title: string): string {
  // Control characters become spaces, so a title is always one plain line.
  return title.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, SONG_LIMITS.title);
}

/** "12.4 MB". */
export function sizeText(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}
