/**
 * Arriving by home Wi-Fi (src/server/trips/arrive.ts): a phone automation calls
 * POST /api/arrive with the adult's arrival key when the phone joins the home
 * Wi-Fi, as "Authorization: Bearer <key>".
 */

/** Every arrival key starts with this, so it can't be mistaken for any other token. */
export const ARRIVAL_KEY_PREFIX = "hosa_";

export const ARRIVE_PATH = "/api/arrive";
