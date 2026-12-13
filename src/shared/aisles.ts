/**
 * Supermarket aisles for the grocery list, in the order a New Zealand
 * supermarket is usually walked. Items are sorted into one in the background:
 * the household's own memory first, then the list of common items below, and
 * only then the language model (which is sent the item names and nothing else).
 */
import type { Grocery } from "./sync/types";

export const AISLES = [
  { id: "produce", label: "Fruit & veg" },
  { id: "bakery", label: "Bakery" },
  { id: "deli", label: "Deli" },
  { id: "meat", label: "Meat & seafood" },
  { id: "dairy", label: "Dairy & eggs" },
  { id: "frozen", label: "Frozen" },
  { id: "pantry", label: "Pantry" },
  { id: "snacks", label: "Snacks & sweets" },
  { id: "drinks", label: "Drinks" },
  { id: "baby", label: "Baby" },
  { id: "health", label: "Health & beauty" },
  { id: "household", label: "Cleaning & household" },
  { id: "pets", label: "Pets" },
  { id: "other", label: "Other" },
] as const;

export type AisleId = (typeof AISLES)[number]["id"];
export const AISLE_IDS = AISLES.map((a) => a.id) as [AisleId, ...AisleId[]];
const LABEL = Object.fromEntries(AISLES.map((a) => [a.id, a.label])) as Record<AisleId, string>;
export const aisleLabel = (id: AisleId) => LABEL[id];
export const isAisle = (v: unknown): v is AisleId => typeof v === "string" && v in LABEL;

/** Common items, by the word or phrase most lists use. Checked before the model is asked. */
const COMMON: Record<AisleId, string[]> = {
  produce: [
    "apple", "avocado", "banana", "berries", "blueberries", "broccoli", "cabbage", "capsicum", "carrot", "cauliflower",
    "celery", "chilli", "coriander", "corn", "courgette", "cucumber", "garlic", "ginger", "grapes", "herbs", "kiwifruit",
    "kumara", "lemon", "lettuce", "lime", "mandarin", "mango", "mint", "mushroom", "onion", "orange", "parsley", "pear",
    "peas", "potato", "pumpkin", "salad", "spinach", "spring onion", "strawberries", "tomato", "watermelon", "fruit", "veg",
    "vegetables", "dates",
  ],
  bakery: ["bagels", "baguette", "bread", "buns", "croissants", "naan", "pita", "rolls", "roti", "tortillas", "wraps", "muffins"],
  deli: ["hummus", "olives", "dip", "falafel"],
  meat: ["beef", "chicken", "fish", "lamb", "mince", "prawns", "salmon", "sausages", "steak", "tuna steak", "mutton", "goat", "turkey"],
  dairy: [
    "butter", "cheese", "cream", "eggs", "feta", "halloumi", "labneh", "milk", "paneer", "sour cream", "yoghurt", "yogurt",
    "custard", "oat milk", "almond milk", "soy milk",
  ],
  frozen: ["frozen peas", "frozen berries", "ice cream", "ice", "frozen chips", "fish fingers", "frozen vegetables", "hash browns"],
  pantry: [
    "baking powder", "baking soda", "beans", "breadcrumbs", "cereal", "chickpeas", "coconut milk", "coffee", "cornflour",
    "couscous", "curry paste", "flour", "honey", "jam", "ketchup", "lentils", "mayonnaise", "noodles", "oats", "oil",
    "olive oil", "pasta", "pasta sauce", "peanut butter", "pepper", "rice", "salt", "soy sauce", "spices", "stock", "sugar",
    "tea", "tinned tomatoes", "tomato sauce", "tuna", "vinegar", "weet-bix", "weetbix", "yeast", "vanilla", "cumin",
    "turmeric", "garam masala", "tahini", "nutella", "porridge", "muesli", "granola", "maple syrup",
  ],
  snacks: ["biscuits", "chips", "chocolate", "crackers", "lollies", "muesli bars", "nuts", "popcorn", "rice crackers", "almonds", "cashews"],
  drinks: ["juice", "lemonade", "soft drink", "sparkling water", "water", "cordial", "coke", "kombucha"],
  baby: ["formula", "nappies", "baby wipes", "wipes", "baby food"],
  health: [
    "conditioner", "deodorant", "floss", "mouthwash", "panadol", "paracetamol", "plasters", "razors", "shampoo", "soap",
    "sunscreen", "tampons", "pads", "toothbrush", "toothpaste", "vitamins", "body wash", "moisturiser", "tissues", "cotton buds",
  ],
  household: [
    "batteries", "bin bags", "bin liners", "bleach", "cling film", "dish soap", "dishwasher tablets", "dishwashing liquid",
    "foil", "glad wrap", "laundry powder", "laundry liquid", "light bulbs", "paper towels", "rubbish bags", "sponges",
    "spray and wipe", "toilet paper", "baking paper", "napkins", "fabric softener", "dishwash",
  ],
  pets: ["cat food", "dog food", "cat litter", "kitty litter", "pet food"],
  other: [],
};

const PHRASES = new Map<string, AisleId>();
for (const [aisle, words] of Object.entries(COMMON) as [AisleId, string[]][]) for (const w of words) PHRASES.set(w, aisle);

/** "Bananas" → "banana", "tomatoes" → "tomato", "berries" stays. */
function singular(word: string): string {
  if (PHRASES.has(word)) return word;
  if (word.endsWith("oes") && PHRASES.has(word.slice(0, -2))) return word.slice(0, -2);
  if (word.endsWith("s") && PHRASES.has(word.slice(0, -1))) return word.slice(0, -1);
  return word;
}

/**
 * An aisle from the list of common items, or null if it isn't one. Tries the
 * whole name, then the longest run of words in it, so "2L blue top milk" and
 * "Frozen peas" both land where they should ("frozen peas" beats "peas").
 */
export function guessAisle(name: string): AisleId | null {
  const words = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !/^\d/.test(w))
    .map(singular);
  for (let len = Math.min(words.length, 3); len >= 1; len--) {
    // Prefer phrases at the end ("chocolate milk" is milk; "milk chocolate" is chocolate).
    for (let start = words.length - len; start >= 0; start--) {
      const hit = PHRASES.get(words.slice(start, start + len).join(" "));
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Open items grouped by aisle in walking order. Items not sorted yet come
 * first, in a group with no aisle, so a new item is seen straight away.
 */
export function groupByAisle(items: Grocery[]): { aisle: AisleId | null; items: Grocery[] }[] {
  const groups = new Map<AisleId | null, Grocery[]>();
  for (const g of items) {
    const a = isAisle(g.category) ? g.category : null;
    groups.set(a, [...(groups.get(a) ?? []), g]);
  }
  const order: (AisleId | null)[] = [null, ...AISLE_IDS];
  return order.filter((a) => groups.has(a)).map((a) => ({ aisle: a, items: groups.get(a)! }));
}
