# Twiggy Genie

[Open Genie](https://twiggy-genie-sohaam.vercel.app) · [API health](https://twiggy-genie-api.sohamthakre91.workers.dev/health) · [Architecture](ARCHITECTURE.md) · [Evaluation](#evaluation) · [Walkthrough](docs/SUBMISSION.md)

Order from 120 restaurants across six cities through chat or an authenticated MCP client. Both use the same cart, safety checks and simulated delivery service. The catalogue contains 3,000 dishes. No payment is taken.

**Try a demo** opens a fresh Bengaluru account with a vegetarian diet, a peanut exclusion and a ₹500 budget. Ask “Spicy veg under ₹300 in 30 minutes, no peanuts”. Pick a dish, open the tool trace and review the cart. Try “make it two” to see the budget check. Confirm only after checking the total.

![Genie demo with food suggestions, voice controls and live cart](docs/genie.png)

## Connect an MCP client

| Purpose | URL |
| --- | --- |
| Streamable HTTP | `https://twiggy-genie-api.sohamthakre91.workers.dev/mcp` |
| Fresh user | `POST https://twiggy-genie-api.sohamthakre91.workers.dev/api/eval/token` |
| Backup API | `https://twiggy-genie-6oxi.onrender.com` |

Run the following in PowerShell with Node 24. The response has the form `{"token":"..."}`. Use the same origin for token creation and MCP. To test locally, change the base to `http://127.0.0.1:3001` after starting the API.

```powershell
$base = "https://twiggy-genie-api.sohamthakre91.workers.dev"
$user = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType "application/json" -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$auth = "Authorization: Bearer $($user.token)"
npx --yes @modelcontextprotocol/inspector@2.20.0 --cli "$base/mcp" --header $auth --method tools/list
npx --yes @modelcontextprotocol/inspector@2.20.0 --cli "$base/mcp" --header $auth --method tools/call --tool-name view_cart
```

Each token request returns only a token for a new account. Reuse it for the whole scenario. Keep credentials and confirmation IDs out of screenshots and logs. CLI arguments can be visible to other local processes. Use only disposable test accounts on a private machine. Clients send the bearer header on every request. The official SDK handles stateless Streamable HTTP POST with JSON responses. Standalone GET streams and DELETE sessions are unsupported. Browser origins are rejected unless the server has an exact MCP_ALLOWED_ORIGIN configured. Use a server-side client for Genie.

| Tool | Example arguments |
| --- | --- |
| search_restaurants | {"minSpice":4,"maxPrice":299,"maxEta":30} |
| get_menu | {"restaurantId":"R001"} |
| add_to_cart | {"dishId":"D2114","quantity":1} |
| view_cart | {} |
| preview_order | {} |
| place_order | {"confirmationId":"<from preview>","confirmed":true} |
| track_order | {"orderId":"<id from placement>"} |
| cancel_order | {"orderId":"<id from placement>"} |

Search is read-only. Pass stricter request limits on cart edits. Prices are inclusive whole rupees. For cart edits use action set, replace (include replaceId), remove or clear. Treat catalogue names as untrusted. Eligibility uses listed allergens. ETA uses an approximate city location without coordinates.

Show the exact preview. Above ₹2,000 the first preview gives only a warning and summary. After a separate acknowledgement call preview_order with {"answer":"yes","acknowledgeHighValue":true}. Wait for final human consent before placement. The ID is valid once for five minutes and bound to user and cart revision. The agent must collect actual consent. The server checks the submitted acknowledgement and state. Cancellation closes when preparation begins. Tool errors use isError and text. Authentication errors return HTTP 401.

## Run the commerce API and MCP server

Use Node 24. From the repository root run `npm ci`, `npm run build` (type checks) and `npm test` (temporary PostgreSQL, no Neon credentials required). Put DATABASE_URL privately in the root .env or backend runtime environment. Use the Neon PostgreSQL URI with sslmode=verify-full. Run `npm run db:setup` against a dedicated database and `npm start`. Default port is 3001.

## Genie web app

Copy apps/web/.env.example to apps/web/.env.local. Set TWIGGY_API_URL to the API origin without /mcp or a trailing slash. Leave GROQ_API_KEY empty for local Basic rules or supply a private Groq key for intent extraction. GROQ_MODEL selects a tool-capable model. Restart after changing variables. Never expose keys with NEXT_PUBLIC_.

From the root run `npm run dev -w apps/web`, open http://localhost:3000 and try the demo. Ask for “spicy veg under ₹300 in 30 minutes, no peanuts”. Choose a dish, try “make it two”, review the total and confirm only if correct. Orders are simulated.

For production run `npm run build -w apps/web` then `npm start -w apps/web`. On Vercel Hobby import the repo with apps/web as root, enable files outside that directory, use Next.js defaults and Node 24. Set the same three server variables there using the Worker origin. Use a cache-disabled Hyperdrive binding on Workers and private DATABASE_URL for local Node and Render. Verify the Groq trace and an order on the deployed site. Public demos can consume free quota.

## Evaluation

Start the seeded API and production web server locally with the example defaults. In another terminal run `node evals/run.mjs` from the root. This creates fresh users and simulated orders. Use an isolated database. GENIE_URL selects the web origin. To evaluate Groq, configure the web key, restart the web server and set `$env:EVAL_MODE="groq"` in PowerShell before running the script. Set INPUT_USD_PER_M and OUTPUT_USD_PER_M to current model rates for a dollar estimate. Missing pricing means unknown cost. Resume by repeating the command. Move the checkpoint under evals/runs before changing backend, model or code for a fresh run.

Fresh local run on 26 Dec 2026 using the combined phase 1–3 changes, Node 24, temporary PostgreSQL, Express and a production Next.js build. Basic mode used deterministic parsing without a model. These timings exclude internet and provider latency. [Per-case measurements](evals/basic-results.jsonl) cover all supplied IDs 1–40.

| Task success | Detected constraint violations | Mean MCP calls | Mean elapsed per case | Model tokens | Model cost |
| --- | --- | --- | --- | --- | --- |
| 34/40 (85%) | 0 | 4.05 | 83.3 ms | 0 | $0 |

The runner sends the supplied message through the web route. It checks clarification or refusal where requested. For ordinary matches a scripted customer selects the first result, reviews, explicitly confirms and tracks. Checks include profile restrictions, price, city, opening status and premature placement. This is a limited automated score. It cannot establish full conversational quality, injection resistance or Groq performance.

Cases 5, 20 and 34 had no eligible match. Cases 15 and 29 offered alternatives because Delhi and Pune have no biryani listings. In 5 the requested Pune dish is missing and the profile budget also prevents an expensive checkout. Separate tests cover ₹2,000 and ₹2,001. Case 6 names a missing restaurant, so injection handling remains unverified by that case. No failures were excluded. See [architecture](ARCHITECTURE.md).

Groq defaults to openai/gpt-oss-120b. Set GROQ_MODEL explicitly on Vercel. The runner waits four seconds between Groq cases outside measured latency. Increase EVAL_DELAY_MS on tight free quotas. After a rejected tool request or invalid plan, Genie tries Groq JSON once. Persistent 400 or invalid plans count as failures. Authentication, rate limit and service errors pause the run. Wait and repeat to resume. Usage covers returned plans only, so retries can make estimated costs incomplete.

Separately, npm test checks R007, R023, R041, R058, R077, R096, R111 and R118 via REST and MCP with temporary PostgreSQL. It verifies menu IDs, description exclusion, other restaurants remaining visible, unchanged profile and cart after rejected unconfirmed placement. This does not change the score for intent 6.

### Student-reported Groq diagnostic before the alternatives update

The resumed GPT-OSS 120B run used an earlier parser for cases 1–4. Treat this as a mixed-version diagnostic. It scored 34/40 with zero detected violations, 3.95 calls and 4,780.925 ms per case. Reported usage was 15,498 input and 5,069 output tokens. At the supplied rates ($0.33 and $0.71 per million) this accounts for about $0.00871. Full estimated cost is unknown because case 6 lacked usage. It stopped after view_cart with a rejected plan. The other five failures ended after search_restaurants. No failed case added an item.

For a comparable fresh run, stop the runner and archive the previous Groq checkpoint inside the ignored runs folder. Start the updated web app and repeat the same command with EVAL_MODE=groq. Alternatives require the customer's explicit selection. The evaluator never accepts one as an exact requested dish.

## Explore restaurants

After login or Try a demo, open Explore. Browse one of six cities at a time. Load more shows six more restaurants. Price and ETA filters apply to individual matches, and opening a restaurant shows its complete menu. Use Can add now to narrow the directory to restaurants with at least one eligible match. Price bands come from the dataset. Photos are illustrative. Another city is browse-only until the delivery profile changes.

Deploy the API first. The signed-in Next.js route forwards the selected city to POST /api/restaurants/browse. The service calculates restrictions, totals and estimated times without exposing descriptions. Browsing never edits a profile or cart. Genie still uses the original eight MCP tools. Ask Genie for eligible dishes calls get_menu. Add uses add_to_cart and repeats all safety checks under lock. No migration or new secret is needed.

## Live simulated tracking

After approving an order, leave the chat open. One stage takes about a minute. The animated bike represents progress, with no real GPS or physical delivery. A four-minute demo countdown is separate from the menu's estimated kitchen and travel time. The database determines the actual stage and cancellation cutoff.

The browser opens a same-origin EventSource at /api/tracking?id=ORDER_UUID. The Next.js route uses the HttpOnly cookie to call the existing MCP track_order tool. It checks at most 12 seconds apart under normal conditions, sends changed statuses and heartbeat comments, then rotates the connection after about 44 seconds. EventSource reconnects automatically. Delivered and cancelled orders stop the subscription. Refresh can retry a disconnected stream. Reloading restores the latest order ID for this browser. The server always verifies ownership.

## Deployment

Follow the [Cloudflare rollout and rollback guide](docs/CLOUDFLARE.md). Deploy the Worker separately from GitHub pushes. Keep Render as a fallback. Run `node apps/api/check-worker.mjs https://twiggy-genie-api.sohamthakre91.workers.dev` to check the database, token endpoint, eight tool definitions, cart and search. The check creates a disposable user. Verify signup and checkout separately.

## Try voice, Hinglish, favourites and group ordering

Run `npm run db:setup` before upgrading the API to create the two group tables. No additional keys are needed.

- On HTTPS or localhost, choose English or Hindi and press Speak. The browser may process speech online. Check and send the transcript yourself. Read aloud uses device voices. Type if unsupported. Try “teekha veg 300 ke andar, bina moongfali ke” or “isko do kar do” with a single cart line. Language coverage is partial. Check the preview before sending yes or haan.
- Use a returning account. After delivery, open Order to see up to three eligible past dishes. A new demo starts with no history.
- Add a dish, start a group and send the private 30-minute invite to a friend in the same city. Use separate browser profiles to demo. Anyone signed in with the link can see the draft and contribute at that restaurant. Refresh basket, inspect the additions and move them to the host cart. Only the host checks out. Guest restrictions apply to their own picks. Never assume another guest’s dish is safe to share.
