/**
 * Tidies a grocery name into a key, so near-duplicates are one item:
 * "Almond Milk 1L", "2 x almond milk" and "almond milks" all become
 * "almond milk". Ignored: capitals, accents, punctuation, plurals, sizes,
 * amounts and filler words. A short list joins different names for the same
 * thing. Describing words and their order still count ("almond milk" is not
 * "milk"; "chocolate milk" is not "milk chocolate"), and typos are never
 * guessed at. The key is for matching only and is never shown.
 */

const UNIT =
  "(?:kg|kgs|kilo|kilos|g|gm|gms|gram|grams|mg|ml|mls|l|lt|ltr|ltrs|litre|litres|liter|liters|pk|pks|pack|packs|packet|packets|pkt|pkts|can|cans|tin|tins|bottle|bottles|bag|bags|box|boxes|jar|jars|bunch|bunches|loaf|loaves|roll|rolls|punnet|punnets|tray|trays|tub|tubs|dozen|doz|x)";
const AMOUNT = new RegExp(`(?<![\\p{L}\\p{N}])\\d+(?:[.,/]\\d+)?\\s*(?:(?:x\\s*)?\\d+(?:[.,]\\d+)?\\s*)?${UNIT}?(?![\\p{L}\\p{N}])`, "gu");
const TIMES = /(?<![\p{L}\p{N}])x\s*\d+(?![\p{L}\p{N}])/gu;
const FILLER = new Set(["a", "an", "some", "the", "more", "extra", "of", "dozen", "half"]);

/** Words that end in s but are not plurals, beyond the -ss, -us and -is endings handled below. */
const NOT_PLURAL = new Set(["molasses", "swiss", "gas"]);
const IRREGULAR: Record<string, string> = { loaves: "loaf", leaves: "leaf", knives: "knife", halves: "half", chillies: "chilli", chilies: "chilli", chili: "chilli", avo: "avocado", avos: "avocado" };

function singular(w: string): string {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (w.length < 4 || NOT_PLURAL.has(w) || /(ss|us|is)$/.test(w)) return w;
  // "cookies" and "cookie" must meet, as must "berries" and "berry": all end in y here.
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("ie")) return `${w.slice(0, -2)}y`;
  if (/(oes|ches|shes|xes|sses|zzes)$/.test(w)) return w.slice(0, -2);
  return w.endsWith("s") ? w.slice(0, -1) : w;
}

/** Different names for one thing, as used in New Zealand. Written as they look after the steps above. */
const SAME: [string, string[]][] = [
  ["zucchini", ["courgette"]],
  ["coriander", ["cilantro"]],
  ["capsicum", ["bell pepper"]],
  ["eggplant", ["aubergine"]],
  ["rocket", ["arugula"]],
  ["prawn", ["shrimp"]],
  ["kumara", ["sweet potato"]],
  ["spring onion", ["green onion", "scallion"]],
  ["chickpea", ["chick pea"]],
  ["yoghurt", ["yogurt", "yoghourt"]],
  ["nappy", ["diaper"]],
  ["toilet paper", ["toilet roll", "loo paper", "loo roll"]],
  ["paper towel", ["kitchen towel", "kitchen roll"]],
  ["rubbish bag", ["bin bag", "bin liner", "garbage bag"]],
  ["glad wrap", ["cling film", "cling wrap"]],
  ["dishwashing liquid", ["dish soap", "dish liquid", "washing up liquid"]],
];

export function itemKey(name: string): string {
  const plain = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/&/g, " and ");
  const words = plain
    .replace(AMOUNT, " ")
    .replace(TIMES, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter((w) => w && !FILLER.has(w))
    .map(singular);
  let key = ` ${words.join(" ")} `;
  for (const [keep, others] of SAME) for (const o of others) key = key.replace(` ${o} `, ` ${keep} `);
  key = key.trim();
  // A name that is nothing but an amount keeps its own text.
  return key || name.trim().toLowerCase().replace(/\s+/g, " ");
}
