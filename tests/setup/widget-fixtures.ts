import { WIDGET_PEOPLE_COLOURS, type WidgetEvent, type WidgetFeed } from "@/shared/widget";

/**
 * Made-up widget feeds for the script tests and the preview renders: Monday
 * 21 Dec 2026 at 5 pm in Auckland, two adults "A" and "B". No real names.
 */
export const SAMPLE_NOW = Date.parse("2026-12-21T17:00:00+13:00");
const at = (iso: string) => Date.parse(iso);
const A = { badge: "A", colour: WIDGET_PEOPLE_COLOURS.members[0] };
const B = { badge: "B", colour: WIDGET_PEOPLE_COLOURS.members[1] };
const US = { badge: "Us", colour: WIDGET_PEOPLE_COLOURS.ours };

const ev = (title: string, start: string, end: string, time: string, who = A, extra: Partial<WidgetEvent> = {}): WidgetEvent => ({
  title,
  time,
  allDay: false,
  start: at(start),
  end: at(end),
  busy: false,
  tentative: false,
  who,
  ...extra,
});

export function sampleFeed(overrides: Partial<WidgetFeed> = {}): WidgetFeed {
  return {
    v: 1,
    generatedAt: SAMPLE_NOW,
    app: "https://home.example.test",
    person: { name: "Adult Two", badge: "B", colour: WIDGET_PEOPLE_COLOURS.members[1] },
    days: [
      {
        date: "2026-12-21",
        label: "Today",
        events: [
          ev("Swimming lessons at the Parnell Baths", "2026-12-21T17:30:00+13:00", "2026-12-21T18:15:00+13:00", "5:30 to 6:15 pm", B),
          ev("Dinner with the cousins", "2026-12-21T19:00:00+13:00", "2026-12-21T21:00:00+13:00", "7:00 to 9:00 pm", US),
          ev("Busy", "2026-12-21T20:00:00+13:00", "2026-12-21T21:00:00+13:00", "8:00 to 9:00 pm", A, { busy: true }),
          ev("Call with the accountant", "2026-12-21T21:00:00+13:00", "2026-12-21T21:30:00+13:00", "9:00 to 9:30 pm", A, { tentative: true }),
        ],
        more: 0,
      },
      {
        date: "2026-12-22",
        label: "Tomorrow",
        events: [
          ev("School drop-off", "2026-12-22T08:30:00+13:00", "2026-12-22T09:00:00+13:00", "8:30 to 9:00 am", B),
          ev("Quarterly planning workshop with the product and design teams", "2026-12-22T13:00:00+13:00", "2026-12-22T14:30:00+13:00", "1:00 to 2:30 pm", A),
          ev("Dentist", "2026-12-22T16:00:00+13:00", "2026-12-22T16:30:00+13:00", "4:00 to 4:30 pm", B),
        ],
        more: 0,
      },
    ],
    prayers: [
      { key: "asr", name: "Asr", at: at("2026-12-21T18:26:00+13:00"), time: "6:26 pm" },
      { key: "maghrib", name: "Maghrib", at: at("2026-12-21T20:40:00+13:00"), time: "8:40 pm" },
      { key: "isha", name: "Isha", at: at("2026-12-21T21:59:00+13:00"), time: "9:59 pm" },
      { key: "fajr", name: "Fajr", at: at("2026-12-22T04:11:00+13:00"), time: "4:11 am" },
    ],
    groceries: { count: 10, first: ["Free-range chicken thighs", "Blueberries", "Wholemeal sourdough loaf"] },
    tasks: {
      today: [
        { title: "Call the plumber about the dripping kitchen tap", due: "6:30 pm", overdue: false, private: false, who: US },
        { title: "Pay the swimming lesson fees", due: null, overdue: false, private: false, who: B },
      ],
      more: 0,
      overdue: 1,
      includesPrivate: false,
    },
    bins: null,
    refreshAfter: SAMPLE_NOW + 26 * 60_000,
    ...overrides,
  };
}

/** A quiet day: nothing on, no tasks, no groceries, no location set. */
export function emptyFeed(): WidgetFeed {
  return sampleFeed({
    days: [
      { date: "2026-12-21", label: "Today", events: [], more: 0 },
      { date: "2026-12-22", label: "Tomorrow", events: [], more: 0 },
    ],
    prayers: null,
    groceries: { count: 0, first: [] },
    tasks: { today: [], more: 0, overdue: 0, includesPrivate: false },
  });
}

export const binDayFeed = () => sampleFeed({ bins: { when: "tonight", text: "Rubbish and recycling out tonight" } });
