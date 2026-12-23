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
