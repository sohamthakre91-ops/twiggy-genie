import type { PoolClient } from "pg";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { transaction, type DB } from "@twiggy/db";
import { lockedCart, ShopError } from "./shop.ts";

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export const previewInput = z.union([
  z.strictObject({}),
  z.strictObject({
    answer: z.literal("yes"),
    acknowledgeHighValue: z.literal(true),
  }),
]);
export const placeInput = z.strictObject({
  confirmationId: z.string().regex(/^[a-f0-9]{64}$/),
  confirmed: z.literal(true),
});

export function checkout(db: DB) {
  async function withPreview<T>(
    user: string,
    work: (client: PoolClient, snapshot: Snapshot) => Promise<T>,
  ) {
    return transaction(db, async (client) => {
      const cart = await lockedCart(client, user);
      if (!cart.items.length) throw new ShopError("Cart is empty");
      if (cart.problems.length) throw new ShopError(cart.problems[0]);
      const {
        rows: [row],
      } = await client.query(
        `SELECT c.id,p.address,p.city,p.lat,p.lng,u.is_eval FROM carts c
 JOIN profiles p USING(user_id) JOIN users u ON u.id=c.user_id
 WHERE c.user_id=$1 AND c.status='active'`,
        [user],
      );
      if (!row.address && !row.is_eval)
        throw new ShopError("Add a delivery address first");
      return work(client, {
        ...cart,
        cartId: row.id,
        delivery: {
          address: row.address,
          city: row.city,
          lat: row.lat,
          lng: row.lng,
        },
      });
    });
  }

  async function preview(user: string, body: unknown) {
    const input = previewInput.parse(body);
    return withPreview(user, async (client, s) => {
      const values = [user, s.cartId, s.revision, s, s.total];
      const high = s.total > 2000;
      if (!high && "answer" in input)
        throw new ShopError("Preview the current cart first");
      if (high && !("answer" in input)) {
        await client.query(
          `INSERT INTO confirmations(user_id,cart_id,revision,snapshot,total,warned_at)
 VALUES ($1,$2,$3,$4,$5,clock_timestamp())`,
          values,
        );
        return {
          preview: s,
          warning:
            "Above ₹2,000. Ask for a separate yes and acknowledge this amount before requesting an ID.",
        };
      }
      const token = randomBytes(32).toString("hex");
      // PostgreSQL compares JSON structurally. A changed address or price also breaks the match.
      const {
        rows: [issued],
      } = await client.query(
        high
          ? `UPDATE confirmations SET token_hash=$6,acknowledged_at=statement_timestamp(),
 issued_at=statement_timestamp(),expires_at=statement_timestamp()+interval '5 minutes'
 WHERE id=(SELECT id FROM confirmations WHERE user_id=$1 AND cart_id=$2 AND revision=$3
 AND snapshot=$4 AND total=$5 AND warned_at>statement_timestamp()-interval '5 minutes'
 ORDER BY warned_at DESC LIMIT 1) AND token_hash IS NULL RETURNING expires_at`
          : `INSERT INTO confirmations(user_id,cart_id,revision,snapshot,total,token_hash,issued_at,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,statement_timestamp(),statement_timestamp()+interval '5 minutes') RETURNING expires_at`,
        [...values, hash(token)],
      );
      if (!issued)
        throw new ShopError("Request a new high-value warning first");
      return {
        preview: s,
        confirmationId: token,
        expiresAt: issued.expires_at,
      };
    });
  }

  async function place(user: string, body: unknown) {
    const input = placeInput.parse(body);
    return withPreview(user, async (client, s) => {
      const {
        rows: [confirmation],
      } = await client.query(
        `UPDATE confirmations SET used_at=clock_timestamp()
 WHERE user_id=$1 AND cart_id=$2 AND revision=$3 AND snapshot=$4 AND token_hash=$5
 AND used_at IS NULL AND expires_at>clock_timestamp() RETURNING id`,
        [user, s.cartId, s.revision, s, hash(input.confirmationId)],
      );
      if (!confirmation)
        throw new ShopError("Invalid or expired confirmation. Preview again.");
      const {
        rows: [order],
      } = await client.query(
        `INSERT INTO orders(user_id,confirmation_id,restaurant_id,delivery_address,total,status,next_transition_at)
 VALUES($1,$2,$3,$4,$5,'PLACED',now()+interval '1 minute') RETURNING id,status,total`,
        [
          user,
          confirmation.id,
          s.items[0].restaurant_id,
          s.delivery.address ?? s.delivery.city,
          s.total,
        ],
      );
      await client.query(
        `INSERT INTO order_items(order_id,dish_id,quantity,unit_price)
 SELECT $1,* FROM unnest($2::text[],$3::int[],$4::int[])`,
        [
          order.id,
          s.items.map((d) => d.id),
          s.items.map((d) => d.quantity),
          s.items.map((d) => d.price),
        ],
      );
      await client.query(
        "UPDATE carts SET status='closed' WHERE id=$1 AND user_id=$2",
        [s.cartId, user],
      );
      return order;
    });
  }
  return { preview, place };
}

type Snapshot = Awaited<ReturnType<typeof lockedCart>> & {
  cartId: string;
  delivery: {
    address: string | null;
    city: string;
    lat: number | null;
    lng: number | null;
  };
};
