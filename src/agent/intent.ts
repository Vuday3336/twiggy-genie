import type { StatedConstraints } from "@/core/language";
import { contentTokens, extractConstraints } from "@/core/language";
import type { SearchInput } from "@/core/catalog";
import { tighten, type Diet } from "@/core/policy";

/**
 * Ask or act? Three decisions are made here in code, before any model runs:
 *  1. isAffirmative: is this message nothing but a yes? Only then can a pending preview become an order.
 *  2. needsClarification: is there anything to act on at all?
 *  3. mergeStated: which hard constraints did the user state? They are injected into every later tool call.
 * Everything else, such as which dish fits best, is judgement and goes to the model.
 */

const YES = "yes|yep|yeah|yup|ya|yaa|haan|han|haa|ji|ok|okay|sure|confirm|confirmed|proceed|approved|perfect|theek|thik|bilkul|pakka|y";
const YES_FILLER =
  "please|pls|i|want|it|the|this|that|order|ahead|go|place|do|kar|karo|krdo|kardo|do|de|dijiye|hai|bhai|sir|genie|for|me|now|looks|good|great|fine|thanks|thank|you|absolutely|definitely|again|still|and|all";
const YES_PHRASE = /^(?:(?:please )?(?:go ahead|place (?:it|the order|this order|my order)|order (?:it|this)|do it|looks good|kar do|order kar do|confirm order|book it))\b/;

/** Strict on purpose: "yes but make it two" is an edit, not a confirmation. Unknown words mean no. */
export function isAffirmative(message: string): boolean {
  const words = message.toLowerCase().replace(/[^\p{L}\p{M}\p{N}? ]/gu, " ").trim().split(/\s+/);
  if (!words[0] || words.length > 8 || /[?\u274C\u{1F44E}\u{1F6AB}\u{1F645}\u270B]/u.test(message)) return false;
  const yes = new RegExp(`^(?:${YES}|हाँ|हां|जी|ठीक)$`);
  const filler = new RegExp(`^(?:${YES}|${YES_FILLER}|हाँ|हां|जी|ठीक|है|कर|दो)$`);
  return words.every((w) => filler.test(w)) && (words.some((w) => yes.test(w)) || YES_PHRASE.test(words.join(" ")));
}

const REFERS_BACK = /^(?:ok |okay |please |now |and )*(?:make (?:it|that|them|this)|same(?: again)?$|double|another one|one more|add (?:another|one more)|swap|replace|remove|change (?:it|that)|reduce|increase)\b/i;
const HAS_ANCHOR = /\b(?:spicy|teekha|mild|sweet|meetha|light|healthy|cheap|cheapest|quick|quickest|fast|fastest|usual|veg|vegetarian|jain|recommend\w*|suggest\w*)\b|\d{2,}/i;

/** The "Review order" button, or the same thing typed: goes straight to a preview. */
export const asksForReview = (message: string) => /^\W*(?:review|preview|check ?out)(?: (?:my|the))?(?: (?:order|cart))?\W*$/i.test(message);

export type Unclear = "refers_to_nothing" | "too_vague" | null;

export function needsClarification(message: string, s: { cartEmpty: boolean; hasOptions: boolean; alreadyAsked: boolean }): Unclear {
  if (!s.cartEmpty || s.hasOptions) return null; // there is something to refer to
  if (REFERS_BACK.test(message.trim())) return "refers_to_nothing";
  if (s.alreadyAsked) return null; // one question, then act
  return contentTokens(message).length === 0 && !HAS_ANCHOR.test(message) ? "too_vague" : null;
}

export interface Ledger {
  avoid: string[];
  diet?: StatedConstraints["diet"];
  /** null = the user explicitly lifted the limit */
  max_total?: number | null;
  max_eta?: number;
  /** Numbers the user has said. A spending limit from the model counts only if it is one of these. */
  heard?: number[];
}

const LIFTS_LIMIT =
  /\b(?:forget|ignore|drop|remove|raise|increase|lift|don'?t (?:worry|care|bother) about)\b.{0,20}\b(?:budget|limit)\b|\bno (?:budget|limit|spending limit)\b|\bgo over\b|\bover (?:budget )?is (?:fine|ok|okay)\b/i;
const KEEPS_LIMIT = /\b(?:don'?t|do not|never|without|not)\s+(?:go|going|exceed|cross|increase|raise|ignore|forget|remove|drop)\b|\b(?:keep|stay|stick)\b/i;
const DROPS_DIET = /\bnon[\s-]*veg\w*\s+(?:is |bhi )?(?:ok|okay|fine|chalega|too|also)\b|\b(?:not|no longer)\s+(?:a )?(?:vegetarian|vegan|jain)\b/i;

export function mergeStated(ledger: Ledger, message: string): Ledger {
  const said = extractConstraints(message);
  return {
    avoid: [...new Set([...ledger.avoid, ...said.avoid])].sort(),
    // Taking back a diet said in this chat is fine; the profile still applies underneath.
    diet: said.diet ?? (DROPS_DIET.test(message) ? undefined : ledger.diet),
    max_total: said.maxTotal ?? (LIFTS_LIMIT.test(message) && !KEEPS_LIMIT.test(message) ? null : ledger.max_total),
    max_eta: said.maxEta ?? ledger.max_eta,
    heard: [...new Set([...(ledger.heard ?? []), ...(message.replace(/,(?=\d{3})/g, "").match(/\d{2,5}/g) ?? []).map(Number)])].slice(-20),
  };
}

/** Cuisines that suit the hour in India, most fitting first. */
export function cuisinesForNow(now = new Date()): string[] {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now));
  if (hour >= 5 && hour < 11) return ["South Indian", "Healthy", "Street Food"];
  if (hour < 16 && hour >= 11) return ["Biryani", "North Indian", "South Indian", "Healthy"];
  if (hour < 19 && hour >= 16) return ["Street Food", "Desserts", "Chinese"];
  return ["North Indian", "Biryani", "Chinese", "Desserts"];
}

/** Puts the ledger under whatever arguments a model (or the basic agent) chose. The stricter side wins. */
export function applyLedger(tool: string, args: Record<string, unknown>, ledger: Ledger): Record<string, unknown> {
  const out = { ...args };
  if (tool === "search_restaurants" || tool === "add_to_cart") {
    const avoid = [...new Set([...((args.exclude_allergens as string[] | undefined) ?? []), ...ledger.avoid])];
    if (avoid.length) out.exclude_allergens = avoid;
    if (ledger.diet) out.diet = tighten({ diet: (args.diet as Diet) ?? "nonveg", allergens: [] }, { diet: ledger.diet }).diet;
  }
  if (tool === "search_restaurants" && ledger.max_eta) {
    out.max_eta_minutes = Math.min(ledger.max_eta, ((args as SearchInput).max_eta_minutes ?? Infinity) as number);
  }
  if (tool === "add_to_cart" || tool === "update_cart_item") {
    // Only the user's own words set the limit; a number the user never said is dropped.
    if (!ledger.heard?.includes(out.max_total as number)) delete out.max_total;
    if (ledger.max_total !== undefined) out.max_total = ledger.max_total ?? 100_000;
  }
  return out;
}
