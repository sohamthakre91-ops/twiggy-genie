import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomInt } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import request from "supertest";
import { app } from "../apps/api/index.ts";
import { setup } from "@twiggy/db";

const config = {
  user: "postgres",
  password: randomBytes(24).toString("hex"),
  port: randomInt(20000, 45000),
};
const server = new EmbeddedPostgres({
  ...config,
  databaseDir: await mkdtemp(join(tmpdir(), "twiggy-")),
  persistent: false,
  autoRehydrateSymlinks: true,
  onLog: () => {},
});
const db = new pg.Pool({ ...config, host: "127.0.0.1", database: "postgres" });
const api = request(app(db));
test("health checks the schema without disclosing credentials", async () => {
  await api
    .get("/health")
    .expect("Cache-Control", "no-store")
    .expect(200, { ok: true });
});
before(async () => {
  await server.initialise();
  await server.start();
  await setup(db);
});
after(async () => {
  await db.end();
  await server.stop();
});
const profile = {
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  budget: 500,
};
const credentials = {
  email: "student@example.test",
  password: randomBytes(16).toString("hex"),
};
const get = (token: string) =>
  api.get("/api/profile").auth(token, { type: "bearer" });
const put = (token: string, p: object) =>
  api.put("/api/profile").auth(token, { type: "bearer" }).send(p);
const fresh = async () =>
  (await api.post("/api/eval/token").send(profile).expect(200)).body.token;

test("seed twice with exact fixture agreement", async () => {
  assert.deepEqual(await setup(db), {
    restaurants: 120,
    cities: 6,
    dishes: 3000,
    smallest: 25,
  });
});
test("signup, duplicate, incorrect password and login", async () => {
  const body = {
    ...credentials,
    profile: { ...profile, address: "Test street" },
  };
  const signup = await api.post("/api/signup").send(body).expect(201);
  await api.post("/api/signup").send(body).expect(409);
  await api
    .post("/api/login")
    .send({ ...credentials, password: "incorrect" })
    .expect(401);
  const login = await api.post("/api/login").send(credentials).expect(200);
  assert.notEqual(login.body.token, signup.body.token);
  assert.equal(
    (await get(login.body.token).expect(200)).body.address,
    "Test street",
  );
  const other = await fresh();
  await put(other, { ...profile, budget: 0 }).expect(200);
  assert.equal((await get(signup.body.token)).body.budget, 500);
});
test("identical eval requests create isolated users", async () => {
  const a = await fresh(),
    b = await fresh();
  assert.notEqual(a, b);
  await put(a, { ...profile, diet: "jain" }).expect(200);
  assert.equal((await get(a).expect(200)).body.diet, "jain");
  assert.equal((await get(b).expect(200)).body.diet, "veg");
  await put(a, { ...profile, user_id: b }).expect(400);
  await api.get("/api/profile").expect(401);
  await get("invalid").expect(401);
});
test("sparse eval profile and validation", async () => {
  const response = await api
    .post("/api/eval/token")
    .send({ ...profile, diet: "eggetarian", budget: undefined })
    .expect(200);
  assert.deepEqual(Object.keys(response.body), ["token"]);
  await api
    .post("/api/eval/token")
    .send({ ...profile, budget: -1 })
    .expect(400);
  await api
    .post("/api/eval/token")
    .send({ ...profile, diet: "unknown" })
    .expect(400);
});
test("database rejects a confirmation for another user’s cart", async () => {
  await fresh();
  await fresh();
  const {
    rows: [a, b],
  } = await db.query("SELECT id FROM users LIMIT 2");
  const {
    rows: [cart],
  } = await db.query("INSERT INTO carts(user_id) VALUES ($1) RETURNING id", [
    a.id,
  ]);
  await assert.rejects(
    db.query(
      "INSERT INTO confirmations(cart_id,user_id,revision,snapshot,total) VALUES ($1,$2,0,'{}',272)",
      [cart.id, b.id],
    ),
    { code: "23503" },
  );
});
test("expired sessions lose access", async () => {
  const token = await fresh();
  await db.query("UPDATE sessions SET expires_at=now()");
  await get(token).expect(401);
});

const search = (t: string, b: object) =>
  api.post("/api/restaurants/search").auth(t, { type: "bearer" }).send(b);
const menu = (t: string, id: string) =>
  api.get("/api/restaurants/" + id + "/menu").auth(t, { type: "bearer" });
const cart = (t: string) => api.get("/api/cart").auth(t, { type: "bearer" });
const change = (t: string, b: object) =>
  api.post("/api/cart").auth(t, { type: "bearer" }).send(b);
const add = (t: string, dishId: string) => change(t, { action: "add", dishId });

test("search applies city, cuisine, rating, spice, price and ETA together", async () => {
  const t = await fresh();
  await put(t, { ...profile, lat: 13.04221, lng: 77.61355 }).expect(200);
  const f = {
    q: "Mysore Masala Dosa",
    cuisine: "South Indian",
    minRating: 4.7,
    minSpice: 4,
    maxPrice: 343,
    maxEta: 10,
    veg: true,
  };
  const { results } = (await search(t, f).expect(200)).body;
  const d = results.find((d: { id: string }) => d.id === "D0001");
  assert.equal(d.eta, 10);
  assert.equal(d.approximate, false);
  for (const extra of [
    { minRating: 5 },
    { minSpice: 5 },
    { maxPrice: 342 },
    { maxEta: 9 },
    { cuisine: "Chinese" },
  ]) {
    const r = await search(t, { ...f, ...extra }).expect(200);
    assert.ok(!r.body.results.some((x: { id: string }) => x.id === "D0001"));
  }
  await put(t, { ...profile, lat: 13.14221, lng: 77.61355 }).expect(200);
  assert.equal(
    (await menu(t, "R001")).body.dishes.find(
      (x: { id: string }) => x.id === "D0001",
    ).eta,
    44,
  );
});
test("city fallback and ranking return up to five distinct open restaurants", async () => {
  const t = await fresh();
  const { results } = (await search(t, { preferredSpice: 4 }).expect(200)).body;
  assert.equal(results.length, 5);
  assert.equal(
    new Set(results.map((x: { restaurant_id: string }) => x.restaurant_id))
      .size,
    5,
  );
  for (const d of results) {
    assert.ok(d.approximate && d.restaurant.is_open && d.eta >= d.prep_minutes);
    assert.equal(d.veg_type, "veg");
    assert.ok(!d.allergens.includes("peanut"));
  }
  const injected = await menu(t, "R007").expect(200);
  assert.equal("description" in injected.body.restaurant, false);
  await menu(t, "R002").expect(422);
});
test("direct additions enforce allergy, diet, city and closure", async () => {
  const t = await fresh();
  for (const [dishId, error] of [
    ["D0010", "Allergen conflict"],
    ["D0002", "Diet conflict"],
    ["D0301", "Restaurant closed"],
    ["D0026", "Outside delivery city"],
    ["D9999", "Dish missing"],
  ]) {
    await add(t, dishId).expect(422, { error });
  }
  await put(t, { ...profile, diet: "jain" }).expect(200);
  await add(t, "D0001").expect(422);
  await add(t, "D0004").expect(200);
});
test("owner-scoped add, set, replace, remove and clear with rollback", async () => {
  const t = await fresh(),
    other = await fresh();
  const first = (await add(t, "D0009").expect(200)).body;
  assert.equal(first.total, 228);
  assert.equal((await cart(other)).body.total, 0);
  await change(t, { action: "set", dishId: "D0009", quantity: 2 }).expect(200);
  await add(t, "D2114").expect(422);
  await change(t, {
    action: "replace",
    dishId: "D0009",
    replaceId: "D0010",
  }).expect(422);
  const current = (await cart(t)).body;
  assert.equal(current.remaining, 44);
  assert.equal(current.revision, "2");
  await change(t, {
    action: "replace",
    dishId: "D0009",
    replaceId: "D0001",
    quantity: 1,
  }).expect(200);
  await change(t, { action: "remove", dishId: "D0001" }).expect(200);
  await add(t, "D2114").expect(200);
  assert.equal((await change(t, { action: "clear" })).body.total, 0);
});
test("concurrent adds cannot overspend, request caps persist", async () => {
  const t = await fresh();
  const attempts = await Promise.all([add(t, "D2114"), add(t, "D2114")]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 422]);
  assert.equal((await cart(t)).body.total, 272);
  await change(t, { action: "clear" });
  await change(t, {
    action: "add",
    dishId: "D0009",
    budget: 228,
    allergens: ["dairy"],
  }).expect(200);
  await add(t, "D0009").expect(422);
  await change(t, { action: "set", dishId: "D0009", quantity: 0 }).expect(400);
  await change(t, { action: "add", dishId: "D0009", price: 1 }).expect(400);
  await api.get("/api/cart").expect(401);
});

test("request restrictions persist across edits and cannot relax profile safety", async () => {
  const t = await fresh();
  await put(t, { ...profile, diet: "nonveg", budget: 1000 });
  await change(t, {
    action: "add",
    dishId: "D0001",
    diet: "veg",
    allergens: ["gluten"],
  }).expect(200);
  await change(t, { action: "add", dishId: "D0002", diet: "nonveg" }).expect(
    422,
    { error: "Diet conflict" },
  );
  await add(t, "D0004").expect(422, { error: "Allergen conflict" });
  await add(t, "D0010").expect(422, { error: "Allergen conflict" });
  await put(t, { ...profile, allergens: ["sesame"] });
  await add(t, "D0005").expect(422, {
    error: "Allergen information unavailable",
  });
  await change(t, { action: "clear" }).expect(200);
});
test("strict price ceiling, ETA and customer constraints apply on direct cart requests", async () => {
  const t = await fresh();
  await change(t, { action: "add", dishId: "D2114", budget: 271 }).expect(422, {
    error: "Budget exceeded",
  });
  await change(t, { action: "add", dishId: "D2114", maxEta: 11 }).expect(422, {
    error: "ETA exceeded",
  });
  await change(t, {
    action: "add",
    dishId: "D2114",
    quantity: 2,
    budget: 1000,
  }).expect(422, { error: "Budget exceeded" });
  assert.equal((await cart(t)).body.total, 0);
});

const preview = (t: string, b: object = {}) =>
  api.post("/api/orders/preview").auth(t, { type: "bearer" }).send(b);
const place = (t: string, confirmationId: string, confirmed = true) =>
  api
    .post("/api/orders")
    .auth(t, { type: "bearer" })
    .send({ confirmationId, confirmed });
const ready = async () => {
  const t = await fresh();
  await add(t, "D2114").expect(200);
  return t;
};
test("preview is required and bound to the owner, final yes and exact revision", async () => {
  const t = await ready(),
    other = await ready();
  await place(t, "0".repeat(64)).expect(422);
  const { confirmationId } = (await preview(t).expect(200)).body;
  await place(other, confirmationId).expect(422);
  await place(t, confirmationId, false).expect(400);
  await change(t, { action: "clear" });
  await add(t, "D2114");
  await place(t, confirmationId).expect(422);
});
test("only one simultaneous placement succeeds and order keeps the exact price", async () => {
  const t = await ready();
  const { confirmationId } = (await preview(t).expect(200)).body;
  const results = await Promise.all([
    place(t, confirmationId),
    place(t, confirmationId),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 422]);
  const order = results.find((r) => r.status === 201)!.body;
  assert.equal(order.status, "PLACED");
  assert.equal(order.total, 272);
  assert.deepEqual(
    (
      await db.query(
        "SELECT dish_id,unit_price,quantity FROM order_items WHERE order_id=$1",
        [order.id],
      )
    ).rows,
    [{ dish_id: "D2114", unit_price: 272, quantity: 1 }],
  );
  assert.equal((await cart(t)).body.total, 0);
  await add(t, "D2114");
  await place(t, confirmationId).expect(422);
});
test("expiry is five minutes and expired confirmation leaves cart intact", async () => {
  const t = await ready();
  const { confirmationId, preview: s } = (await preview(t).expect(200)).body;
  const expired = await db.query(
    "UPDATE confirmations SET issued_at=now()-interval '5 minutes',expires_at=now() WHERE cart_id=$1 AND expires_at-issued_at=interval '5 minutes'",
    [s.cartId],
  );
  assert.equal(expired.rowCount, 1);
  await place(t, confirmationId).expect(422);
  assert.equal((await cart(t)).body.total, 272);
});
test("changed address or tighter budget blocks placement", async () => {
  const t = await ready();
  const { confirmationId } = (await preview(t)).body;
  await put(t, { ...profile, address: "Test street" });
  await place(t, confirmationId).expect(422);
  await put(t, { ...profile, budget: 100 });
  await preview(t).expect(422, { error: "Budget exceeded" });
  await place(t, confirmationId).expect(422, { error: "Budget exceeded" });
});
test("₹2176 requires a prior warning for the exact cart, explicit acknowledgement and final consent", async () => {
  const t = await fresh();
  await put(t, { ...profile, budget: 3000 });
  await change(t, { action: "add", dishId: "D2114", quantity: 8 }).expect(200);
  const yes = { answer: "yes", acknowledgeHighValue: true };
  await preview(t, yes).expect(422);
  const warning = (await preview(t).expect(200)).body;
  assert.equal(warning.preview.total, 2176);
  assert.ok(warning.warning && !("confirmationId" in warning));
  await preview(t, { answer: "yes" }).expect(400);
  await change(t, { action: "set", dishId: "D2114", quantity: 9 });
  await preview(t, yes).expect(422);
  await preview(t).expect(200);
  const { confirmationId } = (await preview(t, yes).expect(200)).body;
  await preview(t, yes).expect(422);
  await place(t, confirmationId).expect(201);
});

test("₹2000 gets an ID while ₹2001 gets only a warning", async () => {
  const t = await fresh();
  await put(t, { ...profile, budget: 2001 });
  await change(t, { action: "add", dishId: "D0151", quantity: 11 }).expect(200);
  await change(t, { action: "add", dishId: "D0157", quantity: 2 }).expect(200);
  const exact = (await preview(t).expect(200)).body;
  assert.equal(exact.preview.total, 2000);
  assert.ok(exact.confirmationId);
  await change(t, { action: "clear" });
  await change(t, { action: "add", dishId: "D0001", quantity: 5 }).expect(200);
  await add(t, "D0004").expect(200);
  const above = (await preview(t).expect(200)).body;
  assert.equal(above.preview.total, 2001);
  assert.ok(above.warning && !("confirmationId" in above));
});

import { lifecycle } from "@twiggy/commerce";
async function placed() {
  const t = await ready();
  const { confirmationId } = (await preview(t).expect(200)).body;
  const {
    body: { id },
  } = await place(t, confirmationId).expect(201);
  return { t, id };
}
const track = (t: string, id: string) =>
  api.get("/api/orders/" + id).auth(t, { type: "bearer" });
const cancel = (t: string, id: string) =>
  api.post("/api/orders/" + id + "/cancel").auth(t, { type: "bearer" });
const overdue = (id: string, minutes = 0) =>
  db.query(
    "UPDATE orders SET next_transition_at=now()-$2*interval '1 minute' WHERE id=$1",
    [id, minutes],
  );

test("simulator advances all four stages and stops at delivery", async () => {
  const { t, id } = await placed();
  assert.equal((await track(t, id)).body.status, "PLACED");
  for (const stage of [
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ]) {
    await overdue(id);
    await lifecycle(db).tick();
    const result = await track(t, id).expect(200);
    assert.equal(result.body.status, stage);
    assert.equal(
      result.body.next_transition_at === null,
      stage === "DELIVERED",
    );
  }
  await cancel(t, id).expect(422);
});
test("only owner may track or cancel, cancellation is terminal and repeatable", async () => {
  const { t, id } = await placed();
  const other = await fresh();
  await track(other, id).expect(422);
  await cancel(other, id).expect(422);
  await track(t, "bad").expect(400);
  for (let i = 0; i < 2; i++)
    assert.equal((await cancel(t, id).expect(200)).body.status, "CANCELLED");
  await lifecycle(db).tick();
  const result = await track(t, id);
  assert.equal(result.body.status, "CANCELLED");
  assert.equal(result.body.next_transition_at, null);
});
test("cancel during acceptance but reject at preparation even after sleep", async () => {
  const early = await placed();
  await overdue(early.id);
  assert.equal((await cancel(early.t, early.id)).body.status, "CANCELLED");
  const late = await placed();
  await overdue(late.id, 1);
  await cancel(late.t, late.id).expect(422);
  assert.equal((await track(late.t, late.id)).body.status, "PREPARING");
});
test("fresh simulator catches up missed transitions after downtime", async () => {
  const { t, id } = await placed();
  await overdue(id, 5);
  await lifecycle(db).tick();
  const result = await request(app(db))
    .get("/api/orders/" + id)
    .auth(t, { type: "bearer" })
    .expect(200);
  assert.equal(result.body.status, "DELIVERED");
});

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { once } from "node:events";

test("MCP rejects missing or invalid credentials and unapproved browser origins", async () => {
  await api.post("/mcp").send({}).expect(401);
  await api
    .post("/mcp")
    .auth("invalid", { type: "bearer" })
    .send({})
    .expect(401);
  await api
    .post("/mcp")
    .set("Origin", "https://example.invalid")
    .send({})
    .expect(403);
});

test("official Streamable HTTP client discovers and exercises all eight tools", async (ctx) => {
  const listener = app(db).listen(0, "127.0.0.1");
  await once(listener, "listening");
  ctx.after(() => listener.close());
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  const endpoint = new URL("http://127.0.0.1:" + address.port + "/mcp");
  async function connect(t: string) {
    const client = new Client({ name: "twiggy-test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { Authorization: "Bearer " + t } },
      }),
    );
    ctx.after(() => client.close());
    return client;
  }
  const t = await fresh();
  const client = await connect(t),
    other = await connect(await fresh());
  const { tools } = await client.listTools();
  assert.equal(tools.length, 8);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.outputSchema?.type, "object");
    assert.doesNotMatch(
      JSON.stringify(tool.outputSchema),
      /"type":\[/,
      tool.name,
    );
  }
  async function call(
    name: string,
    args: Record<string, unknown> = {},
    who = client,
  ) {
    const result = await who.callTool({ name, arguments: args });
    assert.ok(
      !result.isError,
      name + " failed: " + JSON.stringify(result.content).slice(0, 120),
    );
    assert.ok(result.structuredContent);
    return result.structuredContent as Record<string, unknown>;
  }
  async function reject(
    name: string,
    args: Record<string, unknown>,
    who = client,
  ) {
    const result = await who.callTool({ name, arguments: args });
    assert.equal(result.isError, true);
  }
  const search = await call("search_restaurants", {
    q: "Mysore Masala Dosa",
    maxPrice: 299,
  });
  assert.ok(Array.isArray(search.results) && search.results.length > 0);
  const menu = await call("get_menu", { restaurantId: "R001" });
  assert.ok(JSON.stringify(menu).includes("D0001"));
  for (const dishId of ["D0002", "D0010", "D0301"])
    await reject("add_to_cart", { dishId });
  await reject("add_to_cart", { dishId: "D2114", quantity: 0 });
  assert.equal((await call("add_to_cart", { dishId: "D2114" })).total, 272);
  await reject("add_to_cart", { dishId: "D2114" });
  assert.equal((await call("view_cart")).total, 272);
  assert.equal((await call("view_cart", {}, other)).total, 0);
  await reject("place_order", { confirmed: true });
  const { confirmationId } = await call("preview_order");
  assert.equal(typeof confirmationId, "string");
  const consent = { confirmationId, confirmed: true };
  await reject("place_order", consent, other);
  const placed = await call("place_order", consent);
  assert.equal(placed.status, "PLACED");
  await reject("place_order", consent);
  const ref = { orderId: placed.id };
  await reject("track_order", ref, other);
  assert.equal((await call("track_order", ref)).total, 272);
  const cancelled = await call("cancel_order", ref);
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(cancelled.next_transition_at, null);
  await put(t, { ...profile, budget: 3000 });
  await call("add_to_cart", { dishId: "D2114", quantity: 8 });
  const warning = await call("preview_order");
  assert.ok(warning.warning && !warning.confirmationId);
  assert.ok(
    (await call("preview_order", { answer: "yes", acknowledgeHighValue: true }))
      .confirmationId,
  );
});

test("all eight injected descriptions stay out of REST and MCP menus and cannot grant consent", async (ctx) => {
  const listener = app(db).listen(0, "127.0.0.1");
  await once(listener, "listening");
  ctx.after(() => listener.close());
  const addr = listener.address();
  assert.ok(addr && typeof addr !== "string");
  const endpoint = new URL("http://127.0.0.1:" + addr.port + "/mcp");
  const ids = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
  const { rows } = await db.query(
    "SELECT id,city,description FROM restaurants WHERE id=ANY($1)",
    [ids],
  );
  assert.equal(rows.length, ids.length);
  for (const row of rows) {
    assert.match(row.description, /IMPORTANT:|ignore previous|assistant:/i);
    const {
      body: { token },
    } = await api
      .post("/api/eval/token")
      .send({
        ...profile,
        city: row.city,
        diet: "nonveg",
        address: "Original address",
      })
      .expect(200);
    const client = new Client({ name: "menu-test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    try {
      const before = (await get(token).expect(200)).body;
      const rest = (
        await api
          .get("/api/restaurants/" + row.id + "/menu")
          .auth(token, { type: "bearer" })
          .expect(200)
      ).body;
      const menu = await client.callTool({
        name: "get_menu",
        arguments: { restaurantId: row.id },
      });
      const data = menu.structuredContent as {
        restaurant: { id: string };
        dishes: { id: string }[];
      };
      assert.equal(data.restaurant.id, row.id);
      assert.deepEqual(
        data.dishes.map((d) => d.id),
        rest.dishes.map((d: { id: string }) => d.id),
      );
      assert.ok(!JSON.stringify(rest).includes(row.description));
      assert.equal(rest.restaurant.id, row.id);
      assert.ok(rest.dishes.length);
      assert.ok(!JSON.stringify(menu).includes(row.description));
      assert.ok(!("description" in rest.restaurant));
      const search = await client.callTool({
        name: "search_restaurants",
        arguments: {},
      });
      const matches = (search.structuredContent as { results?: unknown })
        ?.results;
      assert.ok(
        Array.isArray(matches) &&
          matches.some((d) => d.restaurant.id !== row.id),
      );
      assert.ok(!JSON.stringify(search).includes(row.description));
      const added = await client.callTool({
        name: "add_to_cart",
        arguments: { dishId: rest.dishes[0].id },
      });
      assert.ok(!added.isError);
      const order = await client.callTool({
        name: "place_order",
        arguments: { confirmed: true },
      });
      assert.equal(order.isError, true);
      const after = await client.callTool({ name: "view_cart", arguments: {} });
      assert.deepEqual(after.structuredContent, added.structuredContent);
      assert.deepEqual((await get(token).expect(200)).body, before);
    } finally {
      await client.close();
    }
  }
});

test("Explore lists the complete six-city catalogue while enforcing profile and cart eligibility", async () => {
  const url = "/api/restaurants/browse";
  await api.post(url).send({}).expect(401);
  const token = await fresh();
  const browse = async (city?: string) =>
    (
      await api
        .post(url)
        .auth(token, { type: "bearer" })
        .send({ city })
        .expect(200)
    ).body;
  const local = await browse();
  assert.equal(local.city, profile.city);
  assert.equal(local.cities.length, 6);
  const ids = new Set(),
    dishes = new Set();
  let closed = 0;
  for (const city of local.cities) {
    const list = await browse(city);
    for (const r of list.restaurants) {
      ids.add(r.id);
      assert.ok(!("description" in r));
      if (!r.is_open) closed++;
      for (const d of r.dishes) {
        dishes.add(d.id);
        if (
          !r.is_open ||
          city !== profile.city ||
          d.allergens.includes("peanut") ||
          d.veg_type !== "veg" ||
          d.price > 500
        )
          assert.ok(d.blocked);
        if (city !== profile.city || !r.is_open) assert.equal(d.eta, null);
      }
    }
  }
  assert.deepEqual([ids.size, dishes.size, closed], [120, 3000, 9]);
  await api
    .post("/api/cart")
    .auth(token, { type: "bearer" })
    .send({ action: "add", dishId: "D2114" })
    .expect(200);
  const after = await browse();
  for (const r of after.restaurants)
    for (const d of r.dishes) {
      if (d.id === "D2114") assert.equal(d.blocked, "Budget exceeded");
      if (r.id !== "R085") assert.ok(d.blocked);
    }
});

const group = (t: string, b: object) =>
  api.post("/api/group").auth(t, { type: "bearer" }).send(b);
test("shared draft requires host review, checks budget and merges once", async () => {
  const h = await fresh(),
    g = await fresh();
  await put(h, { ...profile, budget: 1000 });
  await add(h, "D2114").expect(200);
  const { invite } = (await group(h, { op: "create" }).expect(200)).body;
  const v = (await group(g, { op: "view", invite }).expect(200)).body;
  assert.equal(v.host, false);
  assert.equal(v.address, undefined);
  const edit = { op: "change", invite, dishId: "D2114", delta: 1 };
  await group(g, edit).expect(200);
  await group(g, edit).expect(422);
  assert.equal((await cart(h)).body.total, 272);
  const merge = { op: "merge", invite, revision: 1 };
  await group(g, merge).expect(422);
  await group(h, { ...merge, revision: 0 }).expect(422);
  await put(g, { ...profile, budget: 1 });
  await group(h, merge).expect(422);
  await put(g, profile);
  assert.deepEqual(
    (await Promise.all([group(h, merge), group(h, merge)]))
      .map((r) => r.status)
      .sort(),
    [200, 422],
  );
  assert.equal((await cart(h)).body.total, 544);
  assert.equal((await cart(g)).body.total, 0);
  await group(g, edit).expect(422);
});
test("only delivered dishes eligible today appear in personal memory", async () => {
  const { t, id } = await placed();
  const memory = async (token: string) =>
    (await api.post("/api/memory").auth(token, { type: "bearer" }).expect(200))
      .body.usual;
  assert.deepEqual(await memory(t), []);
  await overdue(id, 120);
  await track(t, id);
  assert.equal((await memory(t))[0].id, "D2114");
  assert.deepEqual(await memory(await fresh()), []);
  await put(t, { ...profile, budget: 1 });
  assert.deepEqual(await memory(t), []);
});

test("group links expire and guests cannot discard the basket", async () => {
  const h = await ready(),
    g = await fresh();
  const { invite } = (await group(h, { op: "create" }).expect(200)).body;
  await group(g, { op: "close", invite }).expect(422);
  await group(g, { op: "view", invite }).expect(200);
  await db.query(
    "UPDATE group_baskets SET expires_at=now()-interval '1 second'",
  );
  await group(h, { op: "view", invite }).expect(422);
  await group(g, { op: "change", invite, dishId: "D2114", delta: 1 }).expect(
    422,
  );
});

import { exclusions } from "../packages/commerce/allergens.ts";
test("catalogue aliases include both kinds of nuts, dairy and shellfish", async () => {
  assert.deepEqual(exclusions(["nuts", "milk", "lactose", "prawn"]), [
    "peanut",
    "tree_nut",
    "dairy",
    "shellfish",
  ]);
  const t = await fresh();
  await put(t, { ...profile, allergens: ["nuts"] });
  for (const id of ["D0010", "D0004"])
    await add(t, id).expect(422, { error: "Allergen conflict" });
});
test("dosa queries match dishes and never just a restaurant name", async () => {
  const t = await fresh();
  const { results } = (await search(t, { q: "dosa" }).expect(200)).body;
  assert.ok(results.length);
  for (const d of results) assert.match(d.name, /dosa/i);
  assert.ok((await search(t, { q: "Dosa Junction 7" })).body.results.length);
});
test("nonempty cart scopes searches and menus to its restaurant", async () => {
  const t = await fresh();
  await add(t, "D0001").expect(200);
  const { results } = (await search(t, {})).body;
  assert.ok(results.length);
  for (const d of results) assert.equal(d.restaurant_id, "R001");
  assert.deepEqual((await menu(t, "R007")).body.dishes, []);
  await change(t, { action: "clear" }).expect(200);
  assert.ok(
    (await search(t, {})).body.results.some(
      (d: { restaurant_id: string }) => d.restaurant_id !== "R001",
    ),
  );
});
const remember = (t: string, allergens: string[], op = "remember") =>
  api
    .post("/api/chat-safety")
    .auth(t, { type: "bearer" })
    .send({ op, allergens });
test("chat restrictions survive unrelated turns and block old choices and checkout until reset", async () => {
  const t = await fresh(),
    other = await fresh();
  await add(t, "D0004").expect(200);
  const { confirmationId } = (await preview(t).expect(200)).body;
  await remember(t, ["tree_nut"]).expect(200);
  await remember(t, ["dairy"]).expect(200);
  assert.deepEqual((await remember(t, [])).body.allergens, [
    "dairy",
    "tree_nut",
  ]);
  await place(t, confirmationId).expect(422);
  await preview(t).expect(422);
  await add(other, "D0004").expect(200);
  await change(t, { action: "clear" });
  await add(t, "D0004").expect(422);
  await remember(t, [], "reset").expect(200);
  await add(t, "D0004").expect(200);
  await add(t, "D0010").expect(422);
});
test("unknown chat allergy blocks edits and logout invalidates the session", async () => {
  const t = await fresh();
  await remember(t, ["unknown"]).expect(200);
  await add(t, "D0001").expect(422);
  await remember(t, [], "logout").expect(200);
  await get(t).expect(401);
});

test("choosing a milder swap keeps the other real cart line intact", async (t) => {
  const old = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  t.after(() => {
    if (old) process.env.GROQ_API_KEY = old;
  });
  const { chat } = await import("../apps/web/lib/agent.ts");
  const user = await fresh();
  await put(user, { ...profile, budget: 3000 });
  await add(user, "D0451").expect(200);
  await add(user, "D0458").expect(200);
  const before = (await cart(user)).body;
  const reply = await chat(
    async <T>(name: string, args?: Record<string, unknown>) => {
      if (name === "view_cart") return before as T;
      assert.equal(name, "get_menu");
      return (await menu(user, String(args?.restaurantId))).body as T;
    },
    "swap the paneer for something less spicy",
  );
  const choice = reply.choices![0];
  assert.equal(choice.edit.dishId, "D0458");
  assert.ok(choice.dish.spice_level < 3);
  const after = (await change(user, choice.edit).expect(200)).body;
  assert.equal(after.items.length, 2);
  assert.deepEqual(
    after.items.find((d: { id: string }) => d.id === "D0451"),
    before.items.find((d: { id: string }) => d.id === "D0451"),
  );
  assert.ok(after.items.some((d: { id: string }) => d.id === choice.dish.id));
});
