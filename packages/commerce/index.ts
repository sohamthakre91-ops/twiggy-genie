import { labels } from "./allergens.ts";
import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { transaction, type DB } from "@twiggy/db";

const text = z.string().trim().min(1).max(300);
const profile = z
  .strictObject({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
    city: text,
    allergens: z.array(text.toLowerCase()).max(50),
    budget: z.int().min(0).max(2147483647).nullish(),
    address: text.nullish(),
    lat: z.number().min(-90).max(90).nullish(),
    lng: z.number().min(-180).max(180).nullish(),
  })
  .refine((p) => (p.lat == null) === (p.lng == null));
const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(8).max(256),
});
const derive = promisify(scrypt);
const random = () => randomBytes(32).toString("hex");
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const fields = "city,diet,allergens,budget,address,lat,lng";
export class Unauthorized extends Error {}
export function accounts(db: DB) {
  async function issue(
    login?: { email: string; passwordHash: string },
    initial?: z.infer<typeof profile>,
    existingId?: string,
  ) {
    return transaction(db, async (client) => {
      const userId =
        existingId ??
        (
          await client.query(
            "INSERT INTO users(email,password_hash,is_eval) VALUES ($1,$2,$3) RETURNING id",
            [login?.email, login?.passwordHash, !login],
          )
        ).rows[0].id;
      if (initial) await saveProfile(client, userId, initial);
      const token = random();
      await client.query(
        "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 day')",
        [digest(token), userId],
      );
      return { token };
    });
  }
  return {
    async signup(body: unknown) {
      const {
        email,
        password,
        profile: initial,
      } = credentials.extend({ profile }).parse(body);
      const salt = random();
      const hash = (await derive(password, salt, 64)) as Buffer;
      return issue(
        { email, passwordHash: salt + ":" + hash.toString("hex") },
        initial,
      );
    },
    async login(body: unknown) {
      const { email, password } = credentials.parse(body);
      const {
        rows: [user],
      } = await db.query(
        "SELECT id,password_hash FROM users WHERE email=$1 AND NOT is_eval",
        [email],
      );
      const [salt, expected] = (
        user?.password_hash ?? random() + ":" + random() + random()
      ).split(":");
      const actual = (await derive(password, salt, 64)) as Buffer;
      if (!timingSafeEqual(actual, Buffer.from(expected, "hex")) || !user)
        throw new Unauthorized();
      return issue(undefined, undefined, user.id);
    },
    evalToken(body: unknown) {
      return issue(undefined, profile.parse(body));
    },
    async chatSafety(header: string | undefined, body: unknown) {
      const key = header?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
      if (!key) throw new Unauthorized();
      const input = z
        .strictObject({
          op: z.enum(["remember", "reset", "logout"]),
          allergens: z
            .array(z.enum([...labels, "unknown"]))
            .max(8)
            .default([]),
          clarified: z.boolean().optional(),
        })
        .parse(body);
      return transaction(db, async (client) => {
        const hash = digest(key);
        const {
          rows: [session],
        } = await client.query(
          "SELECT user_id FROM sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()",
          [hash],
        );
        if (!session) throw new Unauthorized();
        // Serialize safety changes with cart writes and checkout on this account.
        await client.query(
          "SELECT user_id FROM profiles WHERE user_id=$1 FOR UPDATE",
          [session.user_id],
        );
        const {
          rows: [saved],
        } = await client.query(
          `UPDATE sessions SET chat_allergens=CASE WHEN $2='remember' THEN
          ARRAY(SELECT DISTINCT v FROM unnest((CASE WHEN $4 THEN array_remove(chat_allergens,'unknown') ELSE chat_allergens END) || $3::text[]) v ORDER BY v)
          ELSE '{}'::text[] END,
          revoked_at=CASE WHEN $2='logout' THEN now() ELSE revoked_at END
          WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now() RETURNING chat_allergens`,
          [
            hash,
            input.op,
            input.allergens,
            !!input.clarified && input.allergens.length > 0,
          ],
        );
        if (!saved) throw new Unauthorized();
        return { allergens: saved.chat_allergens as string[] };
      });
    },
    async authenticate(header?: string): Promise<string> {
      const token = header?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
      if (!token) throw new Unauthorized();
      const {
        rows: [session],
      } = await db.query(
        "SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at>now() AND revoked_at IS NULL",
        [digest(token)],
      );
      if (!session) throw new Unauthorized();
      return session.user_id;
    },
    async getProfile(id: string) {
      return (
        await db.query("SELECT " + fields + " FROM profiles WHERE user_id=$1", [
          id,
        ])
      ).rows[0];
    },
    replaceProfile(id: string, body: unknown) {
      return saveProfile(db, id, profile.parse(body));
    },
  };
}

async function saveProfile(
  db: Pick<DB, "query">,
  id: string,
  p: z.infer<typeof profile>,
) {
  const { rows } = await db.query(
    `INSERT INTO profiles(user_id,${fields}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
 ON CONFLICT(user_id) DO UPDATE SET city=excluded.city,diet=excluded.diet,allergens=excluded.allergens,
 budget=excluded.budget,address=excluded.address,lat=excluded.lat,lng=excluded.lng RETURNING ${fields}`,
    [id, p.city, p.diet, p.allergens, p.budget, p.address, p.lat, p.lng],
  );
  return rows[0];
}
export { ZodError } from "zod";
export { shop, ShopError, filters, edit } from "./shop.ts";
export { checkout, placeInput } from "./checkout.ts";
export { lifecycle } from "./lifecycle.ts";
