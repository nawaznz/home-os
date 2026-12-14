/**
 * The home screen widget's feed: a small, read-only summary for one adult,
 * fetched with a personal widget key (src/server/widget). The iPhone widget
 * (public/widget/home-os-widget.js) reads it; an Android widget could too.
 * Times are epoch milliseconds plus labels already written in Auckland time,
 * so a widget can show them without knowing about time zones.
 */

/** Bumped when a field changes meaning or goes away. New fields don't bump it. */
export const WIDGET_FEED_VERSION = 1;

/** Every widget key starts with this, so it can't be mistaken for any other token. */
export const WIDGET_KEY_PREFIX = "hosw_";

/** Tabs the phone app opens from `/?tab=…`; anything else opens the home page. */
export const DEEP_LINK_TABS = ["groceries", "tasks", "calendar", "prayer", "settings"] as const;
export type DeepLinkTab = (typeof DEEP_LINK_TABS)[number];
export const isDeepLinkTab = (v: unknown): v is DeepLinkTab => (DEEP_LINK_TABS as readonly unknown[]).includes(v);

/** A colour for light and dark appearance, as #rrggbb. */
export type DualColour = { light: string; dark: string };

/** The people colours from src/theme/tokens.css, as hex for widgets (a test keeps them in step). */
export const WIDGET_PEOPLE_COLOURS: { members: DualColour[]; ours: DualColour } = {
  members: [
    { light: "#014ae5", dark: "#014ae5" },
    { light: "#006948", dark: "#006948" },
  ],
  ours: { light: "#8c4a00", dark: "#8c4a00" },
};

export type WidgetWho = { badge: string; colour: DualColour };

export type WidgetEvent = {
  title: string;
  /** "3:00 to 4:30 pm", "All day", "From 9:00 am". */
  time: string;
  allDay: boolean;
  start: number;
  end: number;
  busy: boolean;
  tentative: boolean;
  who: WidgetWho;
};

export type WidgetDay = {
  date: string;
  /** "Today" or "Tomorrow". */
  label: string;
  events: WidgetEvent[];
  /** Events left out to keep the feed small. */
  more: number;
};

export type WidgetPrayer = { key: string; name: string; at: number; time: string };

export type WidgetTask = { title: string; due: string | null; overdue: boolean; private: boolean; who: WidgetWho };

export type WidgetFeed = {
  v: typeof WIDGET_FEED_VERSION;
  generatedAt: number;
  /** The app's address; deep links are `${app}/?tab=…`. */
  app: string;
  person: { name: string; badge: string; colour: DualColour };
  days: WidgetDay[];
  /** Today's prayers still to come, then tomorrow's Fajr. Null until a home location is set. */
  prayers: WidgetPrayer[] | null;
  groceries: { count: number; first: string[] };
  tasks: { today: WidgetTask[]; more: number; overdue: number; includesPrivate: boolean };
  /** Only while the bins need doing: "Bins out tonight: Rubbish and recycling". */
  bins: { text: string; when: "tonight" | "today" | "later" } | null;
  /** When the widget should ask again: the next prayer or event start, at most 30 minutes away. */
  refreshAfter: number;
};

/** What the feed answers instead, with status 401 or 429. */
export type WidgetError = { error: "no_key" | "revoked" | "rate_limited" };
