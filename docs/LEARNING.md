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
