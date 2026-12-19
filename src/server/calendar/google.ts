/**
 * The Google calls Home OS makes, over plain fetch (no SDK): the sign-in link
 * and code exchange, access tokens from a refresh token, the calendar list,
 * events in a window, and adding, changing and deleting an event. Nothing here
 * logs a response body, which can hold event titles.
 */
import { createHash, randomBytes } from "node:crypto";

export const GOOGLE_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";

export type GoogleConfig = { clientId: string; clientSecret: string; redirectUri: string; http?: typeof fetch };

/** From GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and APP_URL; null until they are all set. */
export function googleConfig(http?: typeof fetch): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const appUrl = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (!clientId || !clientSecret || !appUrl) return null;
  return { clientId, clientSecret, redirectUri: `${new URL(appUrl).origin}/api/calendar/callback`, http };
}

/** Google said the connection no longer works (revoked, expired, or the password changed): reconnect. */
export class GoogleAuthError extends Error {
  name = "GoogleAuthError";
}
/** Any other refusal, with only the HTTP status kept. */
export class GoogleError extends Error {
  name = "GoogleError";
  constructor(readonly status: number) {
    super(`google ${status}`);
  }
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** The address that asks Google for this household's calendar scopes, offline, always showing the consent page. */
export function authUrl(cfg: GoogleConfig, state: string, challenge: string): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    // Consent every time, so Google always sends a refresh token, even for an account connected before.
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `${AUTH_URL}?${q}`;
}

const http = (cfg: GoogleConfig) => cfg.http ?? fetch;

async function tokenRequest(cfg: GoogleConfig, body: Record<string, string>) {
  const res = await http(cfg)(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...body }),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    if (json.error === "invalid_grant" || res.status === 401) throw new GoogleAuthError("invalid_grant");
    throw new GoogleError(res.status);
  }
  return json;
}

/** The id token's claims. It comes straight from Google over TLS in the token reply, so it is not re-verified. */
function idClaims(idToken: unknown): { sub: string; email: string } {
  if (typeof idToken !== "string") throw new GoogleError(502);
  const payload = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as { sub?: string; email?: string };
  if (!payload.sub || !payload.email) throw new GoogleError(502);
  return { sub: payload.sub, email: payload.email };
}

export type Connected = { refreshToken: string; accessToken: string; sub: string; email: string; scopes: string[] };

export async function exchangeCode(cfg: GoogleConfig, code: string, verifier: string): Promise<Connected> {
  const json = await tokenRequest(cfg, { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: cfg.redirectUri });
  if (typeof json.refresh_token !== "string" || typeof json.access_token !== "string") throw new GoogleError(502);
  return {
    refreshToken: json.refresh_token,
    accessToken: json.access_token,
    ...idClaims(json.id_token),
    scopes: typeof json.scope === "string" ? json.scope.split(" ") : [],
  };
}

export async function accessToken(cfg: GoogleConfig, refreshToken: string): Promise<string> {
  const json = await tokenRequest(cfg, { grant_type: "refresh_token", refresh_token: refreshToken });
  if (typeof json.access_token !== "string") throw new GoogleError(502);
  return json.access_token;
}

/** Tells Google to end the connection. Failure is ignored: the token is deleted here regardless. */
export async function revoke(cfg: GoogleConfig, token: string): Promise<void> {
  await http(cfg)(REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  }).catch(() => {});
}

async function api<T>(cfg: GoogleConfig, token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await http(cfg)(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
  });
  if (res.status === 401) throw new GoogleAuthError("unauthorised");
  if (!res.ok) throw new GoogleError(res.status);
  return (res.status === 204 ? null : await res.json()) as T;
}

export type GoogleCalendar = {
  id: string;
  summary: string;
  summaryOverride?: string;
  backgroundColor?: string;
  accessRole: "owner" | "writer" | "reader" | "freeBusyReader";
  primary?: boolean;
  deleted?: boolean;
  hidden?: boolean;
};

export async function listCalendars(cfg: GoogleConfig, token: string): Promise<GoogleCalendar[]> {
  const out: GoogleCalendar[] = [];
  let page: string | undefined;
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ maxResults: "250", showHidden: "true", ...(page ? { pageToken: page } : {}) });
    const res = await api<{ items?: GoogleCalendar[]; nextPageToken?: string }>(cfg, token, `/users/me/calendarList?${q}`);
    out.push(...(res.items ?? []).filter((c) => !c.deleted));
    if (!(page = res.nextPageToken)) break;
  }
  return out;
}

export type GoogleTime = { dateTime?: string; date?: string; timeZone?: string };
export type GoogleEvent = {
  id: string;
  iCalUID?: string;
  status?: "confirmed" | "tentative" | "cancelled";
  summary?: string;
  /** Read only to find flight numbers (src/shared/flights.ts), then dropped: never stored. */
  description?: string;
  location?: string;
  visibility?: "default" | "public" | "private" | "confidential";
  start?: GoogleTime;
  end?: GoogleTime;
  recurringEventId?: string;
  attendees?: { self?: boolean; responseStatus?: "needsAction" | "declined" | "tentative" | "accepted" }[];
  extendedProperties?: { private?: Record<string, string> };
  eventType?: string;
};

/** Every event (repeats expanded) overlapping the window, from one calendar. */
export async function listEvents(cfg: GoogleConfig, token: string, calendarId: string, from: Date, to: Date): Promise<GoogleEvent[]> {
  const out: GoogleEvent[] = [];
  let page: string | undefined;
  for (let i = 0; i < 20; i++) {
    const q = new URLSearchParams({
      singleEvents: "true",
      orderBy: "startTime",
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      maxResults: "2500",
      timeZone: "Pacific/Auckland",
      ...(page ? { pageToken: page } : {}),
    });
    const res = await api<{ items?: GoogleEvent[]; nextPageToken?: string }>(cfg, token, `/calendars/${encodeURIComponent(calendarId)}/events?${q}`);
    out.push(...(res.items ?? []));
    if (!(page = res.nextPageToken)) break;
  }
  return out;
}

export type EventBody = {
  summary: string;
  location: string | null;
  start: GoogleTime;
  end: GoogleTime;
  forWhom: string;
};

const toGoogle = (b: EventBody) => ({
  summary: b.summary,
  location: b.location ?? "",
  start: b.start,
  end: b.end,
  // Who it's for, read only by Home OS (private extended properties are per calendar, not shown in Google).
  extendedProperties: { private: { homeosFor: b.forWhom } },
});

export const insertEvent = (cfg: GoogleConfig, token: string, calendarId: string, body: EventBody) =>
  api<GoogleEvent>(cfg, token, `/calendars/${encodeURIComponent(calendarId)}/events`, { method: "POST", body: JSON.stringify(toGoogle(body)) });

/** Changes one event (for a repeating event, this occurrence only). */
export const patchEvent = (cfg: GoogleConfig, token: string, calendarId: string, eventId: string, body: EventBody) =>
  api<GoogleEvent>(cfg, token, `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {
    method: "PATCH",
    body: JSON.stringify(toGoogle(body)),
  });

export const deleteEvent = (cfg: GoogleConfig, token: string, calendarId: string, eventId: string) =>
  api<null>(cfg, token, `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, { method: "DELETE" }).catch((err) => {
    // Already gone is fine.
    if (err instanceof GoogleError && (err.status === 404 || err.status === 410)) return null;
    throw err;
  });
