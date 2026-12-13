import { addDaysToDate, homeDate, homeInstant } from "./time";

/**
 * Guest mode: the kitchen screen shows a calm welcome (clock, date, greeting,
 * optional weather and prayer times) and nothing personal. The server holds
 * whether it is on; the look is in the household settings (`guest.*`).
 */

export const GUEST_BACKGROUNDS = ["sand", "sage", "dusk", "stone"] as const;
export type GuestBackground = (typeof GUEST_BACKGROUNDS)[number];
export const GUEST_BACKGROUND_LABEL: Record<GuestBackground, string> = {
  sand: "Sand",
  sage: "Sage",
  dusk: "Dusk",
  stone: "Stone",
};

/** Auto-off is never sooner than this after guest mode is turned on. */
export const MIN_GUEST_MS = 4 * 60 * 60_000;

export const GUEST_PIN_LENGTH = 4;
export const isGuestPin = (pin: unknown): pin is string => typeof pin === "string" && /^\d{4}$/.test(pin);

/** What every device is told. `until` is null while on with no auto-off. */
export type GuestState = { on: boolean; since: number | null; until: number | null; pinSet: boolean };

export const GUEST_OFF: GuestState = { on: false, since: null, until: null, pinSet: false };

/**
 * When guest mode turned on at `since` ends by itself: the first time the
 * clock in the household's zone reads `offAt` at least 4 hours after `since`.
 * Null `offAt` means "on until I turn it off".
 *
 * On the night the clocks go forward, a time that doesn't exist (2:00 to 2:59)
 * becomes the same time an hour later; on the night they go back, a time that
 * happens twice means the first one.
 */
export function guestEndsAt(since: number, offAt: string | null): number | null {
  if (offAt === null) return null;
  let day = homeDate(since);
  for (let i = 0; i < 4; i++) {
    const at = homeInstant(day, offAt).getTime();
    if (at >= since + MIN_GUEST_MS) return at;
    day = addDaysToDate(day, 1);
  }
  throw new Error("unreachable: an auto-off time always falls within two days");
}

/** Guest mode as of `now`, from when it was turned on (null: off) and the auto-off setting. */
export function guestStateAt(since: number | null, offAt: string | null, pinSet: boolean, now: number): GuestState {
  if (since === null) return { ...GUEST_OFF, pinSet };
  const until = guestEndsAt(since, offAt);
  if (until !== null && now >= until) return { ...GUEST_OFF, pinSet };
  return { on: true, since, until, pinSet };
}

/** True while `state` (as last told by the server) is still in force on this device's clock. */
export function guestActive(state: GuestState, now: number): boolean {
  return state.on && (state.until === null || now < state.until);
}

/** "02:00" → "2:00 am", for an auto-off time. */
export function offAtText(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const half = h < 12 ? "am" : "pm";
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${half}`;
}

/** A family mark beside the guest greeting: one emoji, or a monogram of up to 4 characters (such as "N&N"). */
export type GuestMark = { kind: "emoji" | "monogram"; text: string };

const graphemes = (text: string): string[] => [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)].map((s) => s.segment);

/** One emoji (a family emoji joined with zero-width joiners counts as one). */
export function isOneEmoji(text: string): boolean {
  const g = graphemes(text.trim());
  return g.length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g[0]);
}

/** Letters (any script) and "&", "." or "-", 1 to 4 of them, with at least one letter. */
export function isMonogram(text: string): boolean {
  const g = graphemes(text.trim());
  return g.length >= 1 && g.length <= 4 && g.every((c) => /^[\p{L}&.\-]$/u.test(c)) && g.some((c) => /\p{L}/u.test(c));
}

export function isGuestMark(mark: GuestMark): boolean {
  return mark.kind === "emoji" ? isOneEmoji(mark.text) : isMonogram(mark.text);
}
