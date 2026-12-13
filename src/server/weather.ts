import { z } from "zod";
import type { Weather, WeatherDay } from "@/shared/weather";

/**
 * Weather from Open-Meteo (free, no key). Only the coordinates are sent. One
 * reading is shared by every device in the household and kept for 15 minutes.
 * If Open-Meteo is down or slow, the last good reading is returned marked
 * stale, so the dashboard keeps showing something.
 */

const FRESH_MS = 15 * 60_000;
const TIMEOUT_MS = 5_000;
const URL_BASE = "https://api.open-meteo.com/v1/forecast";

const responseSchema = z.object({
  current: z.object({ temperature_2m: z.number(), weather_code: z.number(), is_day: z.number() }),
  daily: z.object({
    time: z.array(z.string()),
    temperature_2m_max: z.array(z.number()),
    temperature_2m_min: z.array(z.number()),
    precipitation_probability_max: z.array(z.number().nullable()),
    weather_code: z.array(z.number()),
  }),
});

type Entry = { weather: Weather; at: number };
const cache = new Map<string, Entry>();

const keyFor = (lat: number, lon: number) => `${lat.toFixed(3)},${lon.toFixed(3)}`;

export function parseOpenMeteo(json: unknown, now: number): Weather {
  const r = responseSchema.parse(json);
  const d = r.daily;
  const days: WeatherDay[] = d.time.map((date, i) => ({
    date,
    high: Math.round(d.temperature_2m_max[i]),
    low: Math.round(d.temperature_2m_min[i]),
    rainChance: d.precipitation_probability_max[i],
    code: d.weather_code[i],
  }));
  if (days.length === 0) throw new Error("no days");
  return {
    current: { temp: Math.round(r.current.temperature_2m), code: r.current.weather_code, isDay: r.current.is_day === 1 },
    today: days[0],
    days: days.slice(1, 4),
    fetchedAt: now,
    stale: false,
  };
}

export async function getWeather(
  lat: number,
  lon: number,
  options: { now?: number; fetcher?: typeof fetch } = {},
): Promise<Weather | null> {
  const now = options.now ?? Date.now();
  const key = keyFor(lat, lon);
  const cached = cache.get(key);
  if (cached && now - cached.at < FRESH_MS) return cached.weather;

  const url = new URL(URL_BASE);
  url.search = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: "temperature_2m,weather_code,is_day",
    daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code",
    timezone: "Pacific/Auckland",
    forecast_days: "4",
  }).toString();
  try {
    const res = await (options.fetcher ?? fetch)(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (!res.ok) throw new Error(`weather ${res.status}`);
    const weather = parseOpenMeteo(await res.json(), now);
    cache.set(key, { weather, at: now });
    return weather;
  } catch {
    // Keep showing the last good reading, marked stale. Nothing is logged but the fact.
    console.error("weather fetch failed");
    return cached ? { ...cached.weather, stale: true } : null;
  }
}

/** For tests. */
export function clearWeatherCache() {
  cache.clear();
}
