import type { IconName } from "@/components/icon-paths.generated";
import { isDaylight } from "./prayer";

/** What /api/weather returns. Temperatures in °C, rain chance in percent. */
export type WeatherDay = { date: string; high: number; low: number; rainChance: number | null; code: number };

export type Weather = {
  current: { temp: number; code: number; isDay: boolean };
  today: WeatherDay;
  /** The next three days after today. */
  days: WeatherDay[];
  /** When it was fetched from Open-Meteo (ms). */
  fetchedAt: number;
  /** True when Open-Meteo could not be reached and this is the last good reading. */
  stale: boolean;
};

export type WeatherResponse = { location: string | null; weather: Weather | null };

/** WMO weather codes (as used by Open-Meteo) to a short label and an icon. */
export function describeWeather(code: number, isDay = true): { label: string; icon: IconName } {
  if (code === 0) return { label: isDay ? "Clear" : "Clear night", icon: isDay ? "sunny" : "dark_mode" };
  if (code === 1) return { label: "Mostly clear", icon: isDay ? "sunny" : "dark_mode" };
  if (code === 2) return { label: "Partly cloudy", icon: isDay ? "partly_cloudy_day" : "partly_cloudy_night" };
  if (code === 3) return { label: "Cloudy", icon: "cloud" };
  if (code === 45 || code === 48) return { label: "Fog", icon: "foggy" };
  if (code >= 51 && code <= 57) return { label: "Drizzle", icon: "rainy_light" };
  if (code >= 61 && code <= 67) return { label: code >= 65 ? "Heavy rain" : "Rain", icon: "rainy" };
  if (code >= 71 && code <= 77) return { label: "Snow", icon: "weather_snowy" };
  if (code >= 80 && code <= 82) return { label: "Showers", icon: "rainy" };
  if (code === 85 || code === 86) return { label: "Snow showers", icon: "weather_snowy" };
  if (code === 95) return { label: "Thunderstorms", icon: "thunderstorm" };
  if (code === 96 || code === 99) return { label: "Thunderstorms with hail", icon: "weather_hail" };
  return { label: "Weather", icon: "cloud" };
}

/**
 * The current conditions' label and icon, with day or night following sunrise
 * and sunset at home on this screen's clock (not the moment the forecast was
 * fetched). Without a location, the forecast's own day or night is used.
 */
export function describeNow(
  current: Weather["current"],
  now: number,
  location: { lat: number; lon: number } | null,
): { label: string; icon: IconName } {
  const day = location ? isDaylight(now, { ...location, label: "" }) : current.isDay;
  return describeWeather(current.code, day);
}
