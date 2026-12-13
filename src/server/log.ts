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

/**
 * Says why a push was refused, from its validation issues: the kind of each
 * problem and the field names on the way to it, never the values sent.
 * Path parts that are not plain field names (record keys, which can be
 * household text) become "*", and list positions become "#".
 */
export function describeIssues(issues: { code: string; path: readonly PropertyKey[] }[]): string {
  const shown = issues.slice(0, 5).map((i) => {
    const path = i.path.map((k) => (typeof k === "number" ? "#" : typeof k === "string" && /^[a-zA-Z]{1,24}$/.test(k) ? k : "*"));
    const code = /^[a-z_]{1,32}$/.test(i.code) ? i.code : "other";
    return `${code}@${path.join(".") || "body"}`;
  });
  const more = issues.length > 5 ? ` +${issues.length - 5} more` : "";
  return `${issues.length} issue(s): ${shown.join(", ")}${more}`;
}

/** Logs that the server refused a device's changes, with the status and the error type only. */
export function logRejected(status: number, kind: string, detail?: string): void {
  console.error(`sync push rejected: ${status} ${kind}${detail ? ` (${detail})` : ""}`);
}
