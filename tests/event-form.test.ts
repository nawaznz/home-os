import { describe, expect, it } from "vitest";
import { eventForm } from "@/client/event-form";
import { eventOwner } from "@/client/calendar-view";
import { OURS, type CalEvent } from "@/shared/calendar";

/**
 * The event sheet's "Who it's for" must start where the agenda and the kitchen
 * screen show the event: saving writes it back to Google, so a wrong prefill
 * would quietly move someone's own event to Ours.
 */
const ADULT = "11111111-1111-4111-8111-111111111111";
const calendars = new Map([
  ["adult-personal", { owner: ADULT }],
  ["family", { owner: OURS }],
]);
const event = (o: Partial<CalEvent>): CalEvent => ({
  key: "adult-personal|e1",
  calendarKey: "adult-personal",
  eventId: "e1",
  icalUid: null,
  allDay: false,
  start: Date.parse("2026-12-21T08:15:00+13:00"),
  end: Date.parse("2026-12-21T09:25:00+13:00"),
  startDate: null,
  endDate: null,
  title: "Wellington for work",
  location: null,
  busy: false,
  tentative: false,
  forWhom: null,
  editable: true,
  recurring: false,
  ...o,
});

describe("who an event is for, in the edit sheet", () => {
  it("is the calendar's owner for an event Home OS didn't make", () => {
    const e = event({});
    expect(eventForm({ kind: "event", event: e }, null, calendars).forWhom).toBe(ADULT);
    expect(eventOwner(e, calendars)).toBe(ADULT);
  });

  it("is what Home OS recorded when it made the event", () => {
    expect(eventForm({ kind: "event", event: event({ forWhom: OURS }) }, ADULT, calendars).forWhom).toBe(OURS);
  });

  it("is Ours on the family calendar, and when the calendar isn't known", () => {
    expect(eventForm({ kind: "event", event: event({ calendarKey: "family" }) }, ADULT, calendars).forWhom).toBe(OURS);
    expect(eventForm({ kind: "event", event: event({ calendarKey: "gone" }) }, ADULT, calendars).forWhom).toBe(OURS);
  });

  it("keeps the rest of the event as it was", () => {
    expect(eventForm({ kind: "event", event: event({}) }, null, calendars)).toMatchObject({
      title: "Wellington for work",
      allDay: false,
      startDate: "2026-12-21",
      startTime: "08:15",
      endTime: "09:25",
    });
  });

  it("starts a new event as the person adding it", () => {
    expect(eventForm({ kind: "new", day: "2026-12-21" }, ADULT, calendars, Date.parse("2026-12-21T10:20:00+13:00"))).toMatchObject({ forWhom: ADULT, startTime: "11:00", endTime: "12:00" });
  });
});
