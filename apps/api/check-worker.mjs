import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const url = new URL(process.argv[2]);
assert.ok(url.protocol === "https:" || url.hostname === "127.0.0.1");
async function request(path, options) {
  const response = await fetch(new URL(path, url), {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  assert.ok(response.ok, path + " returned " + response.status);
  return response.json();
}
assert.equal((await request("/health")).ok, true);
const { token } = await request("/api/eval/token", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    diet: "veg",
    city: "Bengaluru",
    allergens: ["peanut"],
    budget: 500,
  }),
});
assert.ok(token);
const client = new Client({ name: "twiggy-check", version: "1.0.0" });
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", url), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  const { tools } = await client.listTools();
  assert.equal(tools.length, 8);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    assert.ok(!res.isError && res.structuredContent, name + " failed");
    return res.structuredContent;
  };
  assert.equal((await call("view_cart")).total, 0);
  assert.ok(
    (
      await call("search_restaurants", {
        q: "Mysore Masala Dosa",
        maxPrice: 299,
      })
    ).results.length,
  );
  console.log("Health, eval token, 8 MCP tools, empty cart and search OK");
} finally {
  await client.close();
}
