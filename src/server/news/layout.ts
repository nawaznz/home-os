import { addDaysToDate, homeDate, isRealDate } from "@/shared/time";
import { decodeEntities, webLink } from "./feed";

/**
 * The fixed layout: a heading for the area, then numbered events with
 * "When:", "Where:", "Cost:" and "Sign up:" lines. Read in code, no model.
 */
export type Line = { text: string; links: string[] };

export function linesOf(html: string): Line[] {
  const marked = html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/<a\b[^>]*?href=(?:"([^"]*)"|'([^']*)')[^>]*>/gi, (_, a, b) => `\u0001${a ?? b}\u0002`)
    .replace(/<br\b[^>]*>|<\/(p|h[1-6]|li|div|tr|td|table|ul|ol|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return marked.split("\n").flatMap((raw) => {
    const links: string[] = [];
    const text = decodeEntities(
      raw.replace(/\u0001([^\u0002]*)\u0002/g, (_, href: string) => {
        const link = webLink(decodeEntities(href));
        if (link) links.push(link);
        return "";
      }),
    )
      .replace(/[\s ​]+/g, " ")
      .trim();
    return text ? [{ text, links }] : [];
  });
}

export type Found = {
  title: string;
  when: string | null;
  venue: string | null;
  cost: string | null;
  link: string | null;
  about: string | null;
  /** The area heading it was under: true for Auckland, false for elsewhere. */
  auckland: boolean;
  /** Every line after the title, uncut. */
  listing: string;
};

const ITEM = /^#\s*\d+\s*[.:)]?\s*(.*)$/;
const FIELD = /^(when|where|cost|price|entry|sign ?up|register|tickets?)\s*:\s*(.*)$/i;
const STOP = /donation|fundrais|halal food|halal outlets|sponsored|ayah of the day|hadith|keep reading/i;
/** Inside an event, "Halal food." is about the event; the sections that end the list start with an emoji, or are one of these. */
const HEADING = /^\p{Extended_Pictographic}|^(sponsored( ad)?|keep reading|donations?\W+fundraising)$/iu;

/** Every numbered event in the events part of an issue. Donations, outlets and adverts after it are never read. */
export function readLayout(lines: Line[]): Found[] {
  const found: Found[] = [];
  let auckland: boolean | null = null;
  let current: Found | null = null;
  let stopped = false;
  for (const { text, links } of lines) {
    const bare = text.replace(/[^\p{L}& ]/gu, "").trim();
    const item = ITEM.exec(text);
    if (!item && !FIELD.test(text)) {
      if (/^auckland( events)?$/i.test(bare)) {
        [auckland, stopped, current] = [true, false, null];
        continue;
      }
      if (/(other|north|south) .*island|^(wellington|christchurch|hamilton|waikato|other regions?)( events)?$/i.test(bare) && bare.length < 60) {
        [auckland, stopped, current] = [false, false, null];
        continue;
      }
      if (STOP.test(bare) && bare.length < 60 && (!current || HEADING.test(text))) {
        [stopped, current] = [true, null];
        continue;
      }
    }
    if (stopped || auckland === null) continue;
    if (item) {
      const title = item[1].replace(/\(\s*(link|see link)?\s*\)/gi, "").replace(/\s+/g, " ").trim();
      current = title ? { title: title.slice(0, 200), when: null, venue: null, cost: null, link: links[0] ?? null, about: null, auckland, listing: "" } : null;
      if (current) found.push(current);
      continue;
    }
    if (!current) continue;
    current.listing += `${current.listing && "\n"}${text}`;
    const f = FIELD.exec(text);
    if (f) {
      const key = f[1].toLowerCase().replace(" ", "");
      const value = f[2].trim().slice(0, 300) || null;
      if (key === "when") current.when = value;
      else if (key === "where") current.venue = value?.replace(/^location:\s*/i, "") ?? null;
      else if (key === "cost" || key === "price" || key === "entry") current.cost = value;
      else current.link = links[0] ?? current.link;
    } else if (!/^meeting point:/i.test(text)) {
      current.about = `${current.about ? `${current.about} ` : ""}${text}`.slice(0, 300);
    }
  }
  return found;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const ORD = "(\\d{1,2})\\s*(?:st|nd|rd|th)?";
const TO = "\\s*(?:-|–|—|to|until)\\s*";

export type When = { startDate: string; endDate: string; startTime: string | null; endTime: string | null };

const pad = (n: number) => String(n).padStart(2, "0");

/** The first such day from a month before the issue on, so "January 16th" in December is next January. */
function dateNear(day: number, month: number, published: string): string | null {
  const year = Number(published.slice(0, 4));
  for (const y of [year, year + 1]) {
    const d = `${y}-${pad(month + 1)}-${pad(day)}`;
    if (isRealDate(d) && d >= addDaysToDate(published, -31)) return d;
  }
  return null;
}

function timesIn(text: string): { startTime: string | null; endTime: string | null } {
  const one = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm)?";
  const to24 = (h: string, m: string | undefined, half: string) => {
    const n = Number(h);
    if (n < 1 || n > 12 || Number(m ?? 0) > 59) return null;
    return `${pad((n % 12) + (half.toLowerCase() === "pm" ? 12 : 0))}:${m ?? "00"}`;
  };
  const range = new RegExp(`${one}${TO}${one}`, "i").exec(text);
  if (range?.[6]) {
    const endTime = to24(range[4], range[5], range[6]);
    let startTime = to24(range[1], range[2], range[3] ?? range[6]);
    // "11-4pm": the start takes the finish's half of the day unless that puts it after the finish.
    if (!range[3] && startTime && endTime && startTime >= endTime) startTime = to24(range[1], range[2], range[6].toLowerCase() === "pm" ? "am" : "pm");
    return { startTime, endTime: startTime && endTime };
  }
  const single = /(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i.exec(text);
  return { startTime: single ? to24(single[1], single[2], single[3]) : null, endTime: null };
}

/** "11am-4pm | December 19th", "December 20th - January 17th", "19-20 December". Null when no clear date is given. */
export function readWhen(text: string | null, publishedAt: number): When | null {
  if (!text) return null;
  const published = homeDate(publishedAt);
  const t = text.toLowerCase();
  const month = (s: string) => MONTHS.indexOf(s.slice(0, 3));
  const spans: [RegExp, (m: RegExpExecArray) => [number, number, number, number]][] = [
    [new RegExp(`\\b${MONTH}\\s+${ORD}${TO}${MONTH}\\s+${ORD}\\b`), (m) => [+m[2], month(m[1]), +m[4], month(m[3])]],
    [new RegExp(`\\b${ORD}\\s+${MONTH}${TO}${ORD}\\s+${MONTH}\\b`), (m) => [+m[1], month(m[2]), +m[3], month(m[4])]],
    [new RegExp(`\\b${MONTH}\\s+${ORD}(?:${TO}|\\s*&\\s*|\\s+and\\s+)${ORD}\\b(?!\\s*(?::|am|pm))`), (m) => [+m[2], month(m[1]), +m[3], month(m[1])]],
    [new RegExp(`\\b${ORD}(?:${TO}|\\s*&\\s*|\\s+and\\s+)${ORD}\\s+${MONTH}`), (m) => [+m[1], month(m[3]), +m[2], month(m[3])]],
    [new RegExp(`\\b${MONTH}\\s+${ORD}\\b`), (m) => [+m[2], month(m[1]), +m[2], month(m[1])]],
    [new RegExp(`\\b${ORD}\\s+${MONTH}`), (m) => [+m[1], month(m[2]), +m[1], month(m[2])]],
  ];
  for (const [re, read] of spans) {
    const m = re.exec(t);
    if (!m) continue;
    const [d1, m1, d2, m2] = read(m);
    const startDate = dateNear(d1, m1, published);
    const endDate = dateNear(d2, m2, published);
    if (!startDate || !endDate || endDate < startDate) return null;
    const times = timesIn(t.replace(m[0], " "));
    return { startDate, endDate, ...times };
  }
  return null;
}
