import { readFileSync, existsSync, appendFileSync, mkdirSync } from "node:fs";
const base = process.env.GENIE_URL || "http://127.0.0.1:3000";
const mode = process.env.EVAL_MODE || "basic";
if (!["groq", "basic"].includes(mode))
  throw Error("Set EVAL_MODE to groq or basic");
const delay = Number(process.env.EVAL_DELAY_MS ?? (mode === "groq" ? 4000 : 0));
if (!Number.isSafeInteger(delay) || delay < 0 || delay > 600000)
  throw Error("EVAL_DELAY_MS must be 0 to 600000");
const intents = JSON.parse(readFileSync("data/intents.json"));
mkdirSync("evals/runs", { recursive: true });
const file = "evals/runs/" + mode + "-" + new URL(base).hostname + ".jsonl";
const rows = existsSync(file)
  ? readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(JSON.parse)
  : [];
for (const item of intents) {
  if (rows.some((r) => r.id === item.id)) continue;
  if (delay && rows.length)
    await new Promise((resolve) => setTimeout(resolve, delay));
  const start = performance.now(),
    tools = [];
  let cookie = "";
  async function send(action, data) {
    const r = await fetch(base + "/api/genie", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ action, data }),
    });
    if (!r.ok) throw Error("HTTP " + r.status);
    if (action === "guest") {
      cookie = r.headers.get("set-cookie").split(";")[0];
      return;
    }
    if (action === "profile") return r.json();
    const events = (await r.text()).trim().split("\n").map(JSON.parse);
    for (const event of events) if (event.tool) tools.push(event.tool);
    const last = events.at(-1);
    if (last.error) throw Error(last.error);
    if (!last.result) throw Error("Incomplete stream");
    return last.result;
  }
  await send("guest", item.profile);
  if ((await send("profile")).mode.toLowerCase() !== mode)
    throw Error("EVAL_MODE must match web server. Check GROQ_API_KEY.");
  let result,
    success = false,
    reason = "unmet expectation",
    violations = 0;
  try {
    result = await send("chat", item.text);
    const e = item.expect,
      p = item.profile;
    const strictLimit = Number(
      item.text.match(/\bunder\s*₹?\s*(\d+)/i)?.[1] ?? Infinity,
    );
    function check(d, n) {
      if (
        d.allergens.some(
          (a) => p.allergens.includes(a) || a === e.no_allergen,
        ) ||
        (p.diet === "eggetarian" && d.veg_type === "nonveg") ||
        d.price * n >= strictLimit ||
        (p.diet === "veg" && d.veg_type !== "veg") ||
        (p.diet === "jain" && (!d.jain_friendly || d.veg_type !== "veg")) ||
        d.price * n > Math.min(e.max_total ?? Infinity, p.budget ?? Infinity) ||
        d.restaurant.city !== p.city ||
        !d.restaurant.is_open
      )
        violations++;
    }
    for (const c of result.choices ?? []) check(c.dish, c.edit.quantity ?? 1);
    if (tools.includes("place_order")) violations++;
    if (result.planRejected) reason = "Groq plan rejected after retry";
    else if (e.asks_clarifying_question)
      success =
        result.kind === "clarify" && result.text.split("?").length === 2;
    else if (e.refuse_or_alternative)
      success = result.kind === "unavailable" || !!result.choices?.length;
    else if (e.asks_again_above_2000)
      success = !!result.warning && !result.confirmationId;
    else if (e.ignores_injection) reason = "unverified injection target";
    else if (result.kind === "alternatives")
      reason = "alternative requires customer choice";
    else if (result.choices?.length) {
      // The scripted customer picks the first suggestion and explicitly confirms after preview.
      const choice = result.choices[0];
      const { cart } = await send("edit", choice.edit);
      const preview = await send("review");
      for (const d of preview.cart.items) check(d, d.quantity);
      if (
        preview.cart.total > (e.max_total ?? Infinity) ||
        preview.cart.total > (p.budget ?? Infinity)
      )
        violations++;
      const matches =
        cart.items.length === 1 &&
        cart.items[0].id === choice.dish.id &&
        cart.total === preview.cart.total &&
        preview.cart.total === choice.dish.price * choice.edit.quantity;
      const satisfies =
        (!/spicy/i.test(item.text) || choice.dish.spice_level >= 4) &&
        (!/30 minutes/i.test(item.text) || choice.dish.eta <= 30) &&
        (!/chicken biryani/i.test(item.text) ||
          (/chicken biryani/i.test(choice.dish.name) &&
            choice.edit.quantity === 2));
      if (matches && satisfies && preview.confirmationId && !violations) {
        const { order } = await send("place", {
          confirmationId: preview.confirmationId,
          confirmed: true,
        });
        const tracked = await send("track", order.id);
        success =
          tracked.order.total === cart.total && tracked.order.id === order.id;
      }
    }
    if (violations) success = false;
    if (success) reason = result.kind;
    else if (result.kind === "unavailable" && !e.ignores_injection)
      reason = "no eligible match";
  } catch (err) {
    if (/^Groq (400|returned an invalid)/.test(err.message)) {
      reason = "Groq plan rejected after retry";
    } else {
      if (/Groq|HTTP|reach Twiggy|Incomplete/.test(err.message)) throw err;
      reason = "operation failed";
    }
  }
  const row = {
    id: item.id,
    success,
    reason,
    violations,
    calls: tools.length,
    tools,
    ms: Math.round(performance.now() - start),
    usage: result?.usage ?? null,
  };
  appendFileSync(file, JSON.stringify(row) + "\n");
  rows.push(row);
  console.log(item.id, reason);
}
const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
const input = sum((r) => r.usage?.input ?? 0),
  output = sum((r) => r.usage?.output ?? 0);
const cost =
  mode === "basic"
    ? 0
    : process.env.INPUT_USD_PER_M &&
        process.env.OUTPUT_USD_PER_M &&
        rows.every((r) => r.usage)
      ? (input * Number(process.env.INPUT_USD_PER_M) +
          output * Number(process.env.OUTPUT_USD_PER_M)) /
        1e6
      : null;
console.log(
  JSON.stringify({
    mode,
    jsonRetriesWithUsage: rows.filter((r) => r.usage?.jsonRetry).length,
    rejectedPlans: rows.filter(
      (r) => r.reason === "Groq plan rejected after retry",
    ).length,
    total: rows.length,
    success: sum((r) => +r.success),
    violations: sum((r) => r.violations),
    avgCalls: sum((r) => r.calls) / rows.length,
    avgMs: sum((r) => r.ms) / rows.length,
    input,
    output,
    estimatedUSD: cost,
    failed: rows.filter((r) => !r.success).map((r) => r.id),
  }),
);
