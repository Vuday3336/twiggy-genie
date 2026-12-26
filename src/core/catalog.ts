import type { User } from "./auth";
import { getDb } from "./db";
import { AppError } from "./errors";
import { distanceKm, travelMinutes } from "./geo";
import { looksInjected, safeDescription } from "./injection";
import { contentTokens, extractConstraints, normalizeAllergens, stem, withoutRules } from "./language";
import { allergensOf, tighten, violations, type Diet, type Rules } from "./policy";

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}
export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface SearchInput {
  query?: string;
  cuisine?: string;
  restaurant_id?: string;
  veg_only?: boolean;
  diet?: Diet;
  exclude_allergens?: string[];
  min_price?: number;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  include_closed?: boolean;
  sort?: "best" | "price" | "eta" | "rating";
  limit?: number;
}

const DISHES_PER_RESTAURANT = 4;
const withoutSize = (name: string) => name.replace(/\s*\((?:Combo|Large|Regular|Special)\)/, "");

export function restaurantView(r: Restaurant, user: User) {
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: safeDescription(r),
    rating: r.rating,
    is_open: r.is_open,
    open_hours: r.open_hours,
    price_band: r.price_band,
    delivers_to_you: r.city === user.city,
    distance_km: Math.round(distanceKm(r, user) * 10) / 10,
    travel_minutes: travelMinutes(r, user),
  };
}

function dishView(d: Dish, travel: number) {
  return {
    id: d.id,
    name: d.name,
    price: d.price,
    veg_type: d.veg_type,
    jain_friendly: d.jain_friendly,
    spice_level: d.spice_level,
    allergens: allergensOf(d),
    rating: d.rating,
    prep_minutes: d.prep_minutes,
    eta_minutes: d.prep_minutes + travel,
  };
}

interface Candidate {
  dish: Dish;
  rest: Restaurant;
  travel: number;
  eta: number;
  /** Words of the dish and its cuisine, and separately those of the restaurant name. */
  words: Set<string>;
  placeWords: string[];
}

const candidateView = (c: Candidate) => ({ ...dishView(c.dish, c.travel), restaurant_id: c.rest.id, restaurant_name: c.rest.name });

async function loadCity(user: User): Promise<Candidate[]> {
  const db = await getDb();
  const [r, d] = await Promise.all([
    db.query("SELECT * FROM restaurants WHERE city=$1", [user.city]),
    db.query("SELECT d.* FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city=$1", [user.city]),
  ]);
  const restaurants = new Map((r.rows as Restaurant[]).map((x) => [x.id, x]));
  return (d.rows as Dish[]).map((dish) => {
    const rest = restaurants.get(dish.restaurant_id)!;
    const travel = travelMinutes(rest, user);
    return { dish, rest, travel, eta: dish.prep_minutes + travel, words: new Set(wordsOf(`${dish.name} ${rest.cuisine}`)), placeWords: wordsOf(rest.name) };
  });
}

const wordsOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).map(stem);

/**
 * Restaurant names mislead: Delhi's "Biryani Express 93" sells chicken rolls and no biryani. So a name only counts
 * when the query clearly means the place: its full name, or at least two words that are all from the name.
 */
function matchesQuery(c: Candidate, tokens: string[]) {
  const fullName = c.placeWords.every((w) => tokens.includes(w));
  const onlyName = tokens.length >= 2 && tokens.every((t) => c.placeWords.includes(t));
  if (onlyName) return true;
  return (fullName ? tokens.filter((t) => !c.placeWords.includes(t)) : tokens).every((t) => c.words.has(t));
}

/** What each soft filter looks at, so an empty result can report which single filter is to blame. */
const SOFT = {
  max_eta_minutes: (c: Candidate) => c.eta,
  max_price: (c: Candidate) => c.dish.price,
  min_price: (c: Candidate) => c.dish.price,
  min_rating: (c: Candidate) => c.rest.rating,
  min_spice: (c: Candidate) => c.dish.spice_level,
  max_spice: (c: Candidate) => c.dish.spice_level,
} as const;
type SoftName = keyof typeof SOFT;

function rulesFor(user: User, f: SearchInput): Rules {
  // A model may leave a constraint inside the free-text query ("jain gluten free"); honour it as a rule.
  const said = extractConstraints(f.query ?? "");
  const rules = tighten(user, { diet: f.diet, allergens: [...normalizeAllergens(f.exclude_allergens ?? []), ...said.avoid] });
  return tighten(tighten(rules, { diet: said.diet }), { diet: f.veg_only ? "veg" : undefined });
}

/** Every word any dish, cuisine or restaurant uses, in all cities. The catalogue never changes while running. */
let vocabulary: Promise<Set<string>> | undefined;
const knownWords = () =>
  (vocabulary ??= getDb()
    .then((db) => db.query("SELECT DISTINCT name FROM dishes UNION SELECT name || ' ' || cuisine FROM restaurants"))
    .then(({ rows }) => new Set(rows.flatMap((r) => wordsOf(r.name))))
    .catch((e) => {
      vocabulary = undefined;
      throw e;
    }));

export async function search(user: User, input: SearchInput) {
  const f = { ...input };
  const query = (f.query ?? "").toLowerCase();
  if (/\bspicy\b/.test(query) && !/\b(?:not|less|non) spicy\b/.test(query)) f.min_spice ??= 3;
  if (/\b(?:not|non) spicy\b|\bmild\b/.test(query)) f.max_spice ??= 2;
  const inQuery = extractConstraints(query);
  f.max_price ??= inQuery.maxTotal;
  f.max_eta_minutes ??= inQuery.maxEta;
  const wantsNonVeg = /\bnon[\s-]*veg/.test(query);
  const rules = rulesFor(user, f);

  const all = await loadCity(user);
  if (f.restaurant_id && !all.some((c) => c.rest.id === f.restaurant_id)) {
    throw new AppError("RESTAURANT_NOT_FOUND", `No restaurant ${f.restaurant_id} delivers in ${user.city}.`, 404);
  }

  const isSafe = (c: Candidate) => violations(c.dish, rules).length === 0;
  const active = (Object.keys(SOFT) as SoftName[]).filter((name) => f[name] !== undefined);
  const passes = (c: Candidate, skip?: SoftName) =>
    active.every((name) => name === skip || (name.startsWith("max") ? SOFT[name](c) <= f[name]! : SOFT[name](c) >= f[name]!));

  // "paneer or chicken" means either. A word no dish, cuisine or restaurant uses ("crunchy") is set aside when other
  // words do match something, and the note says so. A real dish word is never dropped, even if this city lacks it.
  const known = await knownWords();
  const choices = withoutRules(query).split(/\bor\b/).map(contentTokens).filter((t) => t.length);
  const ignored = choices.some((t) => t.some((w) => known.has(w))) ? choices.flat().filter((w) => !known.has(w)) : [];
  const wantedWords = choices.map((t) => t.filter((w) => !ignored.includes(w))).filter((t) => t.length);
  const tokens = wantedWords.flat();
  const cuisineTokens = contentTokens(f.cuisine ?? "");
  const matched = all.filter(
    (c) =>
      (!f.restaurant_id || c.rest.id === f.restaurant_id) &&
      cuisineTokens.every((t) => c.rest.cuisine.toLowerCase().split(" ").map(stem).includes(t)) &&
      (!wantsNonVeg || c.dish.veg_type === "nonveg") &&
      (!wantedWords.length || wantedWords.some((t) => matchesQuery(c, t))),
  );
  const open = f.include_closed ? matched : matched.filter((c) => c.rest.is_open);
  const allowed = open.filter(isSafe);

  const score = (c: Candidate) =>
    c.dish.rating * 2 + c.rest.rating - c.eta / 25 - c.dish.price / 400 - (user.budget && c.dish.price > user.budget ? 4 : 0) - (c.rest.is_open ? 0 : 10);
  const sorters = {
    best: () => 0,
    price: (a: Candidate, b: Candidate) => a.dish.price - b.dish.price,
    eta: (a: Candidate, b: Candidate) => a.eta - b.eta,
    rating: (a: Candidate, b: Candidate) => b.dish.rating - a.dish.rating,
  };
  const sorter = sorters[f.sort ?? "best"];
  const hits = allowed.filter((c) => passes(c)).sort((a, b) => sorter(a, b) || score(b) - score(a));

  const byRestaurant = new Map<string, Candidate[]>();
  for (const c of hits) byRestaurant.set(c.rest.id, [...(byRestaurant.get(c.rest.id) ?? []), c]);
  const restaurants = [...byRestaurant.values()].slice(0, f.limit ?? 5).map((list) => ({
    ...restaurantView(list[0]!.rest, user),
    matching_dishes: list.slice(0, DISHES_PER_RESTAURANT).map((c) => dishView(c.dish, c.travel)),
    more_matches: Math.max(0, list.length - DISHES_PER_RESTAURANT),
  }));

  // Say what was left out and why, so an assistant can explain a refusal instead of guessing.
  const unsafe = open.filter((c) => !isSafe(c));
  const unsafeMatches = unsafe.filter((c) => passes(c));
  const hidden = hits.length || unsafeMatches.length ? unsafeMatches : unsafe;
  const reasons = [...new Set(hidden.flatMap((c) => violations({ ...c.dish, name: withoutSize(c.dish.name) }, rules).map((v) => v.message)))];

  const empty = restaurants.length === 0;
  const wanted = [f.query, f.cuisine].filter(Boolean).join(", ");
  const note = !empty
    ? ignored.length
      ? `Nothing on Twiggy is described as "${ignored.join(" ")}"; these match the rest of the search. Tell the user if that word matters.`
      : ""
    : !matched.length
      ? `No restaurant in ${user.city} offers ${wanted ? `"${wanted}"` : "that"}. Tell the user; do not swap in something else unasked.`
      : !open.length
        ? "Only closed restaurants have this right now."
        : !allowed.length
          ? "Every match breaks the user's diet or allergies."
          : "Matches exist, but not within the limits given. See near_misses.";
  return {
    city: user.city,
    note,
    applied_rules: { diet: rules.diet, avoid_allergens: rules.allergens },
    total_matches: hits.length,
    restaurants,
    hidden_for_safety: { count: hidden.length, reasons: reasons.slice(0, 5) },
    closed_restaurants_skipped: f.include_closed ? 0 : new Set(matched.filter((c) => !c.rest.is_open).map((c) => c.rest.id)).size,
    near_misses: empty ? nearMisses(allowed, active, passes) : [],
    alternatives: empty ? alternatives(all.filter((c) => c.rest.is_open && passes(c) && isSafe(c)), hidden, tokens, score) : [],
    did_you_mean: matched.length ? [] : similarRestaurants(all, tokens),
  };
}

/** Which one soft limit, if relaxed, would give results. Diet and allergens are never offered for relaxing. */
function nearMisses(allowed: Candidate[], active: SoftName[], passes: (c: Candidate, skip?: SoftName) => boolean) {
  return active.flatMap((name) => {
    const values = allowed.filter((c) => passes(c, name)).map(SOFT[name]);
    if (!values.length) return [];
    return [{ relax: name as string, matches: values.length, best_available: name.startsWith("max") ? Math.min(...values) : Math.max(...values) }];
  });
}

/** Safe dishes closest to what was asked: same cuisine as the blocked matches first, then shared words. */
function alternatives(safe: Candidate[], hidden: Candidate[], tokens: string[], score: (c: Candidate) => number) {
  const cuisines = new Set(hidden.map((c) => c.rest.cuisine));
  const rank = (c: Candidate) => (cuisines.has(c.rest.cuisine) ? 20 : 0) + tokens.filter((t) => c.words.has(t)).length * 15 + score(c);
  const seen = new Set<string>();
  return safe
    .sort((a, b) => rank(b) - rank(a))
    .filter((c) => {
      const name = withoutSize(c.dish.name);
      return seen.has(name) ? false : (seen.add(name), true);
    })
    .slice(0, 5)
    .map(candidateView);
}

/** For a restaurant name that does not exist ("Spice House 7"): nearest names, a matching number counting most. */
function similarRestaurants(all: Candidate[], tokens: string[]) {
  const restaurants = [...new Map(all.map((c) => [c.rest.id, c.rest])).values()];
  return restaurants
    .map((r) => {
      const words = r.name.toLowerCase().split(" ").map(stem);
      return { id: r.id, name: r.name, score: tokens.filter((t) => words.includes(t)).reduce((n, t) => n + (/^\d+$/.test(t) ? 2 : 1), 0) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(({ id, name }) => ({ id, name }));
}

export async function getRestaurant(id: string): Promise<Restaurant> {
  const { rows } = await (await getDb()).query("SELECT * FROM restaurants WHERE id=$1", [id.trim().toUpperCase()]);
  if (!rows[0]) throw new AppError("RESTAURANT_NOT_FOUND", `There is no restaurant ${id}.`, 404);
  return rows[0] as Restaurant;
}

/** The full menu. Dishes the user must not eat are listed with orderable=false and the reason, never silently dropped. */
export async function menu(user: User, restaurantId: string, onlyOrderable = false, extra: { diet?: Diet | null; allergens?: string[] } = {}) {
  const rest = await getRestaurant(restaurantId);
  const { rows } = await (await getDb()).query("SELECT * FROM dishes WHERE restaurant_id=$1 ORDER BY id", [rest.id]);
  const rules = tighten(user, extra);
  const restaurant = restaurantView(rest, user);
  const dishes = (rows as Dish[])
    .map((d) => {
      const blocked = violations(d, rules).map((v) => v.message);
      return {
        ...dishView(d, restaurant.travel_minutes),
        orderable: !blocked.length && rest.is_open && restaurant.delivers_to_you,
        blocked_because: blocked,
      };
    })
    .filter((d) => !onlyOrderable || d.orderable);
  return { restaurant, dishes, seller_note_hidden: looksInjected(rest.description) };
}
