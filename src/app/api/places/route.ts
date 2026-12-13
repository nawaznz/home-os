import type { NextRequest } from "next/server";
import { z } from "zod";
import { badRequest, unauthorised, viewerFor } from "@/server/http";

const resultSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        admin1: z.string().optional(),
        admin2: z.string().optional(),
        country: z.string().optional(),
      }),
    )
    .optional(),
});

export type Place = { label: string; lat: number; lon: number };

/**
 * Finds a suburb or town for the home location, through Open-Meteo's free place
 * search. Only the typed text is sent. New Zealand places only. It finds place
 * names, not street addresses; "Use this phone's location" gives an exact spot.
 */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer || viewer.kind !== "user") return unauthorised();
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 80) return badRequest();
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.search = new URLSearchParams({ name: q, count: "6", language: "en", countryCode: "NZ", format: "json" }).toString();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const parsed = resultSchema.parse(await res.json());
    const places: Place[] = (parsed.results ?? []).map((r) => ({
      label: [r.name, r.admin2 && r.admin2 !== r.name ? r.admin2 : r.admin1].filter(Boolean).join(", "),
      lat: Math.round(r.latitude * 10_000) / 10_000,
      lon: Math.round(r.longitude * 10_000) / 10_000,
    }));
    return Response.json({ places });
  } catch {
    console.error("place search failed");
    return Response.json({ error: "unreachable" }, { status: 502 });
  }
}
