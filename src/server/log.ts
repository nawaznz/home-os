/**
 * Logs a failure without its message or details. Database errors carry the
 * failing row (a task's title and note, say) in `message` and `detail`, and
 * other errors can quote what was sent, so only the error's class and code
 * are written. Household content never goes to server logs.
 */
export function logSafely(context: string, err: unknown): void {
  console.error(`${context}: ${describeError(err)}`);
}

export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return "unknown error";
  // Drizzle wraps the Postgres error; its SQLSTATE code is on the cause.
  const code = codeOf(err) ?? codeOf(err.cause);
  return code ? `${err.name} ${code}` : err.name;
}

function codeOf(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9_]{1,20}$/i.test(code) ? code : null;
}
