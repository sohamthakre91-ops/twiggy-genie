import { z } from "zod";
import { transaction, type DB } from "@twiggy/db";
import { ShopError } from "./shop.ts";

const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
type Status = (typeof stages)[number] | "CANCELLED";
type Order = {
  id: string;
  status: Status;
  total: number;
  restaurant_id: string;
  next_transition_at: Date | null;
};

// The database clock drives this demo. Always advance from the stored deadline,
// so a sleeping server catches up without restarting the delivery timer.
export function lifecycle(db: DB) {
  async function advance(user: string, id: string, cancel: boolean) {
    z.uuid().parse(id);
    return transaction(db, async (client) => {
      const {
        rows: [order],
      } = await client.query<Order>(
        "SELECT id,status,total,restaurant_id,next_transition_at FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE",
        [id, user],
      );
      if (!order) throw new ShopError("Order unavailable");
      const {
        rows: [{ now }],
      } = await client.query<{ now: Date }>("SELECT clock_timestamp() AS now");
      let status: Status = order.status;
      let due = order.next_transition_at;
      while (
        due &&
        due <= now &&
        status !== "CANCELLED" &&
        status !== "DELIVERED"
      ) {
        status = stages[stages.indexOf(status) + 1];
        due = status === "DELIVERED" ? null : new Date(due.getTime() + 60000);
      }
      const tooLate =
        cancel &&
        status !== "PLACED" &&
        status !== "ACCEPTED" &&
        status !== "CANCELLED";
      if (cancel && !tooLate) {
        status = "CANCELLED";
        due = null;
      }
      if (status !== order.status) {
        await client.query(
          "UPDATE orders SET status=$1,next_transition_at=$2 WHERE id=$3 AND user_id=$4",
          [status, due, id, user],
        );
      }
      return { tooLate, order: { ...order, status, next_transition_at: due } };
    });
  }
  return {
    async track(user: string, id: string) {
      return (await advance(user, id, false)).order;
    },
    async cancel(user: string, id: string) {
      const result = await advance(user, id, true);
      // Commit any elapsed transitions even when cancellation is refused.
      if (result.tooLate)
        throw new ShopError("Cannot cancel once preparation starts");
      return result.order;
    },
    async tick() {
      const { rows } = await db.query<{ id: string; user_id: string }>(
        "SELECT id,user_id FROM orders WHERE next_transition_at<=now() AND status NOT IN ('CANCELLED','DELIVERED') ORDER BY next_transition_at LIMIT 50",
      );
      for (const row of rows) await advance(row.user_id, row.id, false);
      const next = await db.query(
        "SELECT ceil(extract(epoch FROM (min(next_transition_at)-now()))*1000)::float8 AS delay FROM orders WHERE status NOT IN ('CANCELLED','DELIVERED')",
      );
      return next.rows[0].delay as number | null;
    },
  };
}
