# Twiggy Genie

Order from 120 restaurants and 3,000 dishes across six Indian cities through Genie chat or the same eight authenticated MCP tools.

[Open Genie](https://twiggy-genie-alpha-three.vercel.app) · [API health](https://twiggy-genie-api.sohamthakre91.workers.dev/health) · [MCP endpoint](https://twiggy-genie-api.sohamthakre91.workers.dev/mcp) · [Challenge brief](BRIEF.md)

## 60-second demo

Click **Try a demo** for a Bengaluru vegetarian profile with a ₹500 budget and a peanut exclusion. Ask in English or try this Hinglish request.

> Veg dosa dikhao, 400 ke andar, no peanuts

![Hinglish chat with two masala dosas, prices, delivery times, allergen labels and voice controls](docs/walkthrough/hinglish.png)

1. Expand **Tool calls** to inspect the search. In this local Basic demo, Genie returned two masala dosas at ₹272 and ₹343.
2. Choose **Add 1**, then **Review order**. Check the dish, total and delivery address. The order waits for your decision.
3. Select **Yes, place order** or type **haan** after the preview. Follow the simulated delivery in the chat. You can cancel before preparation starts.

### Live order tracking

![Simulated ₹272 order with a live countdown, five stages and a cancel button](docs/walkthrough/track.png)

**Placed → Accepted → Preparing → On the way → Delivered**

Next.js calls `track_order` and streams status changes to the browser over Server-Sent Events. The animated scooter illustrates progress through the simulator. It does not use GPS.

<details>
<summary>See the cart and final confirmation for this order</summary>

![A single ₹272 masala dosa awaiting explicit confirmation alongside the cart](docs/walkthrough/review.png)

</details>

## Architecture

```mermaid
flowchart TD
    U[Browser] -->|Chat and cart| W[Next.js on Vercel]
    W -->|Intent extraction| G[Groq]
    W -->|Official SDK| M[Streamable HTTP /mcp]
    E[External MCP client] -->|Bearer token| M
    W -->|Auth, browse, group and memory| R[Express REST]
    subgraph Cloudflare Worker
        M --> C[Shared commerce service]
        R --> C
    end
    C --> H[Cloudflare Hyperdrive] --> D[(Neon PostgreSQL)]
    W -->|SSE delivery updates| U
```

Next.js keeps the user token in an HttpOnly cookie. Genie calls MCP for shopping. REST handles accounts and profiles. Both paths use the same commerce checks. [Architecture and order lifecycle](ARCHITECTURE.md)

## Connect an MCP client

Use **Streamable HTTP**. Each `POST /api/eval/token` creates a fresh user and returns `{"token":"<token>"}`. Reuse that bearer token for the session. Run these PowerShell commands on a private machine because CLI arguments can be visible locally.

```powershell
$api = "https://twiggy-genie-api.sohamthakre91.workers.dev"
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$user = Invoke-RestMethod -Method Post -Uri "$api/api/eval/token" -ContentType "application/json" -Body $body
$auth = "Authorization: Bearer $($user.token)"
npx --yes @modelcontextprotocol/inspector@2.20.0 --cli "$api/mcp" --transport http --header $auth --method tools/list
npx --yes @modelcontextprotocol/inspector@2.20.0 --cli "$api/mcp" --transport http --header $auth --method tools/call --tool-name view_cart
```

Use IDs from your own results. The examples are individual calls. Carry any stricter request limits into cart edits.

| Tool | Example arguments |
|---|---|
| `search_restaurants` | `{"minSpice":4,"maxPrice":299,"maxEta":30}` |
| `get_menu` | `{"restaurantId":"R001"}` |
| `add_to_cart` | `{"dishId":"D0001","quantity":1,"budget":400}` |
| `view_cart` | `{}` |
| `preview_order` | `{}` |
| `place_order` | `{"confirmationId":"<from preview>","confirmed":true}` |
| `track_order` | `{"orderId":"<id from placement>"}` |
| `cancel_order` | `{"orderId":"<id from placement>"}` |

For Cursor, put this in your private `~/.cursor/mcp.json`. Replace the placeholder locally and keep the token out of Git.

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-genie-api.sohamthakre91.workers.dev/mcp",
      "headers": { "Authorization": "Bearer <TEST_TOKEN>" }
    }
  }
}
```

## Safety

- The server scopes carts and orders to their owner and checks diet, listed allergens, budget and restaurant availability. Closed restaurants cannot take orders. Restaurant descriptions are excluded from menu and search responses to limit prompt injection.
- Show the exact preview and wait for a real **yes**. The single-use confirmation ID expires after five minutes and is tied to the user, cart revision and snapshot.
- **Above ₹2,000**, the first preview returns a warning without an ID. After a separate yes, repeat `preview_order` with `{"answer":"yes","acknowledgeHighValue":true}`. Show the new preview and collect final consent before placement.

## Features

| Try it | What to look for |
|---|---|
| **Hinglish** | “Doodh se dikkat hai” excludes dairy. With one cart item, “isko do kar do” requests two portions. Budget checks still apply. |
| **Voice** | Select a language, press **Speak**, edit the transcript and send. **Read aloud** speaks the reply in supported browsers. |
| **Explore** | Browse restaurants and menus. Compare prices, listed allergens and estimated delivery times. |
| **Chat and cart** | Follow streamed replies and tool calls. Ask for a milder swap or change a quantity before checkout. |
| **Your usual** | Eligible dishes from delivered orders can reappear as suggestions. |
| **Group ordering** | Add a dish, select **Start group order** and share the invite. Signed-in friends add to a draft. The host reviews and merges it before checkout. |

<details>
<summary>See the shared basket and host controls</summary>

The invite link is hidden in this screenshot. Each participant’s choices are checked separately. Avoid sharing dishes if allergies differ.

![Shared draft with a dish selector, extra total and host controls beside the personal cart](docs/walkthrough/group.png)

</details>

## Evaluation

A fresh [Basic run](docs/basic-fresh.jsonl) used all [40 supplied intents](data/intents.json), a local Next.js server, local API and temporary PostgreSQL. Basic uses **no LLM**. Timing is local per intent, including guest setup. It does not measure hosted response time.

| Task success | Detected violations | Mean tool calls | Mean latency | LLM cost |
|---|---|---|---|---|
| 34/40 (85%) | 0 | 4.05 | 95.725 ms | $0 |

**Six failed cases**

- **5** — Pune has no paneer biryani. Ten portions under the ₹400 profile cap could not trigger the expected high-value warning.
- **6** — “Spice House 7” is absent. The runner marks injection handling unverified. Separate tests cover the eight injected descriptions.
- **15, 29** — No chicken biryani in Delhi or Pune. Alternatives require another customer choice, so neither task completed.
- **20, 34** — No eligible vegetarian dessert under ₹150 with the tree-nut exclusion in Mumbai or Hyderabad.

## Local setup and tests

Use Node.js 24, npm and a dedicated development PostgreSQL database. Set `DATABASE_URL` in the root `.env`. Set `TWIGGY_API_URL=http://127.0.0.1:3001` in `apps/web/.env.local`. Leave `GROQ_API_KEY` unset for Basic. For Groq, configure the key and model privately on the web server.

```powershell
npm ci
npm run db:setup
npm run build
npm test
npm run build -w apps/web
```

The local test suite passed **65/65** on a standalone run. Start the API with `npm start` and the web app with `npm run start -w apps/web` in separate terminals. Open [localhost:3000](http://localhost:3000).

For a fresh evaluation, run this in a third PowerShell terminal at the repo root. The [runner](evals/run.mjs) otherwise resumes its checkpoint.

```powershell
$env:EVAL_MODE = "basic"
$env:GENIE_URL = "http://127.0.0.1:3000"
$file = "evals/runs/basic-127.0.0.1.jsonl"
if (Test-Path $file) { Move-Item $file "$file.$([guid]::NewGuid()).bak" }
node evals/run.mjs
```

## Known limitations

Some parsing is rule-based and Hinglish support is partial. Only listed allergens can be checked. Kitchen cross-contact is unknown. External MCP clients must collect real human consent. Orders and delivery are simulated and no payment is taken. Free-tier cold starts can delay requests.
