import { mountMcp } from "./mcp.ts";
import express, { type ErrorRequestHandler } from "express";
import {
  shop,
  checkout,
  lifecycle,
  ShopError,
  accounts,
  Unauthorized,
  ZodError,
} from "@twiggy/commerce";
import type { DB } from "@twiggy/db";
export function app(db: DB, wakeSimulator: () => void = () => {}) {
  const api = express();
  const service = accounts(db);
  api.disable("x-powered-by");
  api.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use(express.json({ limit: "16kb" }));
  mountMcp(api, db, wakeSimulator);
  api.get("/health", async (_req, res) => {
    await db.query("SELECT user_id FROM profiles LIMIT 0");
    res.json({ ok: true });
  });
  api.post("/api/chat-safety", async (req, res) => {
    res.json(await service.chatSafety(req.headers.authorization, req.body));
  });
  api.post("/api/signup", async (req, res) => {
    res.status(201).json(await service.signup(req.body));
  });
  api.post("/api/login", async (req, res) => {
    res.json(await service.login(req.body));
  });
  api.post("/api/eval/token", async (req, res) => {
    res.json(await service.evalToken(req.body));
  });
  api.get("/api/profile", async (req, res) => {
    const id = await service.authenticate(req.headers.authorization);
    res.json(await service.getProfile(id));
  });
  api.put("/api/profile", async (req, res) => {
    const id = await service.authenticate(req.headers.authorization);
    res.json(await service.replaceProfile(id, req.body));
  });
  const store = shop(db);
  const owner = (req: express.Request) =>
    service.authenticate(req.headers.authorization);
  api.post("/api/group", async (req, res) => {
    res.json(await store.group(await owner(req), req.body));
  });
  api.post("/api/memory", async (req, res) => {
    res.json(await store.memory(await owner(req)));
  });
  api.post("/api/restaurants/browse", async (req, res) => {
    res.json(await store.browse(await owner(req), req.body ?? {}));
  });
  api.post("/api/restaurants/search", async (req, res) => {
    res.json(await store.search(await owner(req), req.body ?? {}));
  });
  api.get("/api/restaurants/:id/menu", async (req, res) => {
    res.json(await store.search(await owner(req), {}, req.params.id));
  });
  api.get("/api/cart", async (req, res) => {
    res.json(await store.cart(await owner(req)));
  });
  api.post("/api/cart", async (req, res) => {
    res.json(await store.cart(await owner(req), req.body ?? {}));
  });
  const orders = checkout(db);
  api.post("/api/orders/preview", async (req, res) => {
    res.json(await orders.preview(await owner(req), req.body ?? {}));
  });
  api.post("/api/orders", async (req, res) => {
    res.status(201).json(await orders.place(await owner(req), req.body));
    wakeSimulator();
  });
  const delivery = lifecycle(db);
  api.get("/api/orders/:id", async (req, res) => {
    res.json(await delivery.track(await owner(req), req.params.id));
  });
  api.post("/api/orders/:id/cancel", async (req, res) => {
    res.json(await delivery.cancel(await owner(req), req.params.id));
  });
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ShopError) {
      res.status(422).json({ error: err.message });
      return;
    }
    if (err instanceof Unauthorized)
      res.status(401).json({ error: "Invalid credentials or session" });
    else if (err instanceof ZodError || err.status === 400)
      res.status(400).json({ error: "Invalid request" });
    else if (err.status === 413) res.sendStatus(413);
    else if (err.code === "23505")
      res.status(409).json({ error: "Account already exists" });
    else res.status(500).json({ error: "Internal error" });
  };
  api.use(errors);
  return api;
}
