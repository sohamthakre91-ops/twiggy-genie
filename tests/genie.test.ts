import { test } from "node:test";
import assert from "node:assert/strict";
import { basic, groqFailure } from "../apps/web/lib/agent.ts";
test("Genie keeps strict INR bounds and delivery minutes separate", () => {
  assert.deepEqual(
    basic("spicy vegetarian under ₹300 in 30 minutes, no peanuts"),
    {
      action: "find",
      minSpice: 4,
      budget: 299,
      maxEta: 30,
      diet: "veg",
      allergens: ["peanut"],
    },
  );
  assert.equal(basic("within 30 minutes").budget, undefined);
});
test("Genie distinguishes edits, clarifications and review", () => {
  assert.deepEqual(basic("make it two"), { action: "quantity", quantity: 2 });
  assert.equal(basic("swap it for something less spicy").action, "less_spicy");
  assert.equal(basic("something nice").action, "clarify");
  assert.equal(basic("place my order").action, "review");
  assert.equal(basic("yes").action, "clarify");
});

test("Groq failures distinguish provider limits, auth and invalid plans without leaking details", () => {
  for (const statusCode of [400, 401, 403, 429]) {
    const result = groqFailure({ lastError: { statusCode, message: "secret" } });
    assert.ok(result.includes(String(statusCode)));
    assert.ok(!result.includes("secret"));
  }
  assert.match(groqFailure({ statusCode: 400, data: { error: { code: "tool_use_failed" } } }), /invalid meal plan/);
  assert.match(groqFailure({ statusCode: 404 }), /model unavailable/);
  assert.match(groqFailure(new Error("secret")), /^Groq request failed/);
});
