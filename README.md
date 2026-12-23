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
