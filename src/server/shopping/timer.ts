import { getDb } from "../db/client";
import { aeroLookup } from "../flights/aeroapi";
import { checkFlights, pruneFlightOverrides } from "../flights";
import { logSafely } from "../log";
import { lookAtNews, sendWeekendNotices } from "../news";
import { sendRenewalNotices } from "../renewals";
import { askHomeYet } from "../trips";
import { sendDueReminders } from "./index";
import { timerState } from "./heartbeat";

const EVERY_MS = 60_000;

/**
 * The app's one timer: each minute, send any shopping reminder, weekend
 * notice, "Home yet?" or renewal reminder that is due, and look at the newsletters' feeds when it is time.
 * Started once by src/instrumentation.ts when the server starts. It only runs
 * while the server does, so Railway's serverless (app sleeping) must be off;
 * a reminder missed while the server was down is caught up (CATCH_UP_MS).
 */
export function startReminderTimer() {
  if (timerState.started || !process.env.DATABASE_URL) return;
  timerState.started = true;
  let busy = false;
  const look = async () => {
    if (busy) return;
    busy = true;
    try {
      await sendDueReminders(getDb());
      await sendWeekendNotices(getDb());
      await askHomeYet(getDb());
      await sendRenewalNotices(getDb());
      timerState.checkedAt = Date.now();
    } catch (err) {
      logSafely("reminder timer failed", err);
    } finally {
      busy = false;
    }
  };
  // On its own, so a slow feed or model never holds up a reminder.
  let reading = false;
  const news = async () => {
    if (reading) return;
    reading = true;
    try {
      await lookAtNews(getDb());
    } catch (err) {
      logSafely("newsletter timer failed", err);
    } finally {
      reading = false;
    }
  };
  // Flights on their own too: a slow FlightAware never holds up a reminder.
  let flying = false;
  let pruned = 0;
  const flights = async () => {
    if (flying) return;
    flying = true;
    try {
      await checkFlights(getDb(), aeroLookup());
      if (Date.now() - pruned > 24 * 3600_000) {
        pruned = Date.now();
        await pruneFlightOverrides(getDb());
      }
    } catch (err) {
      logSafely("flight timer failed", err);
    } finally {
      flying = false;
    }
  };
  for (const run of [look, news, flights]) {
    setTimeout(run, 5_000).unref();
    setInterval(run, EVERY_MS).unref();
  }
}
