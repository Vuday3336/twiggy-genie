# Walkthrough notes

Half the final score is explaining this project out loud. Read these with the code open. Say things in your own words.

## The 30-second version

"Twiggy Genie lets you order food by chatting, on our site or from any MCP assistant. The rule I built around is: the model chooses, the code decides. The model picks a dish. Code checks allergies, diet, budget and opening status on every path, and only code can place an order, after the user says yes to a preview."

## The three questions they said they would ask

**Why does the confirmation id live in code and not in the prompt?**
A prompt is a request that a model can misread or be talked out of. Other clients connect to our MCP server too, and they never see Genie's prompt. The id is checked by the server: it belongs to one user, matches one exact cart, lasts 10 minutes and works once. The orders table will not accept a row without one. Show `placeOrder` in `src/core/orders.ts` and the `orders` table in `src/core/schema.ts`.

**How does the agent decide to ask or to act?**
Code decides first, in `src/agent/intent.ts`. If there is nothing to act on, like "something nice", it asks one question, and never two in a row. Otherwise it acts, because the preview makes a wrong guess cheap: it costs one message, not money. Show `needsClarification` and the branches in `runTurn`.

**One eval failure, and what you changed.**
Pick one and know it well:

- *Biryani in Delhi.* Nobody in Delhi sells chicken biryani, but search returned a chicken roll from "Biryani Express 93", because it matched words in the restaurant's name. The eval caught it by checking dish names against the raw data. Fix: `matchesQuery` in `src/core/catalog.ts` counts a restaurant's name only when the user clearly means the place.
- *The old yes.* Preview a dosa, ask about desserts, Genie says "Want me to add one?", you say yes, and the dosa was ordered. A code review found it, not the evals. Fix: a typed yes counts only for a preview shown in the message just before it. This is the best story if they ask what tests miss.

## Likely follow-ups

**What if the model ignores an allergy the user mentions?** `extractConstraints` reads it from the message and `applyLedger` adds it to every later tool call. Even if both missed it, profile allergies are checked again in `assertAllowed`, at preview, and at placement.

**How do you handle injected menu text?** Eight restaurant descriptions contain instructions. We never send any description to a model or an MCP client. Search returns one built from cuisine and rating. Removing the channel is safer than trying to spot every attack.

**Two place_order calls at the same moment?** Both lock the user's cart row, so the second waits. When it continues, the id is already used. `UNIQUE` on `orders.confirmation_id` is a second barrier.

**Why does Genie talk to its own MCP server?** So there is one set of tools and rules. If Genie works, an outside assistant gets the same behaviour.

**Why can an order still go wrong with an outside client?** It could preview and place without asking its user. We force separate steps and two confirmations for large orders, but the server cannot see the human. Say this openly.

**What happens when Gemini is down?** The next model tries. If all fail, a rule-based agent answers with the same tools. Show `basic.ts`.

**Why Postgres without an ORM?** The interesting parts are row locks and hashes, and they are easier to read as SQL.

**What would you do with another week?** OAuth for MCP, a shared rate limiter, a larger eval set written by someone who has not seen the code, and several runs per model to measure variance.

## Reading order

| File | Be able to explain |
|---|---|
| `src/core/policy.ts` | Why `tighten` can never loosen a rule |
| `src/core/orders.ts` | `runChecks`, the two stages, why status is computed from time |
| `src/core/cart.ts` | What `cartHash` covers, and why `lockUser` locks the cart before reading the profile |
| `src/core/language.ts` | Why "no butter chicken" is not a dairy rule |
| `src/core/catalog.ts` | How an empty search explains itself |
| `src/mcp/server.ts` | Why errors are returned as results with `isError` |
| `src/agent/genie.ts` | The order of the branches in `runTurn` |
| `src/lib/http.ts` | Why cookie requests need an origin check and bearer requests do not |

## Demo script, about 3 minutes

1. Open as a guest: vegetarian, peanut allergy, ₹500 budget. Say "something spicy under 300".
2. Point at the tool calls and the ticked checks on the slip.
3. Say "make it three". The total passes the ₹300 limit, so it is refused.
4. Say "up to 900 is fine, make it three". It previews with a budget warning. Say yes, and it asks again.
5. Order it, and watch the status move.
6. From Claude or Cursor, connected with a token, add a dish and watch the slip change in the browser.
7. Ask for "chicken biryani" and show the refusal with its reason.
