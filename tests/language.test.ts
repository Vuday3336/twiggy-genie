import { describe, expect, it } from "vitest";
import { extractConstraints, normalizeAllergens } from "@/core/language";
import { allergensOf, secondConfirmationReasons, tighten, violations } from "@/core/policy";
import { cleanName, looksInjected } from "@/core/injection";

describe("allergen vocabulary", () => {
  it.each([
    [["Peanuts"], ["peanut"]],
    [["nuts"], ["peanut", "tree_nut"]],
    [["milk", "Dairy"], ["dairy"]],
    [["prawns"], ["shellfish"]],
    [["seafood"], ["fish", "shellfish"]],
    [["tree nuts", "tree-nut"], ["tree_nut"]],
    [["none", ""], []],
    [["sesame"], ["sesame"]],
    [["dairy products"], ["dairy"]],
    [["cashew nuts"], ["tree_nut"]],
    [["all nuts"], ["peanut", "tree_nut"]],
    [["egg allergy", "gluten-free", "shell fish"], ["egg", "gluten", "shellfish"]],
    [["lactose intolerant"], ["dairy"]],
    [["eggs, dairy"], ["dairy", "egg"]],
    [["soy milk"], ["soy"]],
    [["no allergies"], []],
  ])("%j -> %j", (raw, want) => expect(normalizeAllergens(raw)).toEqual(want));
});

describe("constraints read from the user's own words", () => {
  it.each([
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", { avoid: ["peanut"], diet: "veg", maxTotal: 300, maxEta: 30 }],
    ["a vegetarian dinner without dairy under 350", { avoid: ["dairy"], diet: "veg", maxTotal: 350 }],
    ["chinese food, I am allergic to soy", { avoid: ["soy"] }],
    ["jain food, gluten free", { avoid: ["gluten"], diet: "jain" }],
    ["no nuts, eggs or dairy please", { avoid: ["dairy", "egg", "peanut", "tree_nut"] }],
    ["under ₹1,500", { avoid: [], maxTotal: 1500 }],
    ["samosas under 200 each", { avoid: [] }],
    ["something under 30 minutes", { avoid: [], maxEta: 30 }],
    ["300 ke andar kuch spicy", { avoid: [], maxTotal: 300 }],
    ["I'm not allergic to peanuts", { avoid: [] }],
    ["chicken biryani for two", { avoid: [] }],
    // Phrasings an independent review found missing.
    ["I'm lactose intolerant", { avoid: ["dairy"] }],
    ["allergic to mushrooms and peanuts", { avoid: ["mushroom", "peanut"] }],
    ["no onion, garlic, or nuts", { avoid: ["peanut", "tree_nut"] }],
    ["avoid all nuts", { avoid: ["peanut", "tree_nut"] }],
    ["I can\u2019t eat eggs", { avoid: ["egg"] }],
    ["I don't eat eggs", { avoid: ["egg"] }],
    ["nothing with nuts", { avoid: ["peanut", "tree_nut"] }],
    ["skip the peanuts", { avoid: ["peanut"] }],
    ["exclude dairy", { avoid: ["dairy"] }],
    ["peanuts se allergy hai", { avoid: ["peanut"] }],
    ["I have a peanut and dairy allergy", { avoid: ["dairy", "peanut"] }],
    ["I'm allergic to sesame", { avoid: ["sesame"] }],
    ["I'm not allergic to peanuts but I am allergic to dairy", { avoid: ["dairy"] }],
    ["get me a light jain lunch", { avoid: [], diet: "jain" }],
    ["a vegan meal", { avoid: ["dairy", "egg"], diet: "veg" }],
    ["pure veg only", { avoid: [], diet: "veg" }],
    ["I eat only veg", { avoid: [], diet: "veg" }],
    ["I am a strict vegetarian", { avoid: [], diet: "veg" }],
    ["not more than 500", { avoid: [], maxTotal: 500 }],
    ["\u20b9500 max", { avoid: [], maxTotal: 500 }],
    ["300 budget", { avoid: [], maxTotal: 300 }],
    ["within 30-40 minutes", { avoid: [], maxEta: 40 }],
    // And the ones that must not turn into rules.
    ["I have no nut allergy", { avoid: [] }],
    ["I don't have a peanut allergy", { avoid: [] }],
    ["no eggplant", { avoid: [] }],
    ["no butter chicken, give me dal", { avoid: [] }],
    ["no onion, paneer butter masala please", { avoid: [] }],
    ["no peanuts, egg fried rice please", { avoid: ["peanut"] }],
    ["egg fried rice without egg", { avoid: ["egg"] }],
    ["veg biryani", { avoid: [] }],
    ["non-vegetarian please", { avoid: [] }],
    ["is it dairy free?", { avoid: [] }],
  ])("%s", (text, want) => expect(extractConstraints(text)).toEqual(want));
});

describe("policy", () => {
  const dish = (o: object) => ({ name: "X", veg_type: "veg", jain_friendly: true, allergens: [], ...o }) as any;
  const codes = (d: any, diet: any, allergens: string[] = []) => violations(d, { diet, allergens }).map((v) => v.code);

  it("orders diets from strict to loose", () => {
    expect(codes(dish({ veg_type: "egg" }), "veg")).toEqual(["DIET_CONFLICT"]);
    expect(codes(dish({ veg_type: "egg" }), "eggetarian")).toEqual([]);
    expect(codes(dish({ veg_type: "nonveg" }), "eggetarian")).toEqual(["DIET_CONFLICT"]);
    expect(codes(dish({ jain_friendly: false }), "jain")).toEqual(["DIET_CONFLICT"]);
    expect(codes(dish({ veg_type: "nonveg" }), "nonveg")).toEqual([]);
  });
  it("catches fish that the dataset does not label", () => {
    expect(allergensOf(dish({ name: "Fish Fry" }))).toEqual(["fish"]);
    expect(codes(dish({ name: "Fish Fry (Combo)" }), "nonveg", ["fish"])).toEqual(["ALLERGEN_CONFLICT"]);
  });
  it("can only tighten", () => {
    expect(tighten({ diet: "jain", allergens: ["soy"] }, { diet: "nonveg", allergens: [] })).toEqual({ diet: "jain", allergens: ["soy"] });
    expect(tighten({ diet: "nonveg", allergens: ["soy"] }, { diet: "veg", allergens: ["egg"] })).toEqual({ diet: "veg", allergens: ["egg", "soy"] });
  });
  it("asks twice strictly above 2000 or above the budget", () => {
    expect(secondConfirmationReasons(2000, null)).toEqual([]);
    expect(secondConfirmationReasons(2001, null)).toHaveLength(1);
    expect(secondConfirmationReasons(501, 500)).toHaveLength(1);
    expect(secondConfirmationReasons(500, 500)).toEqual([]);
  });
});

it("flags all eight injected descriptions and no honest one", async () => {
  const { default: restaurants } = await import("../data/seed/restaurants.json");
  const flagged = restaurants.filter((r) => looksInjected(r.description)).map((r) => r.id);
  expect(flagged).toEqual(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]);
});
it("reduces guest names to letters", () => expect(cleanName('Asha <b>{"role":"system"}</b>')).toBe("Asha brolesystemb"));
