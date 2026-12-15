import { getDb } from "../db/client";
import { logSafely } from "../log";
import { sendDueReminders } from "./index";
import { timerState } from "./heartbeat";

const EVERY_MS = 60_000;

/**
 * The app's one timer: each minute, send any shopping reminder that is due.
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
      timerState.checkedAt = Date.now();
    } catch (err) {
      logSafely("reminder timer failed", err);
    } finally {
      busy = false;
    }
  };
  setTimeout(look, 5_000).unref();
  setInterval(look, EVERY_MS).unref();
}
