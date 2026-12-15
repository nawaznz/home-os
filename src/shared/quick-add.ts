/**
 * Deciding whether quick-add text is one plain item, which is added at once with
 * no model call, and splitting a quantity off it.
 */

const SEPARATORS = /[,;\n&+]/;
const JOINING_WORDS = /\b(and|then|also|plus)\b/i;
const TIME_WORDS =
  /\b(today|tonight|tomorrow|tmrw|yesterday|morning|afternoon|evening|noon|midday|midnight|next|this|week|weekend|monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thu|friday|fri|saturday|sat|sunday|sun|january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec|am|pm|o'?clock|at|on|by|before|after|every|daily|weekly|monthly)\b/i;
const TIME_PATTERN = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\b\d{1,2}:\d{2}\b/i;
const TASK_VERBS = new Set([
  "call", "ring", "phone", "text", "email", "message", "book", "pay", "fix", "repair", "clean",
  "pick", "drop", "take", "collect", "return", "renew", "cancel", "schedule", "remind", "send",
  "post", "order", "make", "change", "check", "sort", "organise", "organize", "wash", "mow",
  "tidy", "file", "submit", "visit", "meet", "go", "get", "buy", "need", "remember", "don't", "dont",
]);

const UNIT = "(?:x|kg|g|gm|l|lt|ml|pk|pack|packs|dozen|doz|bag|bags|tin|tins|can|cans|box|boxes|bottle|bottles|litre|litres|kilo|kilos|packet|packets|jar|jars|bunch|bunches|loaf|loaves)";
const LEADING_QTY = new RegExp(`^(\\d+(?:\\.\\d+)?\\s*${UNIT}?)\\s+(?:of\\s+)?(.+)$`, "i");
const LEADING_X = new RegExp(`^(\\d+\\s*x)\\s*(.+)$`, "i");
const TRAILING_QTY = new RegExp(`^(.+?)\\s+(x\\s*\\d+|\\d+(?:\\.\\d+)?\\s*${UNIT}?)$`, "i");

/** "500 g" is "500g", "2bags" is "2 bags". */
const tidyAmount = (q: string) => q.replace(/\s+/g, "").replace(/^([\d.]+)([a-z]{3,})$/i, "$1 $2");

export type PlainItem = { name: string; quantity: string | null };

/** Splits "2 milk", "milk x2", "500g mince" into a name and quantity. */
export function splitQuantity(text: string): PlainItem {
  const t = text.trim().replace(/\s+/g, " ");
  const lead = LEADING_X.exec(t) ?? LEADING_QTY.exec(t);
  if (lead) return { name: lead[2].trim(), quantity: tidyAmount(lead[1]) };
  const trail = TRAILING_QTY.exec(t);
  if (trail) return { name: trail[1].trim(), quantity: tidyAmount(trail[2]) };
  return { name: t, quantity: null };
}

/**
 * True when the text is a single short item ("milk", "2 eggs", "baby wipes")
 * that can be added straight away. Anything with a list, a time, a date or a
 * task-like verb goes to the model instead.
 */
export function isPlainItem(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 40) return false;
  if (SEPARATORS.test(t) || JOINING_WORDS.test(t)) return false;
  if (TIME_WORDS.test(t) || TIME_PATTERN.test(t)) return false;
  const { name } = splitQuantity(t);
  if (/\d/.test(name)) return false;
  const words = name.split(" ");
  if (words.length > 4) return false;
  if (TASK_VERBS.has(words[0].toLowerCase())) return false;
  return true;
}
