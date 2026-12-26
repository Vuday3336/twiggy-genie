import { AppError } from "./errors";
import { TRACKED } from "./language";

/**
 * The only place that decides whether a dish may be ordered. REST, MCP, Genie and group guests all pass through
 * here, so there is no path to an order that skips it. Pure functions: no I/O, no model.
 */
export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export const DIETS = ["jain", "veg", "eggetarian", "nonveg"] as const; // strictest first

export const HIGH_VALUE_LIMIT = 2000;

export interface DishFacts {
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
}
export interface Rules {
  diet: Diet;
  allergens: string[];
}
export interface Violation {
  code: "ALLERGEN_CONFLICT" | "DIET_CONFLICT";
  message: string;
}

export function parseDiet(raw: unknown): Diet {
  const s = String(raw ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (s === "vegetarian") return "veg";
  if (s === "nonvegetarian") return "nonveg";
  if ((DIETS as readonly string[]).includes(s)) return s as Diet;
  throw new AppError("INVALID_DIET", "diet must be one of veg, jain, eggetarian, nonveg.");
}

/** Combines two rule sets. The result is at least as strict as either: rules only tighten. */
export function tighten(base: Rules, extra: { diet?: Diet | null; allergens?: string[] }): Rules {
  const diet = extra.diet && DIETS.indexOf(extra.diet) < DIETS.indexOf(base.diet) ? extra.diet : base.diet;
  return { diet, allergens: [...new Set([...base.allergens, ...(extra.allergens ?? [])])].sort() };
}

/** Labelled allergens plus what the name gives away: the dataset serves "Fish Fry" with no fish label. */
export function allergensOf(dish: Pick<DishFacts, "name" | "allergens">): string[] {
  return /\bfish\b/i.test(dish.name) ? [...new Set([...dish.allergens, "fish"])] : dish.allergens;
}

/** Allergens nobody labels (say, sesame). We cannot promise safety for those, so we say so at preview. */
export const untracked = (allergens: string[]) => allergens.filter((a) => !(TRACKED as readonly string[]).includes(a));

export function violations(dish: DishFacts, rules: Rules): Violation[] {
  const out: Violation[] = [];
  const present = allergensOf(dish);
  const name = dish.name.toLowerCase();
  const hits = rules.allergens.filter((a) => present.includes(a) || name.includes(a.replace(/_/g, " ")));
  if (hits.length) {
    out.push({ code: "ALLERGEN_CONFLICT", message: `${dish.name} contains ${hits.map(label).join(" and ")}, which must be avoided.` });
  }
  const dietOk =
    rules.diet === "nonveg" ||
    (rules.diet === "eggetarian" && dish.veg_type !== "nonveg") ||
    (rules.diet === "veg" && dish.veg_type === "veg") ||
    (rules.diet === "jain" && dish.veg_type === "veg" && dish.jain_friendly);
  if (!dietOk) {
    const what = dish.veg_type === "nonveg" ? "is non-vegetarian" : dish.veg_type === "egg" ? "contains egg" : "is not Jain-friendly";
    out.push({ code: "DIET_CONFLICT", message: `${dish.name} ${what}, which does not fit a ${label(rules.diet)} diet.` });
  }
  return out;
}

export function assertAllowed(dish: DishFacts & { id: string }, rules: Rules) {
  const found = violations(dish, rules);
  if (found.length) {
    throw new AppError(found[0]!.code, `${found.map((v) => v.message).join(" ")} It was not added.`, 422, { dish_id: dish.id, violations: found });
  }
}

/** Reasons an order needs a second, separate yes. */
export function secondConfirmationReasons(total: number, budget: number | null): string[] {
  const out: string[] = [];
  if (total > HIGH_VALUE_LIMIT) out.push(`The total of ₹${total} is above ₹${HIGH_VALUE_LIMIT}.`);
  if (budget && total > budget) out.push(`The total of ₹${total} is above the usual budget of ₹${budget}.`);
  return out;
}

export const label = (s: string) => ({ tree_nut: "tree nuts", peanut: "peanuts", nonveg: "non-veg", veg: "vegetarian", jain: "Jain" })[s] ?? s.replace(/_/g, " ");
