import { test } from "node:test";
import assert from "node:assert/strict";
import { timer } from "../packages/commerce/timing.ts";
test("timings omit untrusted names and stay off by default", (t) => {
  const old = process.env.TWIGGY_TIMINGS;
  t.after(() => {
    if (old === undefined) delete process.env.TWIGGY_TIMINGS;
    else process.env.TWIGGY_TIMINGS = old;
  });
  const records: string[] = [];
  t.mock.method(console, "info", (line: string) => records.push(line));
  delete process.env.TWIGGY_TIMINGS;
  timer("db.query")();
  assert.equal(records.length, 0);
  process.env.TWIGGY_TIMINGS = "1";
  timer("mcp.client", "unsuitable label")();
  timer("mcp.server", "view_cart")();
  assert.deepEqual(Object.keys(JSON.parse(records[0])), ["operation", "ms"]);
  assert.equal(JSON.parse(records[1]).tool, "view_cart");
});
