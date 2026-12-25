// Run from repository root. Pass only DATABASE_URL to the Worker.
import { parseEnv } from "node:util";
import { readFileSync, mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
const { DATABASE_URL } = parseEnv(readFileSync(".env", "utf8"));
if (!DATABASE_URL || !URL.canParse(DATABASE_URL))
  throw Error("Check DATABASE_URL in root .env");
const uri = new URL(DATABASE_URL);
if (
  !["postgres:", "postgresql:"].includes(uri.protocol) ||
  !uri.hostname.endsWith(".neon.tech") ||
  !uri.password
)
  throw Error("Expected a Neon PostgreSQL URL in root .env");
uri.searchParams.set("sslmode", "verify-full");
mkdirSync(".wrangler", { recursive: true, mode: 0o700 });
const file = ".wrangler/" + randomUUID() + ".json";
writeFileSync(file, JSON.stringify({ DATABASE_URL: uri.href }), {
  mode: 0o600,
  flag: "wx",
});
try {
  const args = ["--yes", "wrangler@4.177.0", "deploy", "--secrets-file", file];
  if (process.argv.includes("--dry-run")) args.push("--dry-run");
  const result = spawnSync("npx", args, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  process.exitCode = result.status ?? 1;
} finally {
  unlinkSync(file);
}
