import { getDb } from "@/core/db";
import { route } from "@/lib/http";

export const dynamic = "force-dynamic";
export const GET = route(async () => {
  const { rows } = await (await getDb()).query("SELECT (SELECT count(*)::int FROM restaurants) AS restaurants, (SELECT count(*)::int FROM dishes) AS dishes");
  return { ok: true, ...rows[0] };
});
