import { existsSync } from "node:fs";

/** Loads .env.local for scripts run outside Next.js. Railway sets real variables, so a missing file is fine. */
export function loadEnv() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
}
