/**
 * Orders dinner through /mcp with the official MCP client over real HTTP, the way Claude Desktop or Cursor would.
 *   npm run mcp:smoke                      # http://localhost:3000
 *   BASE_URL=https://... npm run mcp:smoke
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const post = (path: string, body: object, headers = {}) =>
  fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
const ok = (what: string) => console.log(`ok  ${what}`);

const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } };
assert.equal((await post("/mcp", init)).status, 401);
assert.equal((await post("/mcp", init, { authorization: "Bearer twg_wrong" })).status, 401);
ok("no token and a wrong token are both refused");

const { token } = await (await post("/api/eval/token", { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 })).json();
const client = new Client({ name: "twiggy-smoke", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
ok(`connected to ${client.getServerVersion()?.name}`);
ok(`tools: ${(await client.listTools()).tools.map((t) => t.name).join(", ")}`);

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const res: any = await client.callTool({ name, arguments: args });
  return { error: res.isError as boolean | undefined, data: JSON.parse(res.content[0].text) };
};

const found = await call("search_restaurants", { min_spice: 3, max_price: 300, max_eta_minutes: 40 });
const dish = found.data.restaurants[0].matching_dishes[0];
ok(`found ${dish.name} for ₹${dish.price}, ${dish.eta_minutes} min`);
assert.equal((await call("add_to_cart", { dish_id: "D0002" })).data.error.code, "DIET_CONFLICT");
ok("chicken refused for a vegetarian");
assert.equal((await call("add_to_cart", { dish_id: dish.id })).error, undefined);
assert.equal((await call("place_order", { confirmation_id: "cnf_invented" })).data.error.code, "INVALID_CONFIRMATION");
ok("invented confirmation id refused");
const preview = (await call("preview_order")).data;
const placed = (await call("place_order", { confirmation_id: preview.confirmation_id })).data;
assert.equal(placed.status, "placed");
ok(placed.message);
assert.equal((await call("place_order", { confirmation_id: preview.confirmation_id })).data.error.code, "CONFIRMATION_USED");
ok("the same confirmation id cannot be used twice");
ok(`track_order: ${(await call("track_order")).data.status}`);
ok(`cancel_order: ${(await call("cancel_order", { order_id: placed.order.order_id })).data.status}`);
await client.close();
