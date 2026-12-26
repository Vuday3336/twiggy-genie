import type { Queryable } from "./db";

/** Loads the official dataset once, ids untouched. */
export async function seed(q: Queryable) {
  const { rows } = await q.query("SELECT count(*)::int AS n FROM dishes");
  if (rows[0]!.n > 0) return;
  const { default: restaurants } = await import("../../data/seed/restaurants.json");
  const { default: dishes } = await import("../../data/seed/dishes.json");
  await q.query(
    `INSERT INTO restaurants
     SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(
       id text, name text, city text, cuisine text, description text, lat double precision, lng double precision,
       rating double precision, open_hours text, is_open boolean, price_band integer)`,
    [JSON.stringify(restaurants)],
  );
  await q.query(
    `INSERT INTO dishes
     SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
            ARRAY(SELECT jsonb_array_elements_text(allergens)), price, prep_minutes, rating
     FROM jsonb_to_recordset($1::jsonb) AS d(
       id text, restaurant_id text, name text, veg_type text, jain_friendly boolean, spice_level integer,
       allergens jsonb, price integer, prep_minutes integer, rating double precision)`,
    [JSON.stringify(dishes)],
  );
}
