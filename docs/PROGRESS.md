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
