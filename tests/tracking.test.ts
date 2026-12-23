import { test } from "node:test";
import assert from "node:assert/strict";
import {
  secondsLeft,
  acceptUpdate,
  finished,
} from "../apps/web/lib/tracking.ts";
const placed = {
  id: "a",
  status: "PLACED",
  total: 300,
  next_transition_at: new Date(60000).toISOString(),
};
test("countdown follows database transition deadlines and stops at terminal states", () => {
  assert.equal(secondsLeft(placed, 0), 240);
  assert.equal(
    secondsLeft({ ...placed, status: "OUT_FOR_DELIVERY" }, 1000),
    59,
  );
  for (const status of ["CANCELLED", "DELIVERED"]) {
    assert.ok(finished(status));
    assert.equal(secondsLeft({ ...placed, status }, 0), null);
    assert.equal(acceptUpdate({ ...placed, status }, placed)?.status, status);
  }
});
test("tracking ignores stale and unrelated messages", () => {
  const next = { ...placed, status: "ACCEPTED" };
  assert.equal(acceptUpdate(placed, next), next);
  assert.equal(acceptUpdate(next, placed), next);
  assert.equal(
    acceptUpdate(next, { ...placed, id: "b", status: "DELIVERED" }),
    next,
  );
});
