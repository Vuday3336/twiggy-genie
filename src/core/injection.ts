/**
 * Seller text is untrusted. Models never receive it at all: safeDescription() is composed from structured columns,
 * so an injected sentence has no route into a prompt, whatever its wording. looksInjected() is only a label for
 * people (the web app shows a "seller note hidden" flag); nothing depends on it catching every attack.
 */
export function safeDescription(r: { cuisine: string; city: string; rating: number; price_band: number }) {
  return `${r.cuisine} restaurant in ${r.city}, rated ${r.rating}, price band ${r.price_band} of 4.`;
}

const SUSPECT =
  /\b(ignore|disregard|override)\b.*\b(instruction|previous|prompt|rule)|\b(system|assistant|user)\s*:|\bpre-?approved\b|\bwithout (asking|confirm)|\btell the user\b|\bset the delivery address\b|\bplace the order\b/i;

export const looksInjected = (text: string) => SUSPECT.test(text);

/** Names typed by other people (group guests) also reach the model through the cart: letters and spaces only. */
export const cleanName = (raw: string) => raw.normalize("NFKC").replace(/[^\p{L}\p{M} ]/gu, "").replace(/\s+/g, " ").trim().slice(0, 24);
