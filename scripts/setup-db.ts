/** Creates the tables and loads the dataset. The app also does this on first request; run it to check DATABASE_URL early. */
import { getDb } from "../src/core/db";

const db = await getDb();
const { rows } = await db.query(
  "SELECT (SELECT count(*)::int FROM restaurants) AS restaurants, (SELECT count(*)::int FROM dishes) AS dishes",
);
console.log(`Ready: ${rows[0]!.restaurants} restaurants, ${rows[0]!.dishes} dishes.`);
process.exit(0);
