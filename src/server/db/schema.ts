import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { customType } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();

/**
 * One household. `sync_version` is the household's change counter. Every write
 * transaction increments it with UPDATE, which takes a row lock held until commit,
 * so writes for one household are serialised and versions become visible in order.
 */
export const household = pgTable("household", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  homeAddress: text("home_address"),
  homeLat: doublePrecision("home_lat"),
  homeLon: doublePrecision("home_lon"),
  settings: jsonb("settings").notNull().default({}),
  /** When guest mode was turned on; null while it is off. Its end follows from the guest.offAt setting. */
  guestSince: ts("guest_since"),
  /** Argon2id hash of the 4-digit PIN that turns guest mode off on the kitchen screen. Never sent to any device. */
  guestPinHash: text("guest_pin_hash"),
  syncVersion: bigint("sync_version", { mode: "number" }).notNull().default(0),
  createdAt: createdAt(),
});

export const appUser = pgTable("app_user", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id").notNull().references(() => household.id),
  name: text("name").notNull(),
  /** Lower case. What the person types to sign in. */
  username: text("username").notNull().unique(),
  /** Argon2id hash. Never the password itself. */
  passwordHash: text("password_hash").notNull(),
  passwordChangedAt: ts("password_changed_at").notNull().defaultNow(),
  colour: text("colour"),
  createdAt: createdAt(),
});

/** Fixed-window counters for rate limiting, keyed by purpose and subject. */
export const rateLimit = pgTable("rate_limit", {
  key: text("key").primaryKey(),
  windowStart: ts("window_start").notNull(),
  count: integer("count").notNull(),
});

export const session = pgTable("session", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => appUser.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  createdAt: createdAt(),
});

/** A signed-in screen with no person attached, such as the wall dashboard. */
export const device = pgTable("device", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id").notNull().references(() => household.id),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  /** The public network the screen was last seen on, hashed (src/server/trips/arrive.ts); never the address itself. */
  networkHash: text("network_hash"),
  networkSeenAt: ts("network_seen_at"),
  revokedAt: ts("revoked_at"),
  createdAt: createdAt(),
});

/**
 * A personal arrival key: a phone automation calls /api/arrive with it when
 * the phone joins the home Wi-Fi. Stored hashed, one live key per adult, and
 * good for nothing else: it can only end that adult's own trip as home.
 */
export const arrivalKey = pgTable("arrival_key", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id").notNull().references(() => household.id),
  userId: uuid("user_id").notNull().references(() => appUser.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  lastUsedAt: ts("last_used_at"),
  revokedAt: ts("revoked_at"),
  createdAt: createdAt(),
});

/**
 * A personal key for one adult's home screen widget. Read-only and good only for
 * /api/widget/feed. Stored hashed; one live key per person (a new one revokes the old).
 */
export const widgetToken = pgTable(
  "widget_token",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    userId: uuid("user_id").notNull().references(() => appUser.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    /** Show the person's own private tasks. Off by default: anyone glancing at the phone sees the widget. */
    includePrivate: boolean("include_private").notNull().default(false),
    lastUsedAt: ts("last_used_at"),
    revokedAt: ts("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("widget_token_user_idx").on(t.userId),
    uniqueIndex("widget_token_one_live").on(t.userId).where(sql`${t.revokedAt} is null`),
  ],
);

/** Short-lived codes a signed-in adult creates to pair a dashboard. */
export const pairingCode = pgTable(
  "pairing_code",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    createdBy: uuid("created_by").notNull().references(() => appUser.id),
    codeHash: text("code_hash").notNull(),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    createdAt: createdAt(),
  },
  (t) => [index("pairing_code_hash_idx").on(t.codeHash)],
);

/*
 * Synced tables. Ids are made on the device so an offline add can be referred to
 * before it reaches the server. `version` is the household sync_version of the
 * transaction that last wrote the row. `clock` holds, per field, the device time
 * (ms) of the change that set it, for last-writer-wins per field. Deletes are soft.
 */

export const groceryItem = pgTable(
  "grocery_item",
  {
    id: uuid("id").primaryKey(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    name: text("name").notNull(),
    quantity: text("quantity"),
    note: text("note"),
    category: text("category"),
    checked: boolean("checked").notNull().default(false),
    checkedAt: ts("checked_at"),
    addedBy: uuid("added_by"),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
    deletedAt: ts("deleted_at"),
    version: bigint("version", { mode: "number" }).notNull(),
    clock: jsonb("clock").notNull().default({}),
  },
  (t) => [index("grocery_item_sync_idx").on(t.householdId, t.version)],
);

export const task = pgTable(
  "task",
  {
    id: uuid("id").primaryKey(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    title: text("title").notNull(),
    note: text("note"),
    /** A user id, or "both". */
    owner: text("owner").notNull(),
    dueOn: date("due_on", { mode: "string" }),
    /** Optional local (Pacific/Auckland) time on the due date, "HH:MM". Only with a due date. */
    dueAt: text("due_at"),
    recurrence: text("recurrence"),
    recurrenceAnchor: date("recurrence_anchor", { mode: "string" }),
    /** Seen only by its creator (see src/server/sync/visibility.ts). */
    private: boolean("private").notNull().default(false),
    /**
     * The version at which this task last went from shared to private. The other
     * adult's devices are told to remove it only if they pulled before then.
     */
    unsharedAtVersion: bigint("unshared_at_version", { mode: "number" }),
    done: boolean("done").notNull().default(false),
    doneAt: ts("done_at"),
    lastCompletedAt: ts("last_completed_at"),
    createdBy: uuid("created_by"),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
    deletedAt: ts("deleted_at"),
    version: bigint("version", { mode: "number" }).notNull(),
    clock: jsonb("clock").notNull().default({}),
  },
  (t) => [
    index("task_sync_idx").on(t.householdId, t.version),
    check("task_private_owner", sql`not ${t.private} or (${t.createdBy} is not null and ${t.owner} = ${t.createdBy}::text)`),
    check("task_due_at", sql`${t.dueAt} is null or (${t.dueOn} is not null and ${t.dueAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')`),
  ],
);

export const suggestion = pgTable(
  "suggestion",
  {
    id: uuid("id").primaryKey(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    source: text("source").notNull(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    status: text("status").notNull(),
    createdBy: uuid("created_by"),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
    deletedAt: ts("deleted_at"),
    version: bigint("version", { mode: "number" }).notNull(),
    clock: jsonb("clock").notNull().default({}),
  },
  (t) => [index("suggestion_sync_idx").on(t.householdId, t.version)],
);

/** Every grocery name the household has added, for suggestions while typing. */
export const groceryHistory = pgTable(
  "grocery_history",
  {
    householdId: uuid("household_id").notNull().references(() => household.id),
    nameKey: text("name_key").notNull(),
    name: text("name").notNull(),
    useCount: integer("use_count").notNull(),
    lastUsedAt: ts("last_used_at").notNull(),
    version: bigint("version", { mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.householdId, t.nameKey] }),
    index("grocery_history_sync_idx").on(t.householdId, t.version),
  ],
);

/**
 * One row each time a grocery item is ticked off: the start of learning how
 * often the household buys each thing (the future "Smart groceries" step).
 * Unticking within a few minutes removes the row, as a mis-tap. Kept on the
 * server only: never synced to devices and not shown anywhere yet.
 */
export const groceryPurchase = pgTable(
  "grocery_purchase",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    /** The grocery item that was ticked, so an untick can find its own row. */
    itemId: uuid("item_id").notNull(),
    /** Lower-cased, single-spaced name, for grouping repeat buys. */
    nameKey: text("name_key").notNull(),
    /** The name as shown, trimmed and single-spaced. */
    name: text("name").notNull(),
    /** Who ticked it; null when ticked on the kitchen screen. */
    boughtBy: uuid("bought_by").references(() => appUser.id),
    /** When it was ticked (the device's time of the tap, capped at the server's). */
    boughtAt: ts("bought_at").notNull(),
  },
  (t) => [
    index("grocery_purchase_name_idx").on(t.householdId, t.nameKey, t.boughtAt),
    index("grocery_purchase_item_idx").on(t.itemId, t.boughtAt),
  ],
);

/** Ids of mutations already applied, so a resent batch is not applied twice. */
export const appliedMutation = pgTable("applied_mutation", {
  id: uuid("id").primaryKey(),
  householdId: uuid("household_id").notNull().references(() => household.id),
  appliedAt: ts("applied_at").notNull().defaultNow(),
});

/**
 * Each aircraft seen near home, once per household per day (household time),
 * for the "planes today" tally. Server only; old days can be cleared freely.
 */
export const planeSighting = pgTable(
  "plane_sighting",
  {
    householdId: uuid("household_id").notNull().references(() => household.id),
    day: date("day", { mode: "string" }).notNull(),
    /** ICAO 24-bit address, lower case. */
    hex: text("hex").notNull(),
    callsign: text("callsign"),
    firstSeen: ts("first_seen").notNull(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.day, t.hex] })],
);

/**
 * The aisle each grocery name goes in, remembered per household so a repeat
 * never asks the model again. `source` says who decided: a person (always
 * wins), the model, or the list of common items. Server only.
 */
export const groceryAisle = pgTable(
  "grocery_aisle",
  {
    householdId: uuid("household_id").notNull().references(() => household.id),
    /** Lower-cased, single-spaced name, as grocery_history. */
    nameKey: text("name_key").notNull(),
    aisle: text("aisle").notNull(),
    source: text("source").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.nameKey] })],
);

/*
 * Calendars (Step 2b). Each adult connects their own Google accounts or private
 * ICS links (calendar_account, managed only by that adult). The calendars those
 * accounts reach are kept once per household by calendar key (a Google calendar
 * ID, or "ics:<account id>"), with the household's choices for each: shown or
 * not, owner, colour, privacy, kitchen screen and the family mark. Which
 * accounts reach which calendar is calendar_access, so the family calendar,
 * reachable through both adults' accounts, keeps working if either disconnects.
 * Events are cached once per calendar key and event id. Server only: devices
 * get events through /api/calendar/events.
 */
export const calendarAccount = pgTable(
  "calendar_account",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    /** The adult who connected it, the only one who can see or change it. */
    userId: uuid("user_id").notNull().references(() => appUser.id, { onDelete: "cascade" }),
    /** "google" or "ics". */
    kind: text("kind").notNull(),
    /** The Google account's email, or the name given to an ICS link. Shown only to its adult. */
    label: text("label").notNull(),
    /** Google's stable account id; null for ICS. */
    googleSub: text("google_sub"),
    /** The refresh token or the ICS link, sealed with CALENDAR_TOKEN_KEY (see calendar/secret.ts). */
    secret: text("secret").notNull(),
    /** "ok", or "reconnect" when Google stopped accepting the connection, or "error" when an ICS link fails. */
    status: text("status").notNull().default("ok"),
    lastSyncedAt: ts("last_synced_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("calendar_account_household_idx").on(t.householdId),
    uniqueIndex("calendar_account_google_idx").on(t.userId, t.googleSub),
  ],
);

export const calendarSource = pgTable(
  "calendar_source",
  {
    householdId: uuid("household_id").notNull().references(() => household.id),
    calendarKey: text("calendar_key").notNull(),
    name: text("name").notNull(),
    /** Shown in the household's calendar at all. */
    shown: boolean("shown").notNull(),
    /** A user id, or "ours". */
    owner: text("owner").notNull(),
    colour: text("colour").notNull(),
    /** "full" or "busy" (times only; titles and places are never stored). */
    privacy: text("privacy").notNull().default("full"),
    /** Shown on the kitchen screen and in the morning brief. */
    kitchen: boolean("kitchen").notNull().default(true),
    /** The shared family calendar: owned by "ours", and where joint events go. At most one per household. */
    family: boolean("family").notNull().default(false),
    /** When its events were last fetched. */
    syncedAt: ts("synced_at"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.householdId, t.calendarKey] }),
    uniqueIndex("calendar_source_one_family_idx").on(t.householdId).where(sql`${t.family}`),
  ],
);

export const calendarAccess = pgTable(
  "calendar_access",
  {
    accountId: uuid("account_id").notNull().references(() => calendarAccount.id, { onDelete: "cascade" }),
    householdId: uuid("household_id").notNull().references(() => household.id),
    calendarKey: text("calendar_key").notNull(),
    /** Google's accessRole: owner, writer, reader or freeBusyReader; "reader" for ICS. */
    role: text("role").notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.calendarKey] }), index("calendar_access_key_idx").on(t.householdId, t.calendarKey)],
);

export const calendarEvent = pgTable(
  "calendar_event",
  {
    householdId: uuid("household_id").notNull().references(() => household.id),
    calendarKey: text("calendar_key").notNull(),
    eventId: text("event_id").notNull(),
    icalUid: text("ical_uid"),
    allDay: boolean("all_day").notNull(),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    /** All-day events: local dates, end exclusive. */
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    /** Null for Busy events: their title, place and notes are never stored. */
    title: text("title"),
    /** Kept for leave now (Step 3). Null for Busy events. */
    location: text("location"),
    busy: boolean("busy").notNull(),
    tentative: boolean("tentative").notNull(),
    /** Who it's for when Home OS made it: a user id or "ours". */
    forWhom: text("for_whom"),
    recurring: boolean("recurring").notNull(),
    /** Flight numbers found in the title or notes ("NZ409"); the notes are never stored. */
    flightIdents: text("flight_idents").array(),
  },
  (t) => [
    primaryKey({ columns: [t.householdId, t.calendarKey, t.eventId] }),
    index("calendar_event_time_idx").on(t.householdId, t.startsAt),
  ],
);

/** Each adult's calendar for new events and accepted quick-add events. */
export const calendarPref = pgTable("calendar_pref", {
  userId: uuid("user_id").primaryKey().references(() => appUser.id, { onDelete: "cascade" }),
  householdId: uuid("household_id").notNull().references(() => household.id),
  defaultCalendarKey: text("default_calendar_key"),
});

/**
 * "On my way home": one adult's drive home. The phone's location is used once
 * to ask for a drive time and is never stored: only times, and how far along
 * the car was drawn. A trip ends as "home" only when its adult says so or their
 * phone joins the home Wi-Fi; otherwise it expires silently (see
 * src/shared/trips.ts), with no write needed.
 */
export const trip = pgTable(
  "trip",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    userId: uuid("user_id").notNull().references(() => appUser.id, { onDelete: "cascade" }),
    startedAt: ts("started_at").notNull(),
    /** Expected arrival from a traffic-aware drive time; null when none could be had. */
    arrivesAt: ts("arrives_at"),
    /** Stopped on the way since then; null while driving. */
    stoppedAt: ts("stopped_at"),
    /** When the arrival time was last worked out; null means the start. */
    legStartedAt: ts("leg_started_at"),
    /** How far along the car was drawn then, 0 to 1. */
    legProgress: real("leg_progress").notNull().default(0),
    /** The arrival time last said on the kitchen screen (a quiet refresh says a new one only if it moved more than 10 minutes). */
    announcedEta: ts("announced_eta"),
    /** The latest new arrival time to say: "resumed" or "changed", when, and the time said. */
    etaNews: text("eta_news"),
    etaNewsAt: ts("eta_news_at"),
    etaNewsArrives: ts("eta_news_arrives"),
    /** The arrival time "Home yet?" was last sent for, so it goes once per arrival time. */
    askedFor: ts("asked_for"),
    endedAt: ts("ended_at"),
    /** "home" (I'm home, or the home Wi-Fi), "cancel", or "replaced" (a new trip started). */
    endedBy: text("ended_by"),
  },
  (t) => [
    index("trip_household_idx").on(t.householdId, t.startedAt),
    uniqueIndex("trip_one_open").on(t.userId).where(sql`${t.endedAt} is null`),
    check("trip_ended_by", sql`(${t.endedAt} is null) = (${t.endedBy} is null)`),
  ],
);

/**
 * Each adult's own look on the kitchen screen and their notification choice:
 * which built-in car is theirs ("coupe" or "suv", src/shared/cars.ts) and an optional face
 * photo (a small square JPEG, shown in a circle). `photoVersion` changes with
 * each new photo so devices fetch it again.
 */
export const personProfile = pgTable("person_profile", {
  userId: uuid("user_id").primaryKey().references(() => appUser.id, { onDelete: "cascade" }),
  householdId: uuid("household_id").notNull().references(() => household.id),
  /** "coupe" or "suv"; null for the default. (The column keeps its first name, car_body.) */
  car: text("car_body"),
  photo: bytea("photo"),
  photoVersion: integer("photo_version").notNull().default(0),
  /** Push when the other adult starts a trip home. */
  pushTrips: boolean("push_trips").notNull().default(true),
  /** Push the shopping reminders (Thursday evening, Friday afternoon). */
  pushShopping: boolean("push_shopping").notNull().default(true),
  /** Push Thursday's count of picks for the weekend. Off until asked for. */
  pushWeekend: boolean("push_weekend").notNull().default(false),
  /** Push renewal reminders (rego, WOF) for the renewals this adult owns or shares. */
  pushRenewals: boolean("push_renewals").notNull().default(true),
  /** Push the other adult's flight news: departed, delayed, landed, cancelled. */
  pushFlights: boolean("push_flights").notNull().default(true),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * "Not this week" and "Stop suggesting" on usually bought items, for the whole
 * household. `itemKey` is the tidied name (src/shared/item-name.ts).
 */
export const groceryChoice = pgTable(
  "grocery_choice",
  {
    householdId: uuid("household_id").notNull().references(() => household.id),
    itemKey: text("item_key").notNull(),
    name: text("name").notNull(),
    stopped: boolean("stopped").notNull().default(false),
    /** Hidden for the shop in the week starting this Monday. */
    skipWeek: date("skip_week", { mode: "string" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.itemKey] })],
);

/** Each shopping reminder sent, one row per household, kind and day: the claim that stops a second send. */
export const shopReminder = pgTable(
  "shop_reminder",
  {
    householdId: uuid("household_id").notNull().references(() => household.id),
    kind: text("kind").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    sentAt: ts("sent_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.kind, t.day] })],
);

/** A browser's Web Push subscription, for one adult on one device. */
export const pushSubscription = pgTable(
  "push_subscription",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    userId: uuid("user_id").notNull().references(() => appUser.id, { onDelete: "cascade" }),
    /** The push service's address for this browser. Unique: a browser re-subscribing replaces its row. */
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: createdAt(),
    lastSentAt: ts("last_sent_at"),
  },
  (t) => [index("push_subscription_user_idx").on(t.userId)],
);

/**
 * Google Routes API calls per Google quota day (midnight to midnight Pacific
 * time, when Google's daily cap resets), app-wide: one key serves the app.
 * Numbers only. Every call claims a slot here first (src/server/drive/usage.ts).
 */
export const routesUsage = pgTable("routes_usage", {
  day: date("day", { mode: "string" }).primaryKey(),
  trip: integer("trip").notNull().default(0),
  leave: integer("leave").notNull().default(0),
});

/**
 * Spoken announcements, made once per sentence by the text-to-speech service
 * and kept here (src/server/speech). Keyed by a hash of the model, voice and
 * sentence: the sentence itself is not stored. Old clips are cleared after 30 days.
 */
export const speechClip = pgTable("speech_clip", {
  hash: text("hash").primaryKey(),
  audio: bytea("audio").notNull(),
  type: text("type").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** How many clips were made each day (Auckland date), for the daily cap. Numbers only. */
export const speechUsage = pgTable("speech_usage", {
  day: date("day", { mode: "string" }).primaryKey(),
  made: integer("made").notNull().default(0),
});

/** When each newsletter's feed was last looked at: the claim that stops two looks at once. */
export const newsSource = pgTable("news_source", {
  source: text("source").primaryKey(),
  checkedAt: ts("checked_at").notNull(),
});

/** Each newsletter issue read, once. App-wide: newsletters are public and the same for every household. */
export const newsIssue = pgTable(
  "news_issue",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    guid: text("guid").notNull(),
    url: text("url").notNull(),
    publishedAt: ts("published_at").notNull(),
    /** False while some events still need the model (it failed, or the day's calls were used up). */
    complete: boolean("complete").notNull(),
    tries: integer("tries").notNull().default(1),
  },
  (t) => [uniqueIndex("news_issue_guid_idx").on(t.source, t.guid)],
);

/** The events in an issue, as labelled. Whether one is shown is decided when it is asked for (src/shared/weekend.ts). */
export const newsEvent = pgTable(
  "news_event",
  {
    issueId: uuid("issue_id").notNull().references(() => newsIssue.id, { onDelete: "cascade" }),
    n: integer("n").notNull(),
    /** The same for the same event in a later issue. */
    eventKey: text("event_key").notNull(),
    title: text("title").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    startTime: text("start_time"),
    endTime: text("end_time"),
    venue: text("venue"),
    cost: text("cost"),
    link: text("link"),
    about: text("about"),
    labels: jsonb("labels").notNull(),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.n] })],
);

/** Model calls made for newsletters each day (Auckland date), for the daily cap. Numbers only. */
export const newsUsage = pgTable("news_usage", {
  day: date("day", { mode: "string" }).primaryKey(),
  calls: integer("calls").notNull().default(0),
});

/** A household's thumb on an event, and the calendar event made from it. */
export const weekendChoice = pgTable(
  "weekend_choice",
  {
    householdId: uuid("household_id").notNull().references(() => household.id),
    eventKey: text("event_key").notNull(),
    kind: text("kind").notNull(),
    vote: integer("vote").notNull().default(0),
    /** Set just before adding to the calendar, so two taps can't add it twice. */
    addingAt: ts("adding_at"),
    calendarEventKey: text("calendar_event_key"),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.eventKey] })],
);

/** Each Thursday notification sent: the claim that stops a second send. */
export const weekendNotice = pgTable(
  "weekend_notice",
  {
    householdId: uuid("household_id").notNull().references(() => household.id),
    day: date("day", { mode: "string" }).notNull(),
    sentAt: ts("sent_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.day] })],
);

/**
 * Renewals (src/shared/renewals.ts): things that expire, such as a car's rego
 * and WOF. Shared by both adults, never private; sent whole with every pull,
 * and never to the kitchen screen in guest mode.
 */
export const renewal = pgTable(
  "renewal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull().references(() => household.id),
    name: text("name").notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    /** Months "Renewed" proposes adding; null for one that doesn't repeat. */
    repeatMonths: integer("repeat_months"),
    /** A user id, or "both". */
    owner: text("owner").notNull(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => appUser.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("renewal_household_idx").on(t.householdId, t.dueOn),
    check("renewal_repeat", sql`${t.repeatMonths} is null or ${t.repeatMonths} between 1 and 120`),
  ],
);

/**
 * Which renewal reminders have gone: one per renewal, due date and stage
 * ("week", "day", "due", "overdue"). Claimed before sending, so a restart or a
 * second server can't send twice; a new due date starts afresh.
 */
export const renewalNotice = pgTable(
  "renewal_notice",
  {
    renewalId: uuid("renewal_id").notNull().references(() => renewal.id, { onDelete: "cascade" }),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    stage: text("stage").notNull(),
    sentAt: ts("sent_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.renewalId, t.dueOn, t.stage] })],
);

/**
 * Flights (src/shared/flights.ts): one row per leg of a calendar event that
 * names a flight. Keyed by the event's key (`${calendarKey}|${eventId}`), not
 * tied to the calendar_event row, which calendar sync replaces on every pass.
 * Rows for events that are gone are removed by the flight timer.
 */
export const flight = pgTable(
  "flight",
  {
    householdId: uuid("household_id").notNull().references(() => household.id, { onDelete: "cascade" }),
    eventKey: text("event_key").notNull(),
    leg: integer("leg").notNull(),
    ident: text("ident").notNull(),
    /** The event's start for the first leg; for later legs, when the leg before lands. */
    eventStart: ts("event_start").notNull(),
    /** "waiting", "found", "not_found" or "ambiguous". */
    state: text("state").notNull().default("waiting"),
    /** FlightAware's id of the flight chosen on the phone when two were equally near. */
    chosenFaId: text("chosen_fa_id"),
    /** The flight as last seen (FlightData), or the candidates to choose between. */
    data: jsonb("data"),
    candidates: jsonb("candidates"),
    checkedAt: ts("checked_at"),
    nextCheckAt: ts("next_check_at"),
    calls: integer("calls").notNull().default(0),
    misses: integer("misses").notNull().default(0),
    /** A lookup limit stopped the checks: "flight", "day" or "month". */
    paused: text("paused"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.eventKey, t.leg] }), index("flight_next_idx").on(t.nextCheckAt)],
);

/** Flight numbers typed on the phone for an event; they win over what was found. An empty list means "Not a flight". */
export const flightOverride = pgTable(
  "flight_override",
  {
    householdId: uuid("household_id").notNull().references(() => household.id, { onDelete: "cascade" }),
    eventKey: text("event_key").notNull(),
    idents: text("idents").array().notNull(),
    setBy: uuid("set_by").references(() => appUser.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.eventKey] })],
);

/** FlightAware lookups counted per household per Auckland day ("2026-12-21") and month ("2026-12"), claimed before each lookup. */
export const flightUsage = pgTable(
  "flight_usage",
  {
    householdId: uuid("household_id").notNull().references(() => household.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.period] })],
);

/** Which flight notices have gone ("departed", "delay:20", "landed", "cancelled"), claimed before sending. */
export const flightNotice = pgTable(
  "flight_notice",
  {
    householdId: uuid("household_id").notNull().references(() => household.id, { onDelete: "cascade" }),
    eventKey: text("event_key").notNull(),
    leg: integer("leg").notNull(),
    kind: text("kind").notNull(),
    sentAt: ts("sent_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.eventKey, t.leg, t.kind] })],
);

/**
 * Songs for the kitchen screen: one playlist per household. The files are in
 * the songs bucket (src/server/songs/store.ts) under `songs/<household>/<id>`;
 * a row is `ready` once its file is stored. Rows not yet ready count towards
 * the limits, so two uploads at once can't both squeeze past them.
 */
export const song = pgTable(
  "song",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id").notNull().references(() => household.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    lullaby: boolean("lullaby").notNull().default(false),
    position: integer("position").notNull(),
    bytes: integer("bytes").notNull(),
    type: text("type").notNull(),
    ready: boolean("ready").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("song_household_idx").on(t.householdId, t.position)],
);
