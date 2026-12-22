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
