import { env, waitUntil } from "cloudflare:workers";
import { createServer } from "node:http";
import { httpServerHandler } from "cloudflare:node";
import { database } from "@twiggy/db";
import { app } from "./index.ts";

// Worker sockets belong to a single request, never cache pools across users.
const server = createServer((req, res) => {
  const connectionString = env.HYPERDRIVE?.connectionString;
  if (!connectionString) {
    res.writeHead(503).end("Database not configured");
    return;
  }
  const pool = database(connectionString);
  waitUntil(
    new Promise((resolve) => {
      res.once("finish", resolve);
      res.once("close", resolve);
    }).then(() => pool.end()),
  );
  app(pool)(req, res);
});
server.listen(8080);
export default httpServerHandler({ port: 8080 });
