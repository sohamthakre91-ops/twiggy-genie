# twiggy-genie
## Run the commerce API and MCP server

Use Node 24. From the repository root run `npm ci`, `npm run build` (type checks) and `npm test` (temporary PostgreSQL, no Neon credentials required). Put DATABASE_URL privately in the root .env or backend runtime environment. Use the Neon PostgreSQL URI with sslmode=verify-full. Run `npm run db:setup` against a dedicated database and `npm start`. Default port is 3001.

### Test token and Inspector

In a second PowerShell terminal, obtain a fresh evaluation account. Use your deployed HTTPS origin instead of the local base when available.

```powershell
$base = "http://127.0.0.1:3001"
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

## Genie web app

The deployed API origin is https://twiggy-genie-6oxi.onrender.com and its Streamable HTTP endpoint is https://twiggy-genie-6oxi.onrender.com/mcp. Render Free can sleep. Allow time for the first request.

Copy apps/web/.env.example to apps/web/.env.local. Set TWIGGY_API_URL to the API origin without /mcp or a trailing slash. Leave GROQ_API_KEY empty for local Basic rules or supply a private Groq key for intent extraction. GROQ_MODEL selects a tool-capable model. Restart after changing variables. Never expose keys with NEXT_PUBLIC_.

From the root run `npm run dev -w apps/web`, open http://localhost:3000 and try the demo. Ask for “spicy veg under ₹300 in 30 minutes, no peanuts”. Choose a dish, try “make it two”, review the total and confirm only if correct. Orders are simulated.

For production run `npm run build -w apps/web` then `npm start -w apps/web`. On Vercel Hobby import the repo with apps/web as root, enable files outside that directory, use Next.js defaults and Node 24. Set the same three server variables there using the Render origin. Keep DATABASE_URL on Render. Verify the Groq trace and an order on the deployed site. Public demos can consume free quota.

## Evaluation

Start the seeded API and production web server locally with the example defaults. In another terminal run `node evals/run.mjs` from the root. This creates fresh users and simulated orders. Use an isolated database. GENIE_URL selects the web origin. To evaluate Groq, configure the web key, restart the web server and set `$env:EVAL_MODE="groq"` in PowerShell before running the script. Set INPUT_USD_PER_M and OUTPUT_USD_PER_M to current model rates for a dollar estimate. Missing pricing means unknown cost. Resume by repeating the command. Move the checkpoint under evals/runs before changing backend, model or code for a fresh run.

Local Day 4 build on ddf44a3 with temporary PostgreSQL, Basic rules, no model or provider pricing involved. [Per-case measurements](evals/basic-results.jsonl) cover all supplied IDs 1–40.

| Task success | Detected constraint violations | Mean MCP calls | Mean elapsed per case | Model tokens | Model cost |
| --- | --- | --- | --- | --- | --- |
| 34/40 (85%) | 0 | 3.975 | 460.65 ms | 0 | $0 |

The runner sends the supplied message through the web route. It checks clarification or refusal where requested. For ordinary matches a scripted customer selects the first result, reviews, explicitly confirms and tracks. Checks include profile restrictions, price, city, opening status and premature placement. This is a limited automated score. It cannot establish full conversational quality, injection resistance or Groq performance.

Failures 5, 15, 20, 29 and 34 returned no eligible match. In 5 the requested Pune dish is missing and the profile budget also prevents an expensive checkout. Separate tests cover ₹2,000 and ₹2,001. Case 6 names a missing restaurant, so injection handling remains unverified by that case. No failures were excluded. See [architecture](ARCHITECTURE.md).
