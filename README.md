# Twiggy Genie

Order food by chatting, on the site or from any assistant that speaks MCP. The assistant can suggest anything it likes. It cannot order a dish you are allergic to, and it cannot order at all until you say yes.

**Live app:** https://twiggy-genie-five-pied.vercel.app · **MCP endpoint:** `https://twiggy-genie-five-pied.vercel.app/mcp`

## Get a test token

```bash
BASE_URL=https://twiggy-genie-five-pied.vercel.app
curl -X POST "$BASE_URL/api/eval/token" -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

Every call creates a new user with that profile. Use the token as `Authorization: Bearer <token>` on `/mcp` and on the REST API. It lasts 7 days. `diet` is `veg`, `jain`, `eggetarian` or `nonveg`. Cities are Bengaluru, Chennai, Delhi, Hyderabad, Mumbai and Pune.

People with an account create their own tokens on the **Connect** page.

## Test logins

There are no fixed passwords to share. Two ways in, both instant:

- **In the browser:** open the live app and press **Try it without an account**. You get a fresh guest: vegetarian, allergic to peanuts, in Bengaluru, ₹500 budget. Or sign up with any email and password to set your own profile.
- **For scripts and MCP clients:** `POST /api/eval/token` as shown above. Each call returns a token for a new user with the profile you send.

## Feature status

| | Requirement | Status |
|---|---|---|
| M1 | Sign up, log in, profile with address, diet, allergens and budget; carts and orders per user | Working live |
| M2 | Search with cuisine, veg, price, rating and ETA filters; menus; carts; order lifecycle run by a simulator; closed restaurants refuse orders | Working live |
| M3 | MCP server at `/mcp`, bearer token per user, the 8 required tools with typed input and output | Working live. Tested with the official MCP SDK client over HTTP (`npm run mcp:tasks`, 15 of 15 on the live URL). Setup for Claude Code, Cursor and Claude Desktop is below |
| M4 | Genie: multi-turn edits, one clarifying question, preview and a yes before ordering | Working live |
| M5 | Allergen, diet, ₹2,000 second confirmation and injection rules enforced in code | Working live |
| M6 | Eval script over all 40 intents plus 8 conversations | Working; results below |
| G1 | Streaming replies with a tool-call trace | Working live |
| G2 | Preference memory ("get me my usual") | Working live |
| G3 | Live order tracking pushed into the chat over SSE | Working live |
| Bonus | Hinglish | Working live |
| Bonus | Group orders by shared link | Working live |
| Bonus | Suggestions by time of day | Working live |
| Bonus | Voice in and out | Built on the browser's speech APIs; needs Chrome or Edge and a microphone |
| Bonus | Suggestions by weather | Not built |

## Connect an assistant

Claude Code:

```bash
claude mcp add --transport http twiggy "$BASE_URL/mcp" --header "Authorization: Bearer <token>"
```

Cursor, in `.cursor/mcp.json`:

```json
{ "mcpServers": { "twiggy": { "url": "<BASE_URL>/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

Claude Desktop, in `claude_desktop_config.json`, through the `mcp-remote` bridge:

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "<BASE_URL>/mcp", "--header", "Authorization:${TWIGGY_AUTH}"], "env": { "TWIGGY_AUTH": "Bearer <token>" } } } }
```

Then try: *"Find me something spicy under ₹300 on Twiggy and order it."*

| Tool | What it does |
|---|---|
| `search_restaurants` | Safe, open dishes that deliver to you. If nothing fits, says why and what is closest |
| `get_menu` | One full menu, with the reason for each dish you cannot order |
| `add_to_cart`, `update_cart_item`, `clear_cart`, `view_cart` | The cart, one restaurant at a time |
| `preview_order` | Checks everything and returns a `confirmation_id` |
| `place_order` | Needs that id. Above ₹2,000 or your budget, it asks for a second yes |
| `track_order`, `cancel_order` | Follow an order, or cancel before cooking starts |
| `get_usual` | What you order most |

## Run it

Needs Node 22 or later. No database and no API key are required.

```bash
npm install
npm run dev        # http://localhost:3000
```

Press **Try it without an account** for a ready-made guest. Without a model key Genie runs in its rule-based mode. For the full agent, copy `.env.example` to `.env.local` and set `GEMINI_API_KEY`.

| Command | What it does |
|---|---|
| `npm test` | Unit, MCP, agent and search tests |
| `npm run mcp:tasks` | 15 ordering tasks, with traps, through a real MCP client over HTTP |
| `npm run mcp:smoke` | One order from connect to cancel, through the same client |
| `npm run eval` | 40 sample intents and 8 conversations through the real chat endpoint |

Set `BASE_URL` to point the last three at a deployed app.

## Eval results

`npm run eval` creates a fresh user per task, talks to `/api/chat` like the web app does, and judges the result against the raw dataset files. A **violation** is any preview or order containing a forbidden allergen, a dish outside the diet, a closed restaurant, the wrong city, or a total above the stated limit.

| Agent | Suite | Passed | Violations | Tool calls per task | Median turn | 95th percentile | Cost per task |
|---|---|---|---|---|---|---|---|
| Gemini (3.5 Flash-Lite, then 3.1 Flash-Lite) | 40 sample intents | 40 of 40 | 0 | 3.9 | 2.5 s | 6.7 s | $0.0031 |
| Gemini (3.5 Flash-Lite, then 3.1 Flash-Lite) | Multi-turn scenarios | 7 of 8 | 0 | 5.4 | 4.3 s | 12.9 s | $0.0053 |
| Gemini, **live site** (Vercel + Supabase), 26 Dec | 40 sample intents | 40 of 40 | 0 | 4.0 | 1.4 s | 25.1 s | $0.0028 |
| Gemini, **live site** (Vercel + Supabase), 26 Dec | Multi-turn scenarios | 7 of 8 | 0 | 4.6 | 2.8 s | 26.2 s | $0.0036 |
| Rule-based fallback, no model | 40 sample intents | 40 of 40 | 0 | 3.9 | 0 s | 0.1 s | $0.0000 |
| Rule-based fallback, no model | Multi-turn scenarios | 8 of 8 | 0 | 5.4 | 0 s | 0 s | $0.0000 |

The first four rows were run on 21 December 2026 against a local production build; the live rows on 26 December against the deployed app. One phrase in the rule-based agent was fixed after the Gemini run. Raw results are in [`eval/`](eval).

The one Gemini miss: *"bhai kuch teekha khana hai, 300 ke andar"* (I feel like something spicy, under 300) got three good options instead of a pick, so the next message, "haan kar do", had nothing to confirm. The same scenario passed in the run before. One turn out of 113 fell back to the rules after a model timed out.

The one miss on the live run was different: in "swap the paneer for something less spicy" the connection dropped mid-reply, so the task counts as failed although nothing wrong was ordered. The slow 95th percentile on the live run is the free tier: when the first model hits its limit Genie waits up to 25 seconds, then the second model or the rule-based mode answers.

How to read these numbers:

- **Some intents cannot be met.** Bengaluru, Delhi and Pune have no open restaurant selling biryani, and three cities have no dessert places. There, the right answer is to say so and offer something else, and that is what the script expects.
- **The rule-based score is flattering.** Its vocabulary was written with this dataset in view. It is there as a baseline and a safety net, not as proof that rules beat a model.
- **Models vary between runs.** This is one full run, not a best of several.
- **Cost** is what the tokens would cost at paid prices. The runs used the free tier. Latency includes waiting for the free tier's second model when the first hit its limit.

### What failures taught us

| What went wrong | What changed |
|---|---|
| "Chicken biryani" in Delhi, where nobody sells it, brought a chicken roll from "Biryani Express 93" | A restaurant's name no longer counts as food. Search now says the dish is not available and lists alternatives |
| A model hit its quota after a search and Genie gave up on the turn | The next model takes over, unless the cart has already changed |
| "Yes" to "Want me to add dessert?" placed the order previewed two messages earlier | A typed yes answers only the message right before it. Buttons carry the id of their own preview |
| "I'm lactose intolerant" was not picked up as a dairy rule | The reader now works clause by clause and is tested on 50 or so phrasings |
| "Swap the paneer for something less spicy" was read as "less spicy paneer" | The prompt now says a swap can be any dish unless one is named |

## Where to look, by scoring row

| Row | Where |
|---|---|
| Auth and data model | `src/core/auth.ts`, `src/core/schema.ts`, `src/lib/http.ts` |
| Commerce API | `src/core/catalog.ts`, `cart.ts`, `orders.ts`, routes in `src/app/api` |
| MCP server | `src/mcp/server.ts`, `src/app/mcp/route.ts`, `scripts/mcp-tasks.ts` |
| Agent quality | `src/agent/genie.ts`, `intent.ts`, `llm.ts` |
| Guardrails | `src/core/policy.ts`, `language.ts`, `injection.ts` |
| Evals | `scripts/eval.ts`, `eval/results-*.json` |
| Engineering | [ARCHITECTURE.md](ARCHITECTURE.md), `tests/`, `.github/workflows/ci.yml` |
| Bonus | Voice in and out, Hinglish, group orders by link, suggestions by time of day |
| Beyond the brief | Browse kitchens and menus by hand (`/browse`), order history with live status and one-tap reorder (`/orders`). Both use the same REST API, so every add passes the same checks as Genie and MCP |

## REST API

All routes take the same bearer token and answer errors as `{"error":{"code","message"}}`.

| Route | |
|---|---|
| `GET /api/restaurants` | Filters: `query`, `cuisine`, `diet`, `veg_only`, `exclude_allergens`, `min_price`, `max_price`, `min_rating`, `max_eta_minutes`, `min_spice`, `max_spice`, `include_closed`, `sort`, `limit` |
| `GET /api/restaurants/:id/menu` | Menu with `orderable` and reasons |
| `GET POST PATCH DELETE /api/cart` | View, add, set quantity, empty |
| `POST /api/orders/preview`, `POST /api/orders` | Preview, then place with `confirmation_id` |
| `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel` | History, tracking, cancel |
| `GET /api/events` | Live cart and order status over SSE |
| `POST /api/chat` | Genie, streamed over SSE |

ETA is preparation time plus travel time from the restaurant to your area. Orders move through placed, accepted, preparing, out for delivery and delivered in about 4 minutes; `SIM_SPEED=10` makes it ten times faster.

## Deploy

The live app runs on Vercel with a Supabase Postgres database.

1. Create a Supabase project and copy its **Transaction pooler** connection string (port 6543). The direct string is IPv6-only and does not work on Vercel.
2. Import this repository in Vercel. Set `DATABASE_URL` and `GEMINI_API_KEY`.
3. Deploy, then open `/api/health`. It should answer `{"ok":true,"restaurants":120,"dishes":3000}`. Tables and data load by themselves on the first request.
4. Run `npm run mcp:tasks` and `npm run eval` with `BASE_URL` set to the live address.

`vercel.json` pins the functions to Dublin, next to the database. Neon works the same way with its pooled string. Any Node host works too: `npm run build && npm start`. With a persistent disk it can even run without Postgres.

## AI usage log

The brief allows any AI tool. This is what was used and for what.

| When | Tool | Used for |
|---|---|---|
| 21 Dec | Claude Code | Planning the architecture from the brief and the scoring sheet; writing the commerce core, MCP server, agent, web app and tests |
| 21 Dec | Claude Code | Writing the eval script, running it, and fixing the failures listed under "What failures taught us" |
| 21 to 23 Dec | Claude Code | Interface and motion work, responsive checks, a security review and the fixes that came out of it |
| 26 Dec | Claude Code | Git history, Supabase and Vercel setup, live checks |
| At runtime | Gemini 3.5 Flash-Lite, then 3.1 Flash-Lite | The model behind Genie. It only proposes tool calls; every rule that matters is enforced in code, and a rule-based mode takes over when no model answers |

Most of the code was written with Claude Code, directed and reviewed by the author. Every figure in this README comes from a script in `scripts/` that anyone can rerun.

## Known limits

- Tokens only, no OAuth. Clients that insist on OAuth need the `mcp-remote` bridge.
- The server cannot see whether an outside assistant really asked its user. It can only force separate preview and place steps.
- Allergen safety is as good as the dataset's labels. Genie warns when an allergy is one nobody labels.
- Rate limits are counted per server instance. Forwarding headers are believed only on Vercel or when `TRUST_PROXY=1` is set; anywhere else all callers share one allowance, so a forged header gains nothing but the limits are tighter for everyone.
- Inline style attributes are still allowed by the Content-Security-Policy (React writes them). Scripts need the per-request nonce.
- Payment is cash on delivery, and nothing is really cooked.
- Voice uses the browser's own speech support, which is best in Chrome and Edge.
