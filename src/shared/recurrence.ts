import type { Recurrence } from "./sync/types";
import { addDaysToDate, addMonthsToDate } from "./time";

/** The nth occurrence counted from the anchor date. Monthly counts from the anchor so 31st stays the 31st where it can. */
export function occurrence(anchor: string, recurrence: Recurrence, n: number): string {
  switch (recurrence) {
    case "daily":
      return addDaysToDate(anchor, n);
    case "weekly":
      return addDaysToDate(anchor, 7 * n);
    case "monthly":
      return addMonthsToDate(anchor, n);
  }
}

/**
 * The next due date after a recurring task is completed: the first occurrence
 * after both the current due date and today. Completing early moves it one step
 * on; completing late skips the missed ones rather than leaving it overdue.
 */
export function nextDueDate(
  anchor: string,
  recurrence: Recurrence,
  currentDue: string,
  today: string,
): string {
  const after = currentDue > today ? currentDue : today;
  // Rough starting estimate, then step forward. Dates compare correctly as strings.
  const daysApart = Math.max(
    0,
    Math.floor((Date.parse(after) - Date.parse(anchor)) / 86_400_000),
  );
  const step = recurrence === "daily" ? 1 : recurrence === "weekly" ? 7 : 31;
  let n = Math.max(0, Math.floor(daysApart / step) - 1);
  while (occurrence(anchor, recurrence, n) <= after) n++;
  return occurrence(anchor, recurrence, n);
}
