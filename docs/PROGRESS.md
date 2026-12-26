# Twiggy Genie progress

## 22 December 2026 · Planning

**What changed** — Added agent rules and a six-day delivery plan. No application code, migrations or deployments were created.

**How data will flow** — The seed importer will load JSON into Neon. Genie and external clients will call MCP. MCP and REST will pass authenticated requests to the same commerce service, which checks safety before writing to Neon.

**How to check** — Compare the plan against BRIEF.md and data/README.md. Match CSV rows to JSON by ID, splitting CSV allergens on semicolons. Group dishes by restaurant and inspect intents 5 and 6 against the matching city menus.

**Evidence** — Dataset checks passed for CSV/JSON agreement, 120 restaurants in six cities, 25 dishes each, 3,000 unique dish IDs and 40 intent records. The two catalogue mismatches are documented in PLAN.md. No application tests or end-to-end evals have run.

**Judge questions**

1. Why must the service validate confirmation IDs even if Genie already asked for consent?
2. When should Genie clarify a restaurant name instead of choosing a near match?
3. How will we report an impossible sample request while still testing the intended safety rule?

## 23 December 2026 · Day 1

Built TypeScript workspaces, a PostgreSQL schema and repeatable seed, account and evaluation sessions, and private profile reads and replacements. Express passes credentials to commerce, which resolves the account from the session hash and scopes the database query to that user.

From the root, npm ci and npm run build succeeded. npm test passed 6/6 including repeated seed, login, isolation, validation, ownership and expiry. The first import caught 430 spice-zero rows. Fixed the schema without touching the fixtures. npm run db:setup and npm start also passed a temporary PostgreSQL HTTP smoke test from evaluation token to profile. Neon is unconnected. Cart and order endpoint isolation and MCP remain future work. See LEARNING.md for setup.

1. Why does the same evaluation profile create a different account every time?
2. How does a bearer token identify which profile may be changed?
3. Why is it safe to seed the catalogue twice?

## 23 December 2026 · Day 2 commerce

The student verified Day 1 Neon seed counts, local startup and token creation. Added authenticated search, filtered menus, distance estimates, ranking and transactional cart edits. Express resolves ownership from the token. Shared commerce checks database records before saving items. Two simultaneous ₹272 additions against ₹500 left exactly one item.

Cloud verification with temporary PostgreSQL passed npm run build and npm test (13/13). See LEARNING.md for manual checks. Day 2 has not run on the student's Neon instance. Confirmation, order lifecycle and MCP are still upcoming.

1. Why validate the cart when search already filtered the dishes?
2. How do we estimate delivery time without customer coordinates?
3. How does the database prevent two simultaneous requests from overspending?

## 23 December 2026 · Day 3 step 1

Added authenticated preview and placement. Express calls shared checkout, which reloads the cart, checks safety and creates one PLACED order per successful transaction. npm run build and npm test passed on temporary PostgreSQL in cloud (19/19). Tests include ₹2,000 versus ₹2,001, warning acknowledgement, changed address and budget, expiry, owner isolation, stale revisions and concurrent placement. Laptop verification, simulator, cancellation, tracking and MCP remain pending.

1. Why validate the confirmation in the service even when the agent asks for consent?
2. Why reject an older preview after the cart returns to the same total?
3. How does one transaction prevent a double order?

## 23 December 2026 · Day 3 steps 2–3

Express routes call shared lifecycle logic that checks ownership, advances persisted deadlines and applies the cancellation cutoff. Type check and 23/23 tests passed on temporary PostgreSQL including simulated downtime, terminal states, owner isolation and late cancellation. Test with npm run build and npm test. Actual Render sleep and Neon tracking remain unverified. Next up is MCP.

1. How can an order catch up after server downtime?
2. Why advance status before deciding whether to cancel?
3. What prevents another customer from tracking this order?

## 23 December 2026 · MCP server

The student reported 23/23 passing before MCP. Added the official SDK endpoint and eight typed tools. Authenticated requests route through shared commerce to PostgreSQL. Cloud type checks and 25/25 tests passed including SDK HTTP integration and isolation. Inspector CLI 2.20.0 called all eight locally with a fresh evaluation token. Follow README for reproduction. Render, Genie and intent evaluations are pending.

1. How does an MCP client discover tool inputs and outputs?
2. How does a stateless transport remember a cart?
3. Why must direct tool calls use the same safety checks as REST?

## 23 December 2026 · Inspector compatibility

Reproduced three warnings in Inspector 2.20.0. apps/api/mcp.ts now exports explicit alternatives for address and next_transition_at from Zod through the SDK. Added schema and cancellation checks to tests/day1.test.ts. Cloud build and 25 tests passed. Inspector tools/list --strict returned eight tools without warnings.

1. Why keep null distinct from a missing field?
2. How can valid JSON Schema cause client compatibility warnings?
3. How do we verify the actual schemas clients receive?

## Day 4 · Local Genie and evaluation

Added apps/web, tests/genie.test.ts, evals/run.mjs, measured Basic results, README and ARCHITECTURE.md. Updated lockfile, root TS exclusions and ignore rules. Overlaid the source archive on ddf44a3. Clean install, both builds and 27 tests passed. Local browser checks covered mobile demo to cancellation and desktop search and follow-up. Basic scored 34/40 with zero detected violations. The user reported a Render view_cart response. Groq, Vercel and complete hosted checkout still require verification.

Groq follow-up: added safe error categories and a bounded invalid-plan retry in apps/web/lib/agent.ts. Three local Genie tests passed. Live provider diagnosis pending on the student machine.

## 2026-12-23 · Safety and evaluation follow-up

Verified GitHub base 1e1a995. Added a test covering eight injected descriptions, strict under-price and eggetarian scoring, Groq pacing and an updated model default. The evaluation sends a profile and request through Next.js to authenticated MCP and PostgreSQL. Run npm run build, npm test and npm run build -w apps/web. Both builds and all 29 tests passed. Fresh local Basic evaluation with node evals/run.mjs scored 34/40, zero detected violations. Live Groq run and Vercel still pending.

1. Why omit descriptions from tool output?
2. Why is under ₹300 capped at ₹299?
3. Why keep case 6 unverified after eight injection checks?

## 2026-12-23 · Groq case 5 interruption
After cases 1–4 the student saw HTTP 400. Exact provider cause unknown. The agent now retries interpretation via Groq JSON and validates before commerce. The runner counts repeated plan rejections as failures and continues. Both builds and 30 tests passed. Mocked HTTP verified retry, continuation and resume. Live run pending. Restart web and repeat node evals/run.mjs with EVAL_MODE=groq. Archive mixed-version checkpoints before a final fresh benchmark.

1. Why retry interpretation only?
2. Why validate JSON?
3. How are rejected plans scored?

## 2026-12-23 · Alternatives after an empty search
apps/web/lib/agent.ts asks for clarification on rejected restaurant plans and reports budget per portion. For unavailable ingredient-specific biryanis, an additional MCP search retains constraints and shows alternatives. evals/run.mjs leaves those choices to the user. npm run build and npm run build -w apps/web passed. npm test had one file-level exit failure after individual checks, then 31/31 passed on rerun. Fresh local node evals/run.mjs scored 34/40 Basic, zero detected violations. Updated Groq run pending.

1. What does a trace ending at view_cart prove?
2. Why keep quantity and allergen filters on the second search?
3. Why does an alternative still miss an exact order?

## 2026-12-23 · Green Table responsive UI
Updated apps/web/app/page.tsx, style.css, api/genie/route.ts and two local WebP assets. Profile → MCP search → picks → cart → explicit review. npm test passed 31 checks and npm run build -w apps/web passed. Local production Chromium with Basic mode and temporary PostgreSQL verified mobile checkout and cancellation, desktop ₹92/₹500 budget and no horizontal overflow at seven widths from 320 to 1440. Development browser run timed out during compilation. Hosted deployment and live Groq retest pending.

1. Why use MCP for picks?
2. Where is cart pricing enforced?
3. Why keep review before placement?

## 2026-12-23 · Explore
Added an authenticated city catalogue in packages/commerce/shop.ts and apps/api/index.ts. The Next.js route, explore.tsx, page.tsx and style.css render filters and full menus. Cart writes still go through MCP. Run npm run build, npm test and npm run build -w apps/web. Both builds and 32 tests passed including six cities, 120 restaurants, 3,000 dishes and nine closed restaurants. Local Chromium verified search, pagination, browse-only city, filters and add through review. Widths from 320 to 1340 checked. Remote deployment pending.

1. Why separate catalogue browsing from limited MCP search?
2. Why revalidate a dish at add time?
3. Why does switching the browse city leave delivery unchanged?

## 2026-12-23 · Animated tracking and release preparation
Added apps/web/app/api/tracking/route.ts, delivery.tsx, lib/tracking.ts and tests/tracking.test.ts. Updated page.tsx, style.css and release documentation. EventSource receives status from authenticated MCP track_order. Both builds and 34 tests passed. Production-mode local Chromium saw all stages through delivery after reload with accelerated deadlines on a temporary database. Mobile cancellation passed. Unauthenticated tracking returned 401. Render verification was blocked by a network proxy 403. Vercel deployment and hosted checks are pending. Run npm test and follow README release steps.

1. Why use SSE for one-way updates?
2. How does a page reload recover the latest order safely?
3. Why can't the animation decide that an order was delivered?

## 2026-12-23 · Vercel workspace build fix
Reproduced the missing build tools on 69d24ee with a clean web-only install. Declared TypeScript and Node types in apps/web/package.json and synchronized package-lock.json. A fresh npm ci --workspace apps/web followed by npm run build -w apps/web passed locally, including both API routes. Hosted deployment remains pending.

1. Why did a full install hide the issue?
2. What provides the types for process.env?
3. Why commit the lockfile with package.json?

## 23 Dec 2026 · Voice, Hinglish, personal history and groups

Voice fills editable text so a recognition mistake cannot submit an order. In apps/web/app/bonus.tsx and page.tsx the user controls recording, sending and playback. apps/web/lib/agent.ts normalizes common phrases such as “300 ke andar” to a strict ₹299 ceiling. The Genie route forwards signed-in requests to apps/api/index.ts. In packages/commerce/shop.ts memory filters delivered history against today's restrictions. Group changes use the two new packages/db/schema.sql tables. A revision is a change counter. If a friend adds something after review, the host must refresh before merging.

From the root run npm run build and npm test. Both passed (38 tests including day1 and genie), as did npm run build -w apps/web. Local Chromium with two accounts verified ₹92 + ₹92 = ₹184 before checkout, guest width 360px. Speech input/output used simulated browser APIs. Real audio, Groq and hosted rollout remain unverified for this patch.

Run npm run db:setup against your configured database before rollout. Start npm start and npm run dev -w apps/web separately. Try a demo on localhost:3000. Allow microphone access or type. If group tables are missing, check the database used by setup and the API. Exercise: invite an incognito guest, change the basket and try merging without refreshing. Expect rejection for a stale revision.

Judge questions
1. Why does speech recognition fill the composer before sending?
2. How do we keep an old favourite from bypassing a new allergy?
3. How do we prevent a late guest edit from changing what the host approved?

## 23 Dec 2026 · Cloudflare deployment candidate

apps/api/worker.mjs connects Cloudflare HTTP to the same Express routes and commerce checks. Each request owns its PostgreSQL pool. packages/db/index.ts ignores the already-closed socket message only during pool shutdown. GET /health checks the profiles table. The deployment helper sends only DATABASE_URL. See docs/CLOUDFLARE.md for commands, errors and rollback.

TypeScript passed. Node passed 39/39 on rerun after an embedded database connection refusal. A temporary local Wrangler harness ran 31 backend scenarios including the official client against disposable PostgreSQL. The smoke check and bundle dry run passed. Cloudflare login, hosted Neon, CPU limits and Vercel cutover remain unverified. Try running the smoke check after inactivity.

1. Why close the database pool per request?
2. How does tracking catch up without a Worker timer?
3. Why test an authenticated MCP call after health succeeds?

## 25 Dec 2026 · Submission review

README.md now links the web app, Worker, token example and fresh evals/basic-results.jsonl. ARCHITECTURE.md maps browser → MCP → shared checks → Neon. docs/SUBMISSION.md contains the walkthrough and release checks. docs/genie.png shows a local demo.

Node 24 type check, 39 tests and the Next production build passed. The fresh Basic run covered 40 intents, 34 passed, zero detected violations, 4.05 mean calls, 491.05 ms mean latency and $0 model cost. Local Chromium reached a ₹272 preview and waited for consent. The 390px viewport had no horizontal overflow in this state. The cloud network blocked public web and Worker checks. Live verification and submission remain pending.

Exercise: try doubling a ₹272 item under ₹500. Expect rejection and an unchanged cart. Run the Worker check in docs/SUBMISSION.md from a network that can reach workers.dev. If it fails, check the exact hostname and Cloudflare logs.

1. Why bind confirmation to a cart revision?
2. When should Genie ask for clarification?
3. Why do alternative dishes still count as an exact-match failure?

## 26 Dec 2026 · Phase 1 safety and agent fixes

Chat → apps/web/lib/agent.ts → authenticated /api/chat-safety → session labels → shared commerce checks. The web route and page support New search and logout. packages/commerce/allergens.ts maps broad nuts to both peanut and tree nut. The session stores exclusions, never the raw chat. Shared carts use the union of active sessions on the account. Reset clears only that session's chat memory. Profile and existing cart restrictions still apply. If a term cannot be verified, Genie asks before searching. Listed ingredients cannot guarantee kitchen cross-contact safety.

Named swaps select one matching line, ask if ambiguous, and offer replacements before editing. “The paneer” continues a pending swap. Dish matching and the active restaurant filter run before ranking. Numeric parsing handles thousands, strict ceilings and quantities. Local find preserves Groq edit and review actions.

Before running the updated API, run npm run db:setup once on the intended database to add sessions.chat_allergens. Missing column errors mean the database still needs this step. Tests use temporary PostgreSQL. npm run build, npm test (59/59) and npm run build -w apps/web passed locally. A local production web smoke test with Basic mode rejected an old conflicting add, made no search on unknown allergy, and allowed the item after reset on an unrestricted profile. Groq precedence was tested in code without live provider calls. No deployment or fresh eval run.

Exercise: with an empty cart ask “nut allergy”, then “show dosa”. Review listed allergens. Ask “sesame allergy” and verify no search tool runs.

1. Why keep allergy labels on the server?
2. Why ask which paneer when two lines match?
3. Why filter by restaurant before ranking?

## 26 Dec 2026 · Phase 2

Added opt-in timing for PostgreSQL connect/query and both ends of MCP calls. Only allowlisted names and durations are recorded. The Worker uses env.HYPERDRIVE.connectionString and Smart Placement. The helper checks caching before deploy. Local Node and Render keep DATABASE_URL. Read-only profile/session reads share one snapshot. Cart writes preserve the separate lock and fresh session check. Removed the 22 ms per-word sleep. See packages/db/index.ts, packages/commerce/timing.ts, apps/api/worker.mjs and docs/CLOUDFLARE.md.

npm run build, npm test (60/60) and npm run build -w apps/web passed. Local Wrangler dry run and smoke check with a local binding passed. No live configuration, deployment or hosted performance measurement. Try TWIGGY_TIMINGS=1 locally and look for db.query. Missing binding means the Worker cannot serve requests.

1. Why disable caching for checkout?
2. Why keep a separate session read after acquiring the write lock?
3. Why can Smart Placement behave differently under real traffic?

## 26 Dec 2026 · Phase 3

Reworked page.tsx and style.css with a short heading, compact dish rows, mobile cart bar and desktop sidebar. Signed-out sample rows in samples.ts use the seeded Bengaluru demo results. They lead to sign-in. Authenticated choices still come from MCP. Browser checks covered guest, home, results and Explore at 360, 768 and 1280 pixels, visible keyboard focus, cart preview and selected color contrast. Try Tab to the input, then add a dish and review at 360px.

The first combined eval caught five false clarifications from interpreting “food” in “jain food, gluten free” as an allergen. Fixed clause parsing and added a regression test. Final npm run build, npm test (61/61) and npm run build -w apps/web passed. Fresh local Basic run scored 34/40, zero detected violations, 4.05 mean calls and 83.3 ms mean elapsed. Hosted Groq was not measured. No scoring, fixture or tool schema changes.

1. What keeps the sample menu separate from live eligibility?
2. How does mobile review preserve explicit consent?
3. Why did five valid requests trigger the same clarification?
