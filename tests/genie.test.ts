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
    const result = groqFailure({
      lastError: { statusCode, message: "secret" },
    });
    assert.ok(result.includes(String(statusCode)));
    assert.ok(!result.includes("secret"));
  }
  assert.match(
    groqFailure({
      statusCode: 400,
      data: { error: { code: "tool_use_failed" } },
    }),
    /invalid meal plan/,
  );
  assert.match(groqFailure({ statusCode: 404 }), /model unavailable/);
  assert.match(groqFailure(new Error("secret")), /^Groq request failed/);
});

test("Groq 400 retries as validated JSON once, without replaying any commerce action", async (t) => {
  const { interpret } = await import("../apps/web/lib/agent.ts");
  const key = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-only";
  t.after(() => {
    if (key === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = key;
  });
  let status = 400,
    calls = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls++;
      if (body.tools)
        return Response.json(
          { error: { message: "rejected", type: "invalid_request_error" } },
          { status },
        );
      assert.equal(body.response_format.type, "json_object");
      return Response.json({
        id: "test",
        model: "test",
        created: 1,
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: JSON.stringify({
                action: "find",
                quantity: 10,
                q: "paneer biryani",
              }),
            },
          },
        ],
      });
    },
  );
  const result = await interpret("order 10 paneer biryanis for the office", 0);
  assert.equal(result.parsed.quantity, 10);
  assert.equal(calls, 2);
  status = 401;
  await assert.rejects(interpret("dosa", 0));
  assert.equal(calls, 3);
});

test("alternative search keeps price per portion, allergens and ETA without editing cart", async (t) => {
  const { chat } = await import("../apps/web/lib/agent.ts");
  const key = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  t.after(() => {
    if (key !== undefined) process.env.GROQ_API_KEY = key;
  });
  const calls: string[] = [];
  const reply = await chat(
    async <T>(name: string, args?: Record<string, unknown>) => {
      calls.push(name);
      if (name === "view_cart") return { items: [], budget: 500 } as T;
      assert.equal(name, "search_restaurants");
      assert.equal(args?.maxPrice, 149);
      assert.equal(args?.maxEta, 30);
      assert.deepEqual(args?.allergens, ["peanut"]);
      return {
        results:
          args?.q === "chicken" ? [{ name: "Butter Chicken", price: 125 }] : [],
      } as T;
    },
    "chicken biryani for two under 300 in 30 minutes no peanuts",
  );
  assert.equal(reply.kind, "alternatives");
  assert.equal(reply.choices?.[0].edit.quantity, 2);
  assert.deepEqual(calls, [
    "view_cart",
    "search_restaurants",
    "search_restaurants",
  ]);
});
test("Hinglish constraints, voice transcripts and edits", () => {
  const expected = basic("spicy veg under 300 in 30 min no peanuts");
  assert.deepEqual(
    basic("300 ke andar teekha veg 30 min mein, bina moongfali ke"),
    expected,
  );
  assert.deepEqual(basic("तीखा वेज ३०० से कम ३० मिनट में बिना मूंगफली"), expected);
  assert.deepEqual(basic("isko do kar do"), {
    action: "quantity",
    quantity: 2,
  });
  assert.equal(basic("kam teekha").action, "less_spicy");
  assert.equal(basic("peanut nahi").allergens?.[0], "peanut");
});
