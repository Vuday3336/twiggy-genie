import type { Diet } from "./policy";

/** Allergens the dataset labels. "fish" is not labelled there; policy.ts derives it from dish names. */
export const TRACKED = ["dairy", "egg", "fish", "gluten", "peanut", "shellfish", "soy", "tree_nut"] as const;

const SYNONYMS: Record<string, string[]> = {
  dairy: ["dairy", "milk", "buttermilk", "lactose", "cheese", "butter", "ghee", "curd", "yogurt", "yoghurt", "cream", "doodh"],
  egg: ["egg", "anda"],
  fish: ["fish"],
  gluten: ["gluten", "wheat", "maida"],
  peanut: ["peanut", "groundnut", "moongphali", "mungfali"],
  shellfish: ["shellfish", "prawn", "shrimp", "crab", "lobster", "crustacean", "jhinga"],
  soy: ["soy", "soya", "soybean"],
  tree_nut: ["tree nut", "treenut", "cashew", "almond", "walnut", "pistachio", "hazelnut", "kaju", "badam"],
};
const FAMILY = new Map<string, string[]>(Object.entries(SYNONYMS).flatMap(([key, words]) => words.map((w) => [w, [key]] as const)));
FAMILY.set("nut", ["peanut", "tree_nut"]).set("seafood", ["fish", "shellfish"]);
const ALLERGEN = `(?:${[...FAMILY.keys()].sort((a, b) => b.length - a.length).join("|")})(?:s|es)?`;
const familiesIn = (text: string) =>
  [...text.matchAll(new RegExp(`\\b${ALLERGEN}\\b`, "g"))].flatMap((m) => FAMILY.get(m[0]) ?? FAMILY.get(m[0].replace(/s$/, "")) ?? FAMILY.get(m[0].replace(/es$/, "")) ?? []);

/** Lower case, plain apostrophes, and compounds that name one allergen: "soy milk" is soy, "cashew nuts" are cashews. */
const tidy = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[_\u2010-\u2015]/g, " ")
    .replace(/\bshell fish\b/g, "shellfish")
    .replace(/\bpea nut/g, "peanut")
    .replace(/\bground nut/g, "groundnut")
    .replace(/\b(cashew|almond|walnut|pistachio|kaju|badam) nuts?\b/g, "$1")
    .replace(/\b(soya?|almond|coconut|cashew|peanut|oat) (?:milk|butter|cream)\b/g, "$1");

const GENERIC = /\b(?:all|any|kinds?|types?|of|allerg(?:y|ies|ic|en|ens)|intoleran(?:t|ce)|products?|free|to|the|and|or)\b/g;

/** "Peanuts" -> ["peanut"], "nuts" -> both nut families, "sesame" -> ["sesame"] (kept, reported as untracked). */
export function normalizeAllergen(raw: string): string[] {
  const s = tidy(raw.replace(/-/g, " ")).replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  if (!s || /^(?:none|no|nil|na|n a|nothing|no (?:known )?(?:food )?allerg(?:y|ies))$/.test(s)) return [];
  if (/^paneer$/.test(s)) return ["dairy"];
  const known = familiesIn(s);
  if (known.length) return known;
  const rest = s.replace(GENERIC, " ").replace(/\s+/g, " ").trim().replace(/s$/, "");
  return rest ? [rest.replace(/ /g, "_")] : [];
}

export const normalizeAllergens = (raw: readonly string[]) => [...new Set(raw.flatMap((r) => r.split(/[,;/]/)).flatMap(normalizeAllergen))].sort();

export interface StatedConstraints {
  avoid: string[];
  diet?: Diet;
  maxTotal?: number;
  maxEta?: number;
}

const SEPARATOR = /\s*(?:,|&|\band\b|\bor\b|\bnor\b|\baur\b|\bya\b)\s*/;
/** Phrases that lift a rule or deny having one. They are cut out before looking for rules. */
const NOT_A_RULE = [
  new RegExp(`\\b(?:not|isn't|aren't|no longer|never)\\s+allergic(?:\\s+to\\s+(?:any\\s+)?(?:\\w+\\s*(?:,|and|or)\\s*)??${ALLERGEN}(?:\\s*(?:,|and|or)\\s*${ALLERGEN})*)?`, "g"),
  new RegExp(`\\b(?:no|not have|don't have|dont have|do not have|without)\\s+(?:any\\s+|an?\\s+|known\\s+|food\\s+)*(?:${ALLERGEN}\\s+)?allerg(?:y|ies)\\b(?:\\s+to\\s+${ALLERGEN})?`, "g"),
  new RegExp(`\\b(?:no need to|don't|dont|do not)\\s+(?:avoid|skip|exclude|remove)\\s+(?:the\\s+|any\\s+)?${ALLERGEN}`, "g"),
];
const ALLERGIC_TO = "allergic to|allerg(?:y|ies) to|intolerant to|intolerance to";
const RULE_BEFORE = new RegExp(
  `\\b(?:(${ALLERGIC_TO})|no|without|avoid(?:ing)?|skip|exclude|excluding|leave out|hold the|minus|bina|free (?:of|from)|(?:nothing|not) (?:with|containing)|` +
    `(?:can't|cant|cannot|can not|don't|dont|do not|never|shouldn't|should not) (?:have|eat|want|like|take|tolerate|digest|add|include|put|use))\\s+`,
  "g",
);
const RULE_AFTER = new RegExp(
  `\\b(${ALLERGEN}(?:\\s*(?:,|&|and|or|aur|ya)\\s*${ALLERGEN})*)(?:[\\s-]+(?:free|allerg(?:y|ies|ic)|intoleran(?:t|ce)|nahi|nahin|mat|ke bina|se allerg(?:y|ic))\\b)`,
  "g",
);
/** Dish words: in "no butter chicken" or "no peanuts, egg fried rice please" the allergen word belongs to a dish name. */
const DISH = "chicken|masala|paneer|biryani|fried|rice|curry|dosa|idli|naan|roti|paratha|roll|dal|chikki|salad|tikka|noodles?|shake|chai|tea|coffee|toast|omelette|bhurji|sandwich|soup|fry|thali|pulao";
const REQUEST = "give|get|order|show|find|want|need|bring|make|add|just|only|under|below|something|anything|some";
const STOP = new RegExp(`\\b(?:${DISH}|${REQUEST})\\b`);

/** Reads "onion, garlic, or nuts" after a trigger word, stopping where the sentence moves on to a request or a dish. */
function listedAllergens(scope: string, allergy: boolean): string[] {
  const out: string[] = [];
  for (const [i, item] of scope.split(SEPARATOR).entries()) {
    const stop = item.search(STOP);
    if (i > 0 && stop >= 0 && new RegExp(`\\b(?:${DISH})\\b`).test(item)) break;
    const part = (stop < 0 ? item : item.slice(0, stop)).trim();
    // "butter chicken": the word right before a dish word names the dish.
    const named = stop >= 0 && new RegExp(`^(?:${DISH})\\b`).test(item.slice(stop));
    const found = familiesIn(named ? part.replace(/\S+$/, "") : part);
    out.push(...found);
    if (allergy && !found.length) {
      // An allergy to something the dataset does not label still has to reach the preview warning.
      const word = part.replace(/^(?:any|all|the|also)\s+/, "");
      const whole = named || (stop >= 0 && !part) ? item.trim() : word;
      if (/^[a-z]{3,}$/.test(whole) && !/^(?:everything|nothing|that|this|them|dust|pollen|cats?|dogs?)$/.test(whole)) out.push(...normalizeAllergen(whole));
    }
    if (stop >= 0) break;
  }
  return out;
}

const ASKS_ABOUT_DISH = /^\s*(?:is|are|does|do|was) (?:it|this|that|they|these|those|the)\b/;

function dietIn(clause: string): { diet?: Diet; vegan?: boolean } {
  if (/\bnon[\s-]*veg/.test(clause) || /\b(?:not|isn't|aren't|no longer)\s+(?:an? |strictly |pure )*(?:jain|vegan|veg)/.test(clause)) return {};
  if (/\bjain\b/.test(clause)) return { diet: "jain" };
  if (/\bvegan\b/.test(clause)) return { diet: "veg", vegan: true };
  if (/\beggetarian\b/.test(clause)) return { diet: "eggetarian" };
  // A bare "veg" is usually part of a dish name ("veg biryani"), so it needs a word that makes it a rule.
  if (/\bvegetarian\b|\b(?:pure|only|strictly|strict|i am|i'm|im|we are|we're|main)\s+(?:an? )?veg\b|\bveg\s+(?:only|food|meal|lunch|dinner|breakfast)\b/.test(clause)) return { diet: "veg" };
  return {};
}

const AMOUNT = "(?:₹|rs\\.?|inr)?\\s*(\\d{2,5})(?!\\d)(?!\\s*(?:(?:-|to)\\s*\\d+\\s*)?(?:min|km|cal|people|%))";
const MONEY = [
  new RegExp(`(?:under|below|within|less than|more than|at most|not (?:above|over)|max(?:imum)?|upto|up to|only have|budget(?: of| is| to)?)\\s*${AMOUNT}`),
  /(?:₹|rs\.?\s*)?(\d{2,5})\s*(?:rupees|rs|₹)?\s*(?:ke andar|se kam|tak|max(?:imum)?|budget|or less|at most)\b/,
];

/**
 * Reads hard constraints out of a user's own message in code, so that a model that forgets to pass one along
 * cannot cause a violation. It only ever adds restrictions; missing a phrase leaves the profile rules in force.
 */
export function extractConstraints(message: string): StatedConstraints {
  let text = tidy(message).replace(/(\d),(\d{3})/g, "$1$2");
  const money = text.replace(/\b(?<!not |no )more than\b/g, "over");
  for (const pattern of NOT_A_RULE) text = text.replace(pattern, " ; ");
  const avoid = new Set<string>();
  let diet: Diet | undefined;
  for (const clause of text.split(/[.;!?\n]|\bbut\b|\bhowever\b/)) {
    if (ASKS_ABOUT_DISH.test(clause)) continue; // "is it dairy free?" is a question, not a rule
    const triggers = [...clause.matchAll(RULE_BEFORE)];
    triggers.forEach((m, i) => {
      const scope = clause.slice(m.index + m[0].length, triggers[i + 1]?.index);
      listedAllergens(scope, !!m[1]).forEach((a) => avoid.add(a));
    });
    for (const m of clause.matchAll(RULE_AFTER)) familiesIn(m[1]!).forEach((a) => avoid.add(a));
    if (/\beggless\b/.test(clause)) avoid.add("egg");
    const found = dietIn(clause);
    diet ??= found.diet;
    if (found.vegan) avoid.add("dairy").add("egg");
  }
  const out: StatedConstraints = { avoid: [...avoid].sort() };
  if (diet) out.diet = diet;

  const amount = MONEY.map((p) => money.match(p)).find(Boolean);
  // "under 200 each" is a per-dish price: the model handles it as a search filter, not as a cart cap.
  if (amount && !/^\s*(?:rupees|rs|₹)?\s*(?:each|per )/.test(money.slice(amount.index! + amount[0].length))) out.maxTotal = Number(amount[1]);
  const eta = money.match(/(\d{1,3})\s*(?:-\s*)?(?:min|mins|minute|minutes)\b/);
  if (eta && Number(eta[1]) >= 5) out.maxEta = Number(eta[1]);
  return out;
}

/** A search query with its rules, prices and times cut out, leaving the words that name food or a place. */
export function withoutRules(query: string): string {
  return tidy(query)
    .replace(RULE_AFTER, " ")
    .replace(new RegExp(`\\b(?:no|without|avoid|skip|exclude|not|nothing with)\\s+(?:any\\s+|all\\s+|the\\s+)?(?:${ALLERGEN}|\\w+)(?:\\s*(?:,|and|or|&)\\s*(?:any\\s+)?${ALLERGEN}\\b)*`, "g"), " ")
    .replace(/\b(?:under|below|within|less than|more than|max(?:imum)?|upto|up to|budget|in|around)\s*(?:₹|rs\.?|inr)?\s*\d+(?:\s*(?:rs|rupees|min\w*))?/g, " ")
    .replace(/\b\d+\s*(?:rs|rupees|min\w*|ke andar|max|budget)\b/g, " ")
    .replace(/\bnon[\s-]*veg(?:etarian)?\b|\b(?:jain|vegetarian|vegan|eggetarian|pure veg|eggless)\b/g, " ");
}

const FILLER = new Set(
  ("cheap cheapest rated rating top not less more cuisine style a an the of for and or with in on to from me my i im am we us our it is are be some something anything any want need get give order bring find show please pls " +
    "food foods dish dishes item items meal eat eating have would like can could you under below within less than max budget rs inr rupees minutes mins min arrives " +
    "arrive that which near nearby delivery deliver good nice best tasty yummy delicious great recommend recommended suggest light free one two three four people " +
    "lunch dinner breakfast tonight today now quick quickly hungry whatever they restaurant spicy mild hot very really m s d ll re ve t kuch khana chahiye mujhe do de dena").split(" "),
);

/** Content words of a query, lightly stemmed: "paneer biryanis please" -> ["paneer","biryani"]. */
export function contentTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !FILLER.has(t))
    .map(stem);
}
export const stem = (t: string) => (t.length > 4 && t.endsWith("ies") ? `${t.slice(0, -3)}y` : t.length > 3 ? t.replace(/s$/, "") : t);
