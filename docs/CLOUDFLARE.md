# Cloudflare Workers rollout

Use a Workers Free account and Node 24. Keep Render available. Check that the name twiggy-genie-api in wrangler.jsonc is unused or belongs to this project. Set up your workers.dev subdomain in Workers & Pages if prompted. Run from the repo root with the seeded Neon connection in ignored .env.

```powershell
npm run build
npm test
npx --yes wrangler@4.177.0 login
node apps/api/deploy-worker.mjs --dry-run
node apps/api/deploy-worker.mjs
```

Authorize Wrangler in your browser and verify the intended account. The last command publishes the Worker and sets only DATABASE_URL from .env as a secret. The helper writes temporary JSON under ignored .wrangler and removes it on normal exit. Never share that folder or .env. Keep Groq on Vercel. No schema changes. Repeat deployment after future backend edits.

Copy the printed HTTPS workers.dev origin without /mcp.

```powershell
$worker = Read-Host "Worker origin"
node apps/api/check-worker.mjs $worker
```

Expect Health, eval token, 8 MCP tools, empty cart and search OK. This creates one evaluation user. Test again after inactivity. Test signup, login, Explore, chat, checkout and tracking from your local Next web app with TWIGGY_API_URL in apps/web/.env.local temporarily set to the Worker origin. Restart Next after edits. Check Workers logs for CPU limits, especially password hashing and large menus. Error 1102 means check resource limits. Do not weaken password hashing. A 503 can mean missing DATABASE_URL. Check Neon connectivity and TLS if health returns 500.

Only after success set TWIGGY_API_URL in Vercel Production to the Worker origin and redeploy. Test the public site in incognito and use the Worker origin plus /mcp for Inspector. Roll back by restoring https://twiggy-genie-6oxi.onrender.com and redeploying Vercel. Never replay an uncertain checkout. Check order status first.

The Worker shares Express and PostgreSQL with Render. Tracking and cancellation catch up from stored deadlines. The Worker has no recurring background timer. An unattended order can remain stale until tracking or the Render simulator runs. Neon may still wake from idle. Free CPU limits and real Neon TLS need hosted verification.
