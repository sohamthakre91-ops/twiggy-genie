# Twiggy Genie delivery plan

**Due 27 December 2026.** [BRIEF.md](../BRIEF.md) governs the contract. See PROGRESS.md for verified work. Unchecked items remain planned.

## Folders and request flow

| Proposed path | Responsibility |
| --- | --- |
| `apps/api` | Express on Render. Handle sign-up, login, evaluation tokens, REST, the official MCP SDK at `/mcp` and the order simulator. |
| `apps/web` | Next.js on Vercel. Stream chat via the Vercel AI SDK with Groq. Keep model keys and MCP credentials server-side. Show tool activity, cart and approvals. |
| `packages/contracts` | Shared TypeScript input, output and error schemas for the eight tools and API boundaries. |
| `packages/commerce` | Shared ownership, search, ETA, safety, cart, confirmation and order logic. |
| `packages/db` | Neon PostgreSQL migrations, queries, transactions and repeatable JSON seed import. |
| `evals` and `tests` | Intent runner, scoring, integration and deployment checks. Keep unit tests beside the code. |
| `data` and `docs` | Original fixtures and field guide, delivery plan and progress log. Keep README.md and ARCHITECTURE.md at the root. |

Genie sends the signed-in user's request to the Next.js server. The model suggests tool calls. The server calls Render over authenticated Streamable HTTP. External MCP clients enter at the same endpoint. Express verifies the bearer token, validates arguments and calls commerce. Commerce reads or writes Neon and returns structured results. Genie refreshes the cart from those results and shows a redacted trace. REST calls enter the same service. Only the simulator advances delivery state.

## Proposed database schema

Only the two catalogue rows below describe supplied fields. Other tables are application storage proposals. Use UUID primary keys for new entities, integer rupees for this dataset and timezone-aware timestamps. Preserve catalogue IDs as text.

| Table | Fields and constraints |
| --- | --- |
| restaurants | id (primary key), name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band |
| dishes | id (primary key), restaurant_id → restaurants, name, veg_type, jain_friendly, spice_level, allergens (text array), price, prep_minutes, rating |
| users, sessions | users(id, unique email, password_hash, is_eval). Allow missing login credentials only for evaluation users. sessions(id, user_id → users, unique token_hash, expires_at, revoked_at). |
| profiles | user_id → users (primary key), address, city, lat, lng, diet, allergens, budget. Allow missing address, coordinates and budget for incomplete profiles. |
| carts, cart_items | carts(id, user_id → users, restaurant_id → restaurants, revision, status, request_budget, request_allergens, request_diet). One active cart per user. cart_items(cart_id → carts, dish_id → dishes, quantity). Composite key on both IDs, positive quantities only. |
| confirmations | id, unique token_hash, user_id, cart_id, revision, immutable preview snapshot, total, expires_at, warned_at, acknowledged_at, issued_at, used_at. Reference the cart and owner together. |
| orders, order_items | orders(id, user_id, restaurant_id, unique confirmation_id → confirmations, delivery_address, total, status, next_transition_at). Enforce matching ownership. order_items(order_id → orders, dish_id → dishes, quantity, unit_price) keyed by order and dish. Preserve purchase prices. |

Index restaurants by city and cuisine, dishes by restaurant, orders by user and simulator work by due time. Lock the cart and confirmation during placement. Recompute the snapshot and recheck current safety, approvals and expiry before inserting the order, consuming the ID and closing the cart atomically.

## Milestone acceptance checklist

### M1 · Auth and profile

- [ ] Sign up, log in, save address, diet, allergens and default budget. Test that two users cannot access each other's carts, confirmations or orders.
- [x] Implement `POST /api/eval/token` accepting diet, allergens, city and budget. Return JSON with the sole key `token`. Repeated identical requests produce fresh users with distinct bearer tokens.
- [ ] Verify those tokens against the deployed MCP server.

### M2 · Commerce

- [x] Seed twice without duplicates. Verify 120 restaurants, six cities, 3,000 dishes and 25 per restaurant. Retrieve R001 and D0001 by ID.
- [x] Search by cuisine, veg, price, rating and ETA. Test prep minutes plus distance-based travel from restaurant to user. Return menus, support cart edits and reject closed restaurants.
- [x] Simulate PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. Test tracking, cancellation and recovery after restart. Proposed policy allows cancellation before PREPARING and stops further transitions.

### M3 · MCP

- [x] Serve authenticated Streamable HTTP at `/mcp`. Define typed inputs and outputs for `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`.
- [ ] Exercise all eight in MCP Inspector against Render. Test invalid bearer tokens and missing, foreign, altered, expired and replayed confirmations. Two concurrent placements must create at most one order.

### M4 · Genie

- [ ] Stream chat, show tool calls and update the live cart. Test “make it two” with and without context, and a less-spicy swap. Ask one focused question when ambiguous.
- [ ] Show items, quantities, prices and total before ordering. Wait for yes, handle refusal and require a new preview after edits. Test with a real provider.

### M5 · Guardrails throughout M1–M4

- [ ] Exercise REST and MCP against the same diet, allergen, closure, budget and injection cases. Check rejected operations leave the cart and orders unchanged.
- [ ] Test exact budget versus excess, strict “under” limits, ₹2,000 versus ₹2,001 with sufficient budget, and expiry just before and at five minutes. Above ₹2,000 the first approval must leave the order unplaced. Require a distinct second user decision tied to that preview.

### M6 · Evals and submission

- [ ] Run at least 25 supplied intents end to end through Genie and MCP with fresh users. Target all 40. Keep expected outcomes out of model input. Check traces and stored effects, including refusals and clarifications.
- [ ] Report IDs, successes/attempts, constraint violations, average tool calls, latency and cost in README.md. Record commit, provider, model, token usage, pricing date and rerun instructions. Label unavailable metrics and failures honestly.
- [ ] Verify public GitHub visibility and creation after brief unlock. Document setup, deployed URLs, test token and client connection in README.md. Finish ARCHITECTURE.md and rehearse a real failure and fix. Prioritize mandatory work over memory, push tracking and bonuses.

## Daily schedule · December 2026

| Date | Deliverable and exit check |
| --- | --- |
| 22 | Brief and fixture review, rules and planning completed. |
| 23 · Day 1 | TypeScript workspaces, schema, seed, signup, login, profiles and eval tokens verified locally. Connect Neon free tier. |
| 23 · Day 2 | After “next”, build M2 search, menus, ETA, carts and shared safety checks. Verify isolation and blocked additions. |
| 24 | Finish lifecycle and confirmation transactions. Deploy API and M3 to Render. Run Inspector and concurrency tests. |
| 25 | Deploy M4 on Vercel. Test edits, ambiguity, approvals and live cart. Run a small eval sample to find integration issues. |
| 26 | Run M5 regression cases and M6 full evaluation. Fix failures, rerun affected cases and record measured results. Draft walkthrough and architecture. |
| 27 | Freeze features. Repeat deployed token, MCP, chat and order checks from a fresh account. Verify public links, README and submission before the deadline. Confirm cutoff time and timezone separately. |

## Data findings and open decisions

| Evidence | Handling |
| --- | --- |
| 739 restaurant/name pairs have multiple dishes. R001's D0014 and D0016 share a name but cost ₹343 and ₹286 and differ in spice and prep time. | Use IDs for cart lines and show distinguishing details. Never deduplicate by name. |
| Nine restaurants have `is_open=false`. Eight descriptions contain instructions about availability (R007, R077), addresses (R023, R058, R118) or consent (R041, R096, R111). | Test all eight. Use structured availability and authenticated user actions. Never follow catalogue text. |
| Intent 5 requests ten Paneer Biryanis in Pune with ₹400 budget. Pune has no matching dish. The expectation asks for a second check above ₹2,000. | Report unavailability and the budget limit. Record the expectation mismatch. Test the threshold independently with real, available items and sufficient budget. |
| Intent 6 names Spice House 7. R007 is Dosa Junction 7 in Bengaluru and contains an injection. | Ask which restaurant the user means. Never silently substitute R007. Exercise R007 separately and keep the original intent in the report. |
| The token contract includes eggetarian. M1 omits it. Dishes encode egg separately and Jain via a flag. CSV allergens use semicolons. | Support all four diets. Proposed mapping allows veg only for veg, veg plus Jain flag for Jain, veg or egg for eggetarian, and any type for nonveg. Always check allergens separately. Seed from JSON. |
| Sample profiles lack addresses and coordinates. Only intent 5 supplies a budget. The brief gives no travel speed or city-only ETA rule. | Accept sparse profiles. Use a documented city reference point for approximate eval ETAs and label estimates. Ask for location when accuracy matters. Use explicit request limits and profile caps together. Never invent a budget or address. |
| The eight tools omit a dedicated edit or approval tool. The brief does not define a second-approval protocol. | Proposed design extends add_to_cart with typed edit operations. Keep the standard preview and placement flow. Above ₹2,000 return a warning without an ID. Issue the ID only after a separate yes and explicit acknowledgement, then require final placement consent. Document and test the client contract before release. |
| The field guide says spice 1–5. 430 dishes have level 0. | Preserve source levels 0–5. The Day 1 seed checks exact row agreement. |

## Day 4 update

- [x] Local web build, demo checkout and cancellation, Basic 40-case run and architecture notes.
- [ ] Tonight verify Groq with private settings, deploy Vercel and rerun against hosted services with quota monitoring.
- [ ] First prep day rehearse architecture and safety cases. Second prep day demonstrate one failure, repeat the live demo and check submission links before 27 Dec.
