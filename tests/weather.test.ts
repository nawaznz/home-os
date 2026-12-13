import { afterEach, describe, expect, it, vi } from "vitest";
import { clearWeatherCache, getWeather, parseOpenMeteo } from "@/server/weather";
import { describeWeather } from "@/shared/weather";

const SAMPLE = {
  current: { temperature_2m: 18.6, weather_code: 3, is_day: 1 },
  daily: {
    time: ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"],
    temperature_2m_max: [21.4, 22.6, 19.5, 20],
    temperature_2m_min: [14.2, 15.5, 13.4, 12.9],
    precipitation_probability_max: [10, 60, null, 5],
    weather_code: [3, 61, 2, 0],
  },
};

const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));

afterEach(() => {
  clearWeatherCache();
  vi.restoreAllMocks();
});

describe("weather", () => {
  it("reads Open-Meteo into now, today and the next three days", () => {
    const w = parseOpenMeteo(SAMPLE, 1_000);
    expect(w.current).toEqual({ temp: 19, code: 3, isDay: true });
    expect(w.today).toMatchObject({ date: "2026-12-13", high: 21, low: 14, rainChance: 10 });
    expect(w.days.map((d) => d.date)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16"]);
    expect(w.days[1].rainChance).toBeNull();
    expect(w.stale).toBe(false);
  });

  it("sends only the coordinates, and keeps one reading for 15 minutes", async () => {
    const fetcher = ok(SAMPLE);
    await getWeather(-36.85, 174.76, { now: 0, fetcher: fetcher as unknown as typeof fetch });
    await getWeather(-36.85, 174.76, { now: 14 * 60_000, fetcher: fetcher as unknown as typeof fetch });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const url = new URL(String((fetcher.mock.calls[0] as unknown[])[0]));
    expect(url.host).toBe("api.open-meteo.com");
    expect([...url.searchParams.keys()].sort()).toEqual(
      ["current", "daily", "forecast_days", "latitude", "longitude", "timezone"].sort(),
    );
    await getWeather(-36.85, 174.76, { now: 16 * 60_000, fetcher: fetcher as unknown as typeof fetch });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("keeps showing the last reading, marked stale, when Open-Meteo fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await getWeather(-36.85, 174.76, { now: 0, fetcher: ok(SAMPLE) as unknown as typeof fetch });
    const failing = vi.fn(async () => new Response("down", { status: 503 }));
    const w = await getWeather(-36.85, 174.76, { now: 20 * 60_000, fetcher: failing as unknown as typeof fetch });
    expect(w?.stale).toBe(true);
    expect(w?.current.temp).toBe(19);
  });

  it("returns nothing when there is no earlier reading to fall back on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await getWeather(-36.9, 174.8, { now: 0, fetcher: failing as unknown as typeof fetch })).toBeNull();
  });

  it("describes weather codes with a label and an icon", () => {
    expect(describeWeather(0, true).icon).toBe("sunny");
    expect(describeWeather(0, false).icon).toBe("dark_mode");
    expect(describeWeather(61).label.toLowerCase()).toContain("rain");
    expect(describeWeather(95).icon).toBe("thunderstorm");
  });
});
