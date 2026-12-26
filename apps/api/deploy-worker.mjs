// Bind an existing Hyperdrive configuration. Never pass a database password to the CLI.
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const dry = process.argv.includes("--dry-run");
const id = process.env.HYPERDRIVE_ID?.trim();
if (!id || !/^[a-f0-9]{32}$/i.test(id))
  throw Error(
    "Set HYPERDRIVE_ID to your 32-character Cloudflare Hyperdrive ID.",
  );
const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
function wrangler(args, capture = false) {
  const result = spawnSync("npx", ["--yes", "wrangler@4.177.0", ...args], {
    stdio: capture ? "pipe" : "inherit",
    encoding: "utf8",
    shell: process.platform === "win32",
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
  });
  if (result.status !== 0)
    throw Error("Wrangler failed. Check login, permissions and configuration.");
  return result.stdout;
}
if (!dry) {
  const raw = wrangler(["hyperdrive", "get", id], true);
  let value;
  try {
    value = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch {
    throw Error("Cannot verify caching. Deployment stopped.");
  }
  if (value.id !== id || value.caching?.disabled !== true)
    throw Error("Caching must be disabled. Deployment stopped.");
  const host = value.origin?.host ?? "";
  if (!host.endsWith(".neon.tech") || host.includes("-pooler."))
    throw Error("Choose a direct Neon endpoint for Hyperdrive.");
} else console.log("Bundle check only. No live binding verification.");
config.hyperdrive = [{ binding: "HYPERDRIVE", id }];
config.vars = {
  TWIGGY_TIMINGS: process.env.TWIGGY_TIMINGS === "1" ? "1" : "0",
};
const path = ".wrangler-" + randomUUID() + ".json";
writeFileSync(path, JSON.stringify(config), { flag: "wx", mode: 0o600 });
try {
  wrangler([
    "deploy",
    "--config",
    path,
    "--keep-vars",
    ...(dry ? ["--dry-run"] : []),
  ]);
} finally {
  unlinkSync(path);
}
