import { z } from "zod";
import { GUEST_BACKGROUNDS, isGuestMark } from "./guest";
import { BIN_KINDS } from "./bins";
import type { Clock } from "./sync/types";

/**
 * Household settings, kept as a flat map so each one is last-writer-wins on
 * its own (two adults changing different settings at once both keep theirs).
 * Missing keys take the default below. Only the adults can change them.
 */

export const PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"] as const;
export type Prayer = (typeof PRAYERS)[number];
/** The five prayers plus sunrise, which is shown but never has an azan. */
export const TIMES = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"] as const;
export type PrayerTime = (typeof TIMES)[number];

export const METHODS = [
  "MoonsightingCommittee",
  "MuslimWorldLeague",
  "NorthAmerica",
  "Egyptian",
  "Karachi",
  "UmmAlQura",
  "Dubai",
  "Kuwait",
  "Qatar",
  "Singapore",
  "Turkey",
  "Tehran",
] as const;
export type Method = (typeof METHODS)[number];

export const METHOD_LABEL: Record<Method, string> = {
  MoonsightingCommittee: "Moonsighting Committee",
  MuslimWorldLeague: "Muslim World League",
  NorthAmerica: "ISNA (North America)",
  Egyptian: "Egyptian General Authority",
  Karachi: "University of Islamic Sciences, Karachi",
  UmmAlQura: "Umm al-Qura, Makkah",
  Dubai: "Dubai",
  Kuwait: "Kuwait",
  Qatar: "Qatar",
  Singapore: "Singapore",
  Turkey: "Diyanet, Turkey",
  Tehran: "Institute of Geophysics, Tehran",
};

/** Looks an adult can preview on the kitchen screen. */
export const PREVIEW_LOOKS = ["morning", "day", "evening", "night", "ramadan"] as const;
export type PreviewLook = (typeof PREVIEW_LOOKS)[number];

export type Location = { lat: number; lon: number; label: string };

export const GUEST_MESSAGE_MAX = 80;

const nudge = z.union([z.literal(-1), z.literal(0), z.literal(1)]);
const minutes = z.number().int().min(-30).max(30);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Every setting, its validation and its default. */
export const SETTING_SCHEMAS = {
  location: z
    .object({
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      label: z.string().trim().min(1).max(120),
    })
    .nullable(),
  "prayer.method": z.enum(METHODS),
  "prayer.asr": z.enum(["hanafi", "shafi"]),
  "prayer.offset.fajr": minutes,
  "prayer.offset.sunrise": minutes,
  "prayer.offset.dhuhr": minutes,
  "prayer.offset.asr": minutes,
  "prayer.offset.maghrib": minutes,
  "prayer.offset.isha": minutes,
  "azan.enabled": z.boolean(),
  "azan.fajr": z.boolean(),
  "azan.dhuhr": z.boolean(),
  "azan.asr": z.boolean(),
  "azan.maghrib": z.boolean(),
  "azan.isha": z.boolean(),
  /** Loudness on the kitchen screen, 10 to 100 percent. */
  "azan.volume": z.number().int().min(10).max(100),
  /** Play only the first 30 seconds, fading out. */
  "azan.short": z.boolean(),
  /** When an adult last pressed "Test azan now" (ms); the kitchen screen plays it once, soon after. */
  "azan.test": z.number().int().positive().nullable(),
  /** Show one look on the kitchen screen until a time (ms), to check how it looks. */
  "dashboard.preview": z
    .object({ look: z.enum(PREVIEW_LOOKS), until: z.number().int().positive() })
    .nullable(),
  /** Moves the Hijri date (and so Ramadan) by a day for the local moon sighting. */
  "hijri.adjust": nudge,
  /** Moves Eid by a day on top of the Hijri nudge, for a 29-day month. */
  "eid.adjust": nudge,
  "ramadan.mode": z.enum(["auto", "on", "off"]),
  /** When the dashboard's night look starts. It ends at Fajr. */
  "night.start": hhmm,
  /** Guest mode: a welcome line instead of the one with the family's names ("" for the usual). */
  "guest.message": z.string().trim().max(GUEST_MESSAGE_MAX),
  "guest.weather": z.boolean(),
  "guest.prayer": z.boolean(),
  "guest.background": z.enum(GUEST_BACKGROUNDS),
  /** Guest mode stops the azan (a test from Settings still plays). */
  "guest.muteAzan": z.boolean(),
  /** When guest mode ends by itself (never sooner than 4 hours after it starts); null: when someone turns it off. */
  "guest.offAt": hhmm.nullable(),
  /** A subtle geometric pattern on the guest background (day and evening; the night look stays plain). */
  "guest.pattern": z.boolean(),
  /** An emoji or monogram beside the guest greeting; null for none. */
  "guest.mark": z
    .object({ kind: z.enum(["emoji", "monogram"]), text: z.string().trim().min(1).max(32) })
    .refine(isGuestMark, "not one emoji or a monogram of up to 4 letters")
    .nullable(),
  /** Bin collection, entered on a phone (no public council lookup exists); null: not set, no bin notices. */
  "bins.schedule": z
    .object({
      weekday: z.number().int().min(0).max(6),
      bins: z.partialRecord(
        z.enum(BIN_KINDS),
        z.object({ every: z.union([z.literal(1), z.literal(2)]), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
      ),
    })
    .nullable(),
  /** Usual collection dates moved a day later for a public holiday (set on a phone, past ones dropped on save). */
  "bins.later": z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(12),
  /** The morning brief look on the kitchen screen from 6 to 9 am. */
  "brief.enabled": z.boolean(),
  /** Planes overhead on the kitchen screen. */
  "planes.enabled": z.boolean(),
  /** How near home a plane must be, in kilometres. */
  "planes.radiusKm": z.number().int().min(1).max(25),
  /** Planes below this altitude (feet) are left out. */
  "planes.minAltitudeFt": z.number().int().min(0).max(30000),
  /** No planes between these times (may run past midnight). Equal times: no quiet hours. */
  "planes.quietStart": hhmm,
  "planes.quietEnd": hhmm,
  /** Planes show in guest mode only with this on. */
  "planes.showToGuests": z.boolean(),
  /** Group the grocery list by supermarket aisle (sorted in the background). Off: one list, and nothing is sorted. */
  "groceries.aisles": z.boolean(),
  /** The usual shop: Friday evening or Saturday morning. What is "due" is worked out against it. */
  "shop.day": z.enum(["friday", "saturday"]),
  /** When the shopping reminders go to the phones, local time. */
  "shop.thursdayAt": hhmm,
  "shop.fridayAt": hhmm,
  /** Speakers and organisers whose talks and classes always show in This weekend. */
  "weekend.always": z.array(z.string().trim().min(3).max(80)).max(40),
  /** The This weekend card shows in guest mode only with this on. */
  "weekend.showToGuests": z.boolean(),
  /** When Thursday's notification goes to the adults who turned it on, local time. */
  "weekend.notifyAt": hhmm,
  /** Say on the kitchen screen when someone starts a trip home ("On my way home"). */
  "announce.enabled": z.boolean(),
  /** Loudness of the chime and voice, 10 to 100 percent. */
  "announce.volume": z.number().int().min(10).max(100),
  /** No announcements between these times (may run past midnight). Equal times: no quiet hours. */
  "announce.quietStart": hhmm,
  "announce.quietEnd": hhmm,
  /** Say nothing while guest mode is on (the cars are hidden then anyway). */
  "announce.silentInGuest": z.boolean(),
  /** Also say "<Name> is home" when a trip ends at home. */
  "announce.arrival": z.boolean(),
  /** Also say "<Name> has landed in <City>." when a flight on the calendar lands. */
  "announce.flights": z.boolean(),
  /** "Test announcement" from a phone: when, and who pressed it (their name is used). Said once, soon after. */
  "announce.test": z.object({ at: z.number().int().positive(), userId: z.string().uuid() }).nullable(),
  /** Arrival by home Wi-Fi: accept a phone's call only from the network the kitchen screen is on. */
  "arrive.sameNetwork": z.boolean(),
  /** Songs on the kitchen screen: their volume (the azan and announcements keep their own). */
  "music.volume": z.number().int().min(10).max(100),
  /** When an adult last pressed "Play a test song" (ms); the kitchen screen plays one, soon after. */
  "music.test": z.number().int().positive().nullable(),
} as const;

export type SettingKey = keyof typeof SETTING_SCHEMAS;
export type SettingValues = { [K in SettingKey]: z.infer<(typeof SETTING_SCHEMAS)[K]> };

export const DEFAULT_SETTINGS: SettingValues = {
  location: null,
  "prayer.method": "MoonsightingCommittee",
  "prayer.asr": "hanafi",
  "prayer.offset.fajr": 0,
  "prayer.offset.sunrise": 0,
  "prayer.offset.dhuhr": 0,
  "prayer.offset.asr": 0,
  "prayer.offset.maghrib": 0,
  "prayer.offset.isha": 0,
  "azan.enabled": true,
  "azan.fajr": false,
  "azan.dhuhr": true,
  "azan.asr": true,
  "azan.maghrib": true,
  "azan.isha": false,
  "azan.volume": 80,
  "azan.short": false,
  "azan.test": null,
  "dashboard.preview": null,
  "hijri.adjust": 0,
  "eid.adjust": 0,
  "ramadan.mode": "auto",
  "night.start": "22:00",
  "guest.message": "",
  "guest.weather": true,
  "guest.prayer": true,
  "guest.background": "sand",
  "guest.muteAzan": false,
  "guest.offAt": "02:00",
  "guest.pattern": false,
  "guest.mark": null,
  "bins.schedule": null,
  "bins.later": [],
  "brief.enabled": true,
  "planes.enabled": true,
  "planes.radiusKm": 8,
  "planes.minAltitudeFt": 500,
  "planes.quietStart": "22:00",
  "planes.quietEnd": "07:00",
  "planes.showToGuests": false,
  "groceries.aisles": true,
  "shop.day": "friday",
  "shop.thursdayAt": "19:30",
  "shop.fridayAt": "15:00",
  "weekend.always": [],
  "weekend.showToGuests": false,
  "weekend.notifyAt": "18:00",
  "announce.enabled": true,
  "announce.volume": 70,
  "announce.quietStart": "22:00",
  "announce.quietEnd": "07:00",
  "announce.silentInGuest": true,
  "announce.arrival": false,
  "announce.flights": true,
  "announce.test": null,
  "arrive.sameNetwork": true,
  "music.volume": 70,
  "music.test": null,
};

/** Stored settings: only the keys someone has changed, each with the time of its change. */
export type Settings = { values: Partial<SettingValues>; clock: Clock };

export const emptySettings = (): Settings => ({ values: {}, clock: {} });

/** A change to some settings, checked key by key. Unknown keys are refused. */
export const settingsPatchSchema = z
  .object(
    Object.fromEntries(Object.entries(SETTING_SCHEMAS).map(([k, s]) => [k, s.optional()])) as {
      [K in SettingKey]: z.ZodOptional<(typeof SETTING_SCHEMAS)[K]>;
    },
  )
  .strict()
  .refine((p) => Object.keys(p).length > 0, "empty patch");

export type SettingsPatch = Partial<SettingValues>;

/** Every setting, with defaults filled in. Stored values that no longer validate fall back to the default. */
export function resolveSettings(settings: Settings | undefined | null): SettingValues {
  const out = { ...DEFAULT_SETTINGS } as Record<SettingKey, unknown>;
  for (const [key, value] of Object.entries(settings?.values ?? {})) {
    const schema = SETTING_SCHEMAS[key as SettingKey];
    if (schema && schema.safeParse(value).success) out[key as SettingKey] = value;
  }
  return out as SettingValues;
}

export const offsetKey = (t: PrayerTime) => `prayer.offset.${t}` as const;
export const azanKey = (p: Prayer) => `azan.${p}` as const;
