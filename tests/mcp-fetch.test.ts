import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "../apps/web/lib/agent.ts";

test("Genie keeps the MCP GET probe local and forwards authenticated POSTs", async (t) => {
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    sent.push(method);
    if (method !== "POST") return new Response(null, { status: 405 });
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-only");
    const message = JSON.parse(String(init?.body));
    if (message.method === "notifications/initialized")
      return new Response(null, { status: 202 });
    const result = message.method === "initialize"
      ? {
          protocolVersion: message.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "mock", version: "1" },
        }
      : { content: [], structuredContent: { items: [] } };
    return Response.json({ jsonrpc: "2.0", id: message.id, result });
  });
  const session = await connect("test-only", () => {});
  try {
    assert.deepEqual(await session.call("view_cart"), { items: [] });
    assert.deepEqual(sent, ["POST", "POST", "POST"]);
  } finally {
    await session.close();
  }
});
