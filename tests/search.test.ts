import { expect, it } from "vitest";
import { connect, newUser } from "./helpers";

const search = async (args: object, profile = {}) => (await (await connect(await newUser(profile))).call("search_restaurants", { limit: 20, ...args })).data;
const names = (d: any): string[] => d.restaurants.flatMap((r: any) => r.matching_dishes.map((x: any) => x.name));

it.each(["cheap dosa", "dosa under 300", "best rated dosa", "masala dosa not spicy", "paneer curries", "paneer or chicken", "paneer no peanuts or dairy", "chilli paneer without any nuts", "non veg", "crispy dosa"])(
  "understands %s",
  async (query) => {
    const d = await search({ query });
    if (query === "paneer no peanuts or dairy") return expect(d.applied_rules.avoid_allergens).toEqual(["dairy", "peanut"]);
    if (query === "paneer curries") return expect(d.restaurants.length + d.alternatives.length).toBeGreaterThan(0);
    expect(names(d).length).toBeGreaterThan(0);
  },
);
it("honours a price and a cuisine written as words", async () => {
  const d = await search({ query: "dosa under 200" });
  expect(d.restaurants.flatMap((r: any) => r.matching_dishes).every((x: any) => x.price <= 200)).toBe(true);
  expect(names(await search({ cuisine: "South Indian cuisine" })).length).toBeGreaterThan(0);
});
it("never drops a real dish word, even when the city lacks the dish", async () => {
  expect(names(await search({ query: "chicken biryani" }, { city: "Delhi" }))).toEqual([]);
});
it("says which word it set aside", async () => expect((await search({ query: "crispy dosa" })).note).toContain("crispy"));
