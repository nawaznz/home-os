/**
 * Reads a newsletter's RSS feed (Beehiiv's, with each issue's full HTML in
 * content:encoded). Feeds only: the newsletters' web pages are never fetched
 * (SPEC.md, decisions).
 */
export type Issue = { guid: string; title: string; url: string; publishedAt: number; html: string };

const MAX_BYTES = 8 * 1024 * 1024;
const AGENT = "HomeOS/1.0 (personal household app)";

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? all;
    const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  });
}

function field(item: string, name: string): string {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(item);
  if (!m) return "";
  const cdata = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(m[1]);
  return (cdata ? cdata[1].replace(/\]\]\]\]><!\[CDATA\[>/g, "]]>") : decodeEntities(m[1])).trim();
}

/** An http(s) address, or null: anything else from a newsletter is never made a link. */
export function webLink(s: string | null | undefined): string | null {
  if (!s || s.length > 2000) return null;
  try {
    const u = new URL(s.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

export function parseFeed(xml: string): Issue[] {
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].flatMap(([, item]) => {
    const url = webLink(field(item, "link"));
    const publishedAt = Date.parse(field(item, "pubDate"));
    const html = field(item, "content:encoded") || field(item, "description");
    if (!url || Number.isNaN(publishedAt) || !html) return [];
    return [{ guid: (field(item, "guid") || url).slice(0, 500), title: field(item, "title").slice(0, 200), url, publishedAt, html }];
  });
}

export async function fetchFeed(url: string, http: typeof fetch = fetch): Promise<Issue[]> {
  const res = await http(url, { headers: { "user-agent": AGENT, accept: "application/rss+xml, application/xml" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error("feed not available");
  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("feed too large");
  const xml = await res.text();
  if (xml.length > MAX_BYTES) throw new Error("feed too large");
  return parseFeed(xml);
}
