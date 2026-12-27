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

import { chat, allergyTerms, mergePlan } from "../apps/web/lib/agent.ts";
for (const [input, expected] of [
  ["peanut allergy", ["peanut"]],
  ["nut allergy", ["peanut", "tree_nut"]],
  ["allergic to dairy", ["dairy"]],
  ["lactose intolerant", ["dairy"]],
  ["peanut se allergy", ["peanut"]],
  ["no peanuts or dairy", ["peanut", "dairy"]],
  ["no peanuts, I am vegetarian", ["peanut"]],
  ["no milk or prawns", ["dairy", "shellfish"]],
] as const)
  test("allergy phrase: " + input, () => {
    assert.deepEqual(allergyTerms(input), {
      allergens: expected,
      unresolved: false,
    });
    assert.deepEqual(basic(input).allergens, expected);
  });
test("strict INR thousands and less than", () => {
  assert.equal(basic("under 1,500").budget, 1499);
  assert.equal(basic("less than 200").budget, 199);
});
test("number before a plural dish", () => {
  assert.deepEqual(basic("two masala dosas"), {
    action: "find",
    quantity: 2,
    q: "masala dosa",
  });
});
test("unsupported allergy stops before search, including mixed lists", async () => {
  for (const message of [
    "dosa, sesame allergy",
    "allergic to kiwi",
    "allergic to peanuts or sesame",
    "nut and mustard allergy",
  ]) {
    const result = await chat(async () => {
      throw Error("unexpected tool");
    }, message);
    assert.equal(result.kind, "clarify");
    assert.equal(result.context?.pending, "allergy");
  }
});
test("independent later chat keeps allergy through clarification", async (t) => {
  const old = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  t.after(() => {
    if (old) process.env.GROQ_API_KEY = old;
  });
  const queries: unknown[] = [];
  const call = async <T>(name: string, args?: Record<string, unknown>) => {
    if (name === "view_cart") return { items: [], total: 0 } as T;
    queries.push(args?.allergens);
    return { results: [] } as T;
  };
  const first = await chat(call, "peanut allergy");
  const second = await chat(call, "something nice", first.context);
  await chat(call, "dosa please", second.context);
  assert.deepEqual(queries.at(-1), ["peanut"]);
});
test("named swap and pending paneer answer target only that line", async (t) => {
  const old = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  t.after(() => {
    if (old) process.env.GROQ_API_KEY = old;
  });
  const items = ["Rice", "Paneer Tikka"].map((name, i) => ({
    name,
    id: String(i),
    restaurant_id: "r",
    price: 100,
    subtotal: 100,
    quantity: 1,
    spice_level: 4,
    allergens: [],
  }));
  const call = async <T>(name: string) => {
    if (name === "view_cart") return { items, total: 200, budget: 300 } as T;
    assert.equal(name, "get_menu");
    return {
      dishes: [
        { ...items[0], id: "mild", spice_level: 1 },
        { ...items[0], id: "expensive", price: 201, spice_level: 1 },
      ],
    } as T;
  };
  const question = await chat(call, "swap it for something less spicy");
  assert.equal(question.kind, "clarify");
  for (const r of [
    await chat(call, "swap the paneer for something less spicy"),
    await chat(call, "the paneer", question.context),
  ]) {
    assert.equal(r.choices?.length, 1);
    assert.equal(r.choices?.[0].edit.dishId, "1");
    assert.equal(r.choices?.[0].edit.replaceId, "mild");
  }
  items[0].name = "Paneer Roll";
  assert.equal(
    (await chat(call, "swap the paneer for something less spicy")).kind,
    "clarify",
  );
});
test("Groq actions survive a local find while exclusions remain", () => {
  for (const action of ["quantity", "review", "less_spicy"] as const) {
    const merged = mergePlan(basic("paneer no nuts"), {
      action,
      allergens: ["milk"],
    });
    assert.equal(merged.action, action);
    assert.deepEqual(merged.allergens, ["dairy", "peanut", "tree_nut"]);
  }
});

test("meal before a comma is not part of a gluten-free or allergy list", () => {
  assert.deepEqual(allergyTerms("jain food, gluten free"), {
    allergens: ["gluten"],
    unresolved: false,
  });
  assert.deepEqual(allergyTerms("dosa, peanut allergy"), {
    allergens: ["peanut"],
    unresolved: false,
  });
  assert.equal(
    allergyTerms("jain food, sesame and gluten free").unresolved,
    true,
  );
});

test("ingredient preferences warn without poisoning chat safety or cart edits", async t => {
  const old = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  t.after(() => { if (old) process.env.GROQ_API_KEY = old; });
  for (const [message, ingredient, expected] of [
    ["dosa, no onion", "onion", []],
    ["dosa without garlic", "garlic", []],
    ["dosa, no peanuts or sesame", "sesame", ["peanut"]],
  ] as const) {
    const result = await chat(async <T>(name: string) => {
      if (name === "view_cart") return { items: [], total: 0 } as T;
      assert.equal(name, "search_restaurants");
      return { results: [{ id: "d1", name: "Dosa", price: 100 }] } as T;
    }, message, undefined, async names => {
      assert.deepEqual(names, expected);
      return names;
    });
    assert.equal(result.kind, "results");
    assert.match(result.text, new RegExp("can't filter out " + ingredient));
    assert.deepEqual(result.choices?.[0].edit.allergens ?? [], expected);
  }
});

test("explicit unknown allergies stop before any tool call", async () => {
  for (const phrase of ["allergy to sesame", "allergic to sesame", "intolerant to sesame", "can't eat sesame"]) {
    const reply = await chat(async () => { throw Error("unexpected tool"); }, "dosa, " + phrase);
    assert.equal(reply.context?.pending, "allergy");
  }
});

test("chat maps English and Hinglish allergy terms and handles negation", () => {
  for (const [phrase, label] of [
    ["I can't eat peanuts", "peanut"], ["doodh se dikkat hai", "dairy"],
    ["no groundnuts", "peanut"], ["cashew allergy", "tree_nut"],
    ["without almonds", "tree_nut"], ["allergic to walnut", "tree_nut"],
    ["wheat intolerant", "gluten"], ["peanut allergy please show dosa", "peanut"],
  ]) assert.deepEqual(allergyTerms(phrase), { allergens: [label], unresolved: false });
  assert.deepEqual(allergyTerms("I am not allergic to anything"), { allergens: [], unresolved: false });
});
