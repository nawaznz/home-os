import type { NextRequest } from "next/server";
import { getDb } from "@/server/db/client";
import { unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { householdSettings } from "@/server/settings";
import { getWeather } from "@/server/weather";
import type { WeatherResponse } from "@/shared/weather";

/** Weather for the household's home location (Settings), from Open-Meteo, cached for 15 minutes. */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  try {
    const location = (await householdSettings(getDb(), viewer.householdId)).location;
    const body: WeatherResponse = location
      ? { location: location.label, weather: await getWeather(location.lat, location.lon) }
      : { location: null, weather: null };
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    logSafely("weather failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
