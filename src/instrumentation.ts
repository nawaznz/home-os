/** Runs once when the server starts: starts the shopping reminder timer. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { startReminderTimer } = await import("./server/shopping/timer");
  startReminderTimer();
}
