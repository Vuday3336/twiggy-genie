# Architecture

One idea runs through the whole project: **the model chooses, the code decides.** A model may pick a dish, but it cannot make an unsafe dish orderable, and it cannot place an order.

```mermaid
flowchart LR
  subgraph Clients
    B["Browser<br/>chat, slip, group page"]
    C["Claude, Cursor, Inspector<br/>any MCP client"]
  end
  subgraph App["One Next.js app"]
    REST["REST routes<br/>src/app/api"]
    MCPR["/mcp<br/>Streamable HTTP + bearer"]
    G["Genie<br/>src/agent"]
    M["MCP server, 11 tools<br/>src/mcp/server.ts"]
    CORE["Commerce core + policy<br/>src/core"]
  end
  L["Gemini<br/>next model, then rules"]
  DB[("Postgres<br/>or embedded PGlite")]
  B --> REST --> CORE
  B -->|POST /api/chat, SSE| G
  C --> MCPR --> M
  G -->|in-memory MCP transport| M
  G <--> L
  M --> CORE --> DB
```

Genie is an ordinary MCP client of the same server an outside assistant uses. It connects over an in-memory transport instead of HTTP, so it saves a network hop but gets no private shortcuts.

## Where things live

| Folder | Job |
|---|---|
| `src/core/policy.ts` | The only place that decides whether a dish may be ordered. Pure functions. |
| `src/core/catalog.ts` | Search, filters, ETA, and the reasons a search came back empty |
| `src/core/cart.ts`, `orders.ts` | Cart, preview, confirmation, placement, simulator, cancel, "usual" |
| `src/core/language.ts` | Finds allergies, diet, budget and time limits in plain text |
| `src/core/group.ts` | Shared-link group orders |
| `src/mcp/server.ts` | Tool definitions with typed input and output schemas |
| `src/agent/genie.ts` | One chat turn, from message to saved reply |
| `src/agent/intent.ts` | Ask or act; is this a yes; what the user has ruled out |
| `src/agent/llm.ts`, `basic.ts` | The model loop, and the rule-based agent used when no model answers |
| `src/lib/http.ts` | Auth, same-origin check, validation, rate limit, error shape |

## Placing an order

```mermaid
sequenceDiagram
  participant U as User
  participant A as Assistant
  participant S as Twiggy
  A->>S: preview_order
  S->>S: run every check on the live cart
  S-->>A: total, ETA, warnings, confirmation_id
  A->>U: Shall I place this order?
  U->>A: yes
  A->>S: place_order(confirmation_id)
  S->>S: id valid, unused, unexpired? cart unchanged? checks pass again?
  alt above ₹2,000 or above the user's budget
    S-->>A: second_confirmation_required, new id
    A->>U: This is ₹2,720. Still want it?
    U->>A: yes
    A->>S: place_order(new id)
  end
  S-->>A: order placed
```

The confirmation id is stored in the database, belongs to one user, lasts 10 minutes and works once. It carries a hash of the cart: dishes, quantities, prices, address and rules. If any of those change, the id stops working. `orders.confirmation_id` is `NOT NULL UNIQUE`, so the database refuses an order without one, and refuses two orders from one.

**Why this is in code and not in the prompt.** A prompt is a request. A model can misread it, be argued out of it, or be replaced by another client that never saw it. The id is a fact the server checks, so it holds for Genie, Claude, Cursor and a plain `curl`.

**What Genie adds.** Genie's model is never given `place_order` or `preview_order`. Code reads the user's message, and only a plain yes to the preview shown in the message right before it places the order. "Yes but make it two" is an edit. The Place order button sends the id of the preview it sits under.

**What we cannot guarantee.** An outside assistant could call `preview_order` and `place_order` back to back without asking its user. The server forces two or three separate calls and tells the client to ask, but it cannot see the human. MCP clients usually ask before running a tool, and that is the remaining protection.

## Ask or act

Code decides first, in `intent.ts`, so the choice is predictable and testable:

1. A yes to the preview just shown: place it.
2. Nothing to act on ("something nice", or "make it two" with an empty cart): ask one question. Never two in a row.
3. Anything else, such as a dish, taste, price or time: act. The model searches, picks and adds. The user still sees a preview, so a wrong guess costs one message and no money.

That last point is why Genie leans towards acting: a preview makes acting cheap to undo.

## Guardrails

| Risk | What stops it |
|---|---|
| Dish has the user's allergen or breaks their diet | `assertAllowed` on every add, whoever adds it, then again at preview and at placement |
| Model forgets something the user said | Allergies, diet, budget and time limits are read from the user's words and added to every later tool call. The stricter side wins |
| Allergy mentioned after the dish is in the cart | The cart is tightened and offending dishes are removed before anything else happens |
| Model invents a looser limit | A `max_total` the user never said is thrown away |
| Instructions hidden in a restaurant description | Eight descriptions in the dataset contain them. No description is ever sent to a model or an MCP client; search returns a plain one built from cuisine and rating, with `seller_note_hidden: true` |
| Instructions in a group guest's name | Names are cleaned and cut short, and the prompt marks them as data |
| Allergen the dataset does not label, such as sesame | It cannot be ruled out, so the preview says so |
| "Fish Fry" has no fish label | Fish is also read from the dish name |
| An assistant's token leaks or misbehaves | It can order food, but it cannot edit the profile or create more tokens |
| Closed restaurant | Blocked on add and again at placement |

Rules only tighten. There is no tool argument that loosens a profile, and no tool that takes a user id or an address.

## Data model

`users` 1–1 `profiles`; `users` 1–n `tokens`; `users` 1–1 `carts` 1–n `cart_items`; `users` 1–n `confirmations` 1–1 `orders` 1–n `order_items` and `order_events`. `conversations` holds chat and agent state. `group_links` maps a hashed link to a host's cart. `restaurants` and `dishes` are the official dataset with ids untouched.

Browser sessions and MCP tokens share one table. Only SHA-256 hashes of tokens are stored, and passwords use scrypt. A browser session cookie cannot be used as a bearer, and the reverse.

## Order simulator

Status is a function of time since the order was placed: 0, 30, 90, 150 and 240 seconds, times `SIM_SPEED`. There is no timer or worker, so a restart or a second server gives the same answer. The simulator runs faster than the quoted ETA on purpose, so a demo can reach "delivered".

Live updates poll the database every 1.5 seconds and stream changes to the browser. That costs more queries than an in-process event bus, but an order placed from Claude Desktop shows up in the browser even when another server handled it.

## When a model fails

Models are tried in order. One that hits its quota is skipped until it recovers. Reads are safe to repeat, so the next model restarts the turn, unless the cart has already changed or text has been shown. If every model fails, the rule-based agent takes the turn with the same tools and the same guardrails.

## Choices and their cost

| Choice | Why | Cost |
|---|---|---|
| One app, not three services | One deploy, one policy, no version drift | MCP and web scale together |
| Stateless MCP | Works on serverless, nothing to lose on restart | No server-initiated messages |
| Bearer tokens, no OAuth | What the brief asks for | Clients that only offer OAuth need the `mcp-remote` bridge |
| Plain SQL, no ORM | Locks and hashes are visible in one file | Row types are written by hand |
| PGlite by default | `npm run dev` needs no database | One process at a time; deploys need Postgres |
| Small, cheap models | Hard rules are in code, so the model only has to choose well | Weaker at long, tangled requests |
| Rate limit in memory | No extra service | Counts per server instance |
| `is_open` decides, not `open_hours` | The dataset's flag is the only unambiguous signal | Hours are shown, not enforced |
| Total is the sum of the dishes | The dataset has no fees, and inventing one would break budget checks | Less like a real bill |
