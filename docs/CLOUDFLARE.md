# Cloudflare Worker with Hyperdrive

Use Node 24, the existing dedicated Neon database and Workers Free. No paid upgrade required for this setup. Check your account quota before running evals. Keep the Render fallback. Stop on any failed check.

## 1. Prepare before pushing to GitHub

From the repository root with the existing ignored .env containing DATABASE_URL, run each line and wait for success.

```powershell
npm run build
npm test
npm run build -w apps/web
npm run db:setup
```

The idempotent setup adds sessions.chat_allergens and verifies the fixtures. Run it before rollout. The old API can use the updated schema. If you already applied Phase 1, repeating this step is safe.

## 2. Configure once in the browser

1. Neon → existing project → Connect. Choose the same branch, database and authorized role. Turn connection pooling **off** for this connection. Use the direct host without -pooler. Keep your local and Render connection settings unchanged.
2. Cloudflare dashboard → Workers & Pages → Hyperdrive → Create configuration. Select PostgreSQL, enter the direct Neon connection privately and require TLS. Disable query caching. Confirm the connection and save. Do not share screenshots of credentials.
3. Copy the Hyperdrive configuration ID, not the database URI. This ID is not a password. The next commands ask for it locally. If your dashboard does not show the caching control, disable it with the update command below before deploying.

## 3. Deploy the API first

```powershell
npx --yes wrangler@4.177.0 login
$env:HYPERDRIVE_ID = (Read-Host "Hyperdrive config ID").Trim()
npx --yes wrangler@4.177.0 hyperdrive update $env:HYPERDRIVE_ID --caching-disabled
node apps/api/deploy-worker.mjs --dry-run
node apps/api/deploy-worker.mjs
node apps/api/check-worker.mjs https://twiggy-genie-api.sohamthakre91.workers.dev
```

Use the deploy helper every time. It supplies the real binding in a temporary config, checks the origin and caching flag before publishing and leaves the checked-in config free of account identifiers. Dry run validates the bundle only. A plain wrangler deploy skips the binding and would cause 503 errors. Never post the Hyperdrive command output publicly. Check that the published URL matches your existing Worker before testing.

Expected smoke result is “Health, eval token, 8 MCP tools, empty cart and search OK”. Test signup, checkout, anonymous access and tracking in an incognito window after the web update. Do not retry an uncertain checkout automatically. Check the order first.

## 4. Web and rollback

Only after the Worker passes, push the combined changes to main. Vercel needs the Worker origin in TWIGGY_API_URL, no /mcp suffix. Redeploy if changing environment settings. Keep GROQ_API_KEY private on Vercel. Render and local Node use DATABASE_URL. For rollback point Vercel at https://twiggy-genie-6oxi.onrender.com after confirming its latest deployment has /api/chat-safety and the new schema. Verify external clients separately at the fallback /mcp.

Set TWIGGY_TIMINGS=1 separately on the API and web process for diagnostic timing. For Workers set it in PowerShell before running the helper. Unset it and redeploy to turn logging off. Timings contain operation, allowed tool name and elapsed milliseconds only. Worker clock precision can differ from Node. Smart Placement needs traffic and does not guarantee a speedup. Hyperdrive pools database connections. Neon can still wake from idle. Tracking advances on reads and cancellation, with the Render simulator available separately.

## Official references

- [Disable caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/#disable-caching)
- [Neon direct connection](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/)
- [node-postgres](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/node-postgres/)
- [Smart Placement](https://developers.cloudflare.com/workers/configuration/placement/)
