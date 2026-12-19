import { readFileSync } from "node:fs";

/**
 * FlightAware AeroAPI, the only flight lookup we make: GET /flights/{ident},
 * one result set (max_pages=1), $0.005 a time on the Personal tier. Never the
 * position or track queries. The key (FLIGHTAWARE_API_KEY) stays on the server.
 *
 * For screenshots and local runs, FLIGHTS_STAND_IN may name a JSON file of
 * AeroAPI-shaped answers keyed by ident ({"ANZ409": {"flights": [...]}}); it is
 * read on each lookup and refused in production.
 */

export type Lookup = (icaoIdent: string) => Promise<unknown>;
type Env = Record<string, string | undefined>;

const BASE = "https://aeroapi.flightaware.com/aeroapi";
const USER_AGENT = "HomeOS/1.0 (personal household app)";

export class FlightLookupError extends Error {
  constructor(readonly status: number) {
    super(`aeroapi ${status}`);
    this.name = "FlightLookupError";
  }
}

/** The lookup to use, or null when flights aren't set up (no key). */
export function aeroLookup(env: Env = process.env, http: typeof fetch = fetch): Lookup | null {
  const standIn = env.FLIGHTS_STAND_IN;
  if (standIn && env.NODE_ENV !== "production") {
    return async (ident) => {
      const all = JSON.parse(readFileSync(standIn, "utf8")) as Record<string, unknown>;
      return all[ident] ?? { flights: [], links: null, num_pages: 1 };
    };
  }
  const key = env.FLIGHTAWARE_API_KEY;
  if (!key) return null;
  return async (ident) => {
    if (!/^[A-Z0-9]{3}\d{1,4}$/.test(ident)) throw new FlightLookupError(400);
    const res = await http(`${BASE}/flights/${ident}?max_pages=1`, {
      headers: { "x-apikey": key, accept: "application/json", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
    // An ident FlightAware doesn't know is "no flights", like an empty answer.
    if (res.status === 404) return { flights: [] };
    if (!res.ok) throw new FlightLookupError(res.status);
    return res.json();
  };
}
