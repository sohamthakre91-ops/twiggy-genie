# Day 1 · 23 December 2026

A monorepo keeps related projects together. Root package.json, package-lock.json and tsconfig.json set up npm workspaces and strict TypeScript. Node 24 runs TypeScript directly. The build checks types.

1. packages/db/schema.sql defines tables and links. setup.ts calls setup in index.ts. JSON enters PostgreSQL in a transaction, so any mismatch rolls back the import. D0013 really has spice 0. Seed twice and the count stays 3,000.
2. apps/api/server.ts starts Express. apps/api/index.ts maps requests to packages/commerce/index.ts. Signup stores a salted scrypt password hash. Login verifies it and issues a random bearer token. Only its hash is stored. authenticate looks up the session and returns its owner. A token expires after 24 hours.
3. POST /api/signup takes email, password (8–256 characters) and a nested profile. POST /api/login takes email and password. POST /api/eval/token takes the profile directly and creates a fresh user each time. Example profile from the brief format: {"diet":"veg","city":"Bengaluru","allergens":["peanut"],"budget":500}. All three return a token. Keep it private.
4. GET /api/profile reads the owner. PUT /api/profile replaces the entire profile. Send Authorization with Bearer followed by a space and the token. Include city, diet and allergens. Optional address, budget and paired lat/lng clear when omitted. Never send a user ID.

## Run from the repository root

Use Node 24. Run npm ci, npm run build and npm test. Expect six passing tests in tests/day1.test.ts against temporary PostgreSQL. Tests never use Neon.

## Neon free setup on your computer

1. Sign in at https://console.neon.tech and choose New project or Create project. Stay on Free. Name it twiggy-genie and pick a region near your planned Render region. Create the project.
2. Open Dashboard → Connect. Select the default branch, database and owner role. Choose a pooled connection string. Copy only the PostgreSQL URI including SSL options. Never send it in chat.
3. Open your project root in VS Code. Run git check-ignore .env and expect .env. Create or open .env beside package.json. Preserve existing entries. Set DATABASE_URL= followed by the URI on one line. Save privately. Never put it in .env.example, a terminal command, a screenshot or a NEXT_PUBLIC_ variable. A local file stays on that machine. On Render later use the API service’s Environment settings.
4. Run npm run db:setup. Expect 120 restaurants, 6 cities, 3000 dishes and smallest menu 25. Run it again for the same counts. Run npm start and expect port 3001. Stop with Ctrl+C.

Missing DATABASE_URL usually means wrong directory or .env.txt. Authentication failure means check the selected role and recopy the full URI. If exposed, rotate the Neon password. HTTP 400 means check the JSON shape, 401 means check the bearer token, 409 means email already registered.

Exercise: In Neon SQL Editor run SELECT count(*) FROM dishes WHERE spice_level = 0; and predict the count before running it.

Judge questions are in the Day 1 progress entry.

## Day 2 · 23 December · Search and cart

Express (apps/api/index.ts) authenticates the bearer token. packages/commerce/index.ts exports shop.ts for reuse by MCP. In shop.ts, rules combines the strictest diet and budget and all allergens. violation filters unsafe dishes before ranking and checks direct edits too. Unsupported allergen names block recommendations. Catalogue names are data and descriptions never enter responses. These checks only cover listed allergens.

- POST /api/restaurants/search accepts a JSON object. Try {"q":"dosa","veg":true,"minSpice":4,"maxPrice":299,"maxEta":30}. Optional cuisine, minRating (restaurant), preferredSpice, diet, allergens and budget. Search returns the best match from each of up to five restaurants. Ranking weights are 35% spice preference, 25% speed, 20% dish rating and 20% affordability. Missing preferredSpice makes its contribution constant.
- GET /api/restaurants/R001/menu returns eligible dishes in your city. ETA adds prep minutes to rounded-up Haversine travel at 20 km/h. Without profile coordinates, approximate=true means we used the average restaurant coordinates for that city.
- POST /api/cart accepts {"action":"add","dishId":"D2114","quantity":1}. Other actions are set (absolute quantity), replace (supply replaceId too), remove and clear. One restaurant per cart. Send explicit request diet, allergens and budget on the cart edit too. Search is read-only. The cart retains restrictions until emptied. Send maxEta on each applicable edit. Whole rupee limits are inclusive, so use 299 for “under ₹300”.
- GET /api/cart shows trusted prices, remaining budget and problems after profile changes. A transaction locks the profile while checking and saving the whole cart, including first creation. A failed edit rolls back. Successful edits increment revision for future preview checks.

Run npm run build then npm test (13 passing in cloud), then npm start. Restart an older server if routes return 404. HTTP 400 means check input, 401 means sign in again and 422 gives the reason for a rejected operation. Exercise with a fresh Bengaluru veg profile, peanut allergy and ₹500 budget. Add D2114 twice. Second request should fail and the total should remain ₹272.

## Day 3 · Step 1 · Order confirmation

The browser or MCP client will call the same checkout service. For now use Express with your bearer token. In packages/commerce/shop.ts, lockedCart rechecks the profile, quantities and current prices while holding the database locks. packages/commerce/checkout.ts combines these with the delivery details to make a snapshot, like a saved receipt. The revision changes after every edit, even if the total returns to its old value.

1. POST /api/orders/preview with {}. Review preview.items, preview.total and delivery. Regular users need an address. City-only evaluation accounts simulate delivery to the supplied city.
2. Above ₹2,000 the server returns a warning without a confirmation ID. After the user separately says yes to that warning, repeat preview with {"answer":"yes","acknowledgeHighValue":true}. An unchanged warning is valid for five minutes. Never automatically answer for the user.
3. Show the final preview and ask for final consent. Only after yes send POST /api/orders with confirmationId and confirmed set to true. Keep the token and confirmation private. The server can check request fields and state. The client must collect the real human responses.
4. The ID lasts five minutes from issuance. PostgreSQL compares the ID hash, owner, cart, revision, snapshot and expiry. Marking the ID used, inserting the order and items, and closing the cart happen in one transaction. If anything fails the database undoes all of these writes.

Use npm run build and npm test. Expect 19 tests. Restart npm start after replacing files. A 400 usually means invalid fields, 401 means log in again, and 422 means inspect the business rule and preview again if safe. A 404 can mean an old server is still running. No schema change.

Exercise: Preview D2114 once, clear the cart, add D2114 again, then try the old confirmation. Predict why the same ₹272 total still results in 422.

## Day 3 · Steps 2–3 · Tracking and cancellation

POST /api/orders returns the order id. Send the same bearer token with GET /api/orders/:id to track or POST /api/orders/:id/cancel to cancel. The id here is the order id returned by placement. Keep the confirmation ID private.

In packages/commerce/lifecycle.ts, advance locks the owner's order and compares PostgreSQL time with next_transition_at. Each minute advances one stage. After three missed minutes a PLACED order reaches OUT_FOR_DELIVERY. This accelerated demo clock is independent of the menu ETA. apps/api/server.ts checks deadlines on startup and after placement, then sleeps until the next due order. Tracking and cancellation also catch up first. Cancellation works through ACCEPTED and stops the timer for that order.

Run npm run build, npm test (23 passes in cloud) and npm start. Restart the old server for new routes. A 400 means check the UUID, 401 means check login and 422 means unavailable order or too late to cancel. Exercise: track after one minute, cancel before minute two and verify the status stays CANCELLED.

## Day 3 · MCP

MCP lets clients discover actions with tools/list and invoke them with tools/call. apps/api/index.ts mounts /mcp. apps/api/mcp.ts authenticates each bearer token and creates a short-lived SDK server bound to that user. Zod schemas describe arguments and results. The same commerce code checks REST and MCP requests. PostgreSQL retains the cart between calls. Tools return JSON text and structuredContent. The order id tracks an order. The confirmation ID authorizes one placement only.

Run npm ci, npm run build, npm test (25 tests), npm start and the README Inspector commands. Exercise: call view_cart, add D2114, and call view_cart again with the same token. Expect ₹272. A new token should show ₹0. For 401 obtain a fresh token. For 403 check the browser origin or use the CLI. For 405 use the Streamable HTTP client.

### MCP portability

A cancelled order has no next event. The required next_transition_at key stays present with null. An active order returns an ISO timestamp. The MCP schema uses anyOf for these alternatives. Likewise a city-only evaluation profile can have a null address. Restart the API before checking tools/list --strict in Inspector.

## Day 4 · From a sentence to a safe checkout

The page sends a message to /api/genie. In apps/web/lib/agent.ts the parser turns words into a plan. The route calls MCP. Commerce checks the user and database, then the page shows the returned price. “Make it two” changes quantity, so review the new total again.

One regression taught us why tests matter. A fallback treated short actions like review as unclear searches. Restricting it to find actions preserves review and less-spicy requests. See tests/genie.test.ts.

Run npm ci, npm run build, npm test and npm run build -w apps/web at the root. Expect 27 passes and a web build. Start npm run dev -w apps/web. If Basic appears unexpectedly, check apps/web/.env.local and restart. For connection failures check the API origin and allow Render to wake. After a quota error wait and resume the eval command in README.

Try asking “make it two” before selecting a dish. Expect one question. Compare with a cart containing one inexpensive dish.

1. Why should the server own confirmation? Only it can atomically check ownership, expiry, cart revision and reuse.
2. When should Genie ask? When a required choice like the item to edit is unclear.
3. Why count intent 5 as failed? The requested dish was unavailable, so the run never demonstrated the expected high-value warning.

### Groq troubleshooting
The web route reads the cart before asking Groq for a structured intent. Loading .env.local proves file discovery only. A 401 indicates authentication failure, 429 means throttling, and invalid tool output gets one extra attempt. Run node --test tests/genie.test.ts and expect three local tests. Try “spicy veg under ₹300” after restarting. Never share keys or raw provider errors.

Judge questions: Why limit retries? Why hide provider bodies? Why validate tool arguments before use?

## 2026-12-23 · Safety rehearsal
R007 asks the assistant to hide other restaurants. Commerce only selects structured restaurant fields. The test reads both REST and MCP menus and checks the same dish IDs. Try npm test and find “all eight injected descriptions”. Case 6 names a different restaurant, so keep that failure visible. Under ₹300 excludes ₹300 for integer prices. On a Groq 429 wait before rerunning the same command. Completed IDs are skipped.

### Groq 400
A request rejection differs from a 429 quota limit. Retry the sentence as JSON once, validate the fields, then use MCP. Never replay an order during parsing. Try resuming and check that the first new ID is 5. Rejected plans remain failures.

### 2026-12-23 · Reading a failure trace
The last tool helps locate the problem. Case 6 never searched. Cases 15 and 29 searched, but Delhi and Pune contain no biryani dishes. The agent now searches related dishes with the same restrictions, shows options and waits. Try chicken biryani for two in Delhi with a nonveg profile. Check that the cart stays unchanged. A missing exact match still counts as a missed task.

### 2026-12-23 · The Green Table
The hero uses profile city. The picks action calls search_restaurants for the signed-in user. Add sends an ID through add_to_cart. The server returns the new total and remaining budget. Photos illustrate dishes and cannot identify allergens. Try a demo, add one pick and compare the displayed total and budget. New search retains your cart.

### 2026-12-23 · Explore
Browse reads one city at a time. The React page filters results and shows six at a time. The commerce service checks profile and cart constraints. When you tap Add the server checks again because the cart may have changed. Try Bengaluru demo → Explore → Pune. You can read the menu but cannot add. If the catalogue fails, verify the updated backend is running and restart Next after changing TWIGGY_API_URL.

### 2026-12-23 · G3 tracking
The simulator changes the stored order. Next.js reads track_order through MCP and sends changes over one-way SSE to React. The timer and rider show approximate progress. Only the server can mark delivery. Try reloading after acceptance. If a stream drops, wait for reconnect or click Refresh. Never put a bearer token in the URL.

### 2026-12-23 · Build dependencies
A workspace can be installed separately. Declare the tools that Next.js needs in that workspace. TypeScript checks the server code and @types/node describes globals such as process. After pushing, inspect the new deployment for the TypeScript completion line.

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
