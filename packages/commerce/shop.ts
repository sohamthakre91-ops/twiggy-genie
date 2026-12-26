import { canonical, labels } from "./allergens.ts";
import { createHash, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { transaction, type DB } from "@twiggy/db";

export class ShopError extends Error {}
const diets = ["nonveg", "eggetarian", "veg", "jain"] as const;
type Diet = (typeof diets)[number];
const limits = z.strictObject({
  diet: z.enum(diets).optional(),
  allergens: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  budget: z.int().min(0).max(2147483647).optional(),
  maxEta: z.int().positive().optional(),
});
const term = z.string().trim().min(1).max(100).toLowerCase();
export const filters = limits.extend({
  cuisine: term.optional(),
  q: term.optional(),
  veg: z.boolean().optional(),
  minRating: z.number().min(0).max(5).optional(),
  minSpice: z.int().min(0).max(5).optional(),
  maxPrice: z.int().nonnegative().optional(),
  preferredSpice: z.int().min(0).max(5).optional(),
});
const dishId = z.string().regex(/^D\d{4}$/);
export const edit = limits
  .extend({
    action: z.enum(["add", "set", "remove", "replace", "clear"]),
    dishId: dishId.optional(),
    replaceId: dishId.optional(),
    quantity: z.int().min(1).max(99).optional(),
  })
  .refine(
    (v) =>
      (v.action === "clear") === !v.dishId &&
      (v.action === "replace") === !!v.replaceId &&
      (v.action !== "set" || v.quantity !== undefined) &&
      (!["clear", "remove"].includes(v.action) || !v.quantity),
  );

type Point = { lat: number; lng: number };
type Profile = {
  diet: Diet;
  city: string;
  budget: number | null;
  allergens: string[];
  lat: number | null;
  lng: number | null;
};
type Restaurant = Point & {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
};
type Dish = {
  id: string;
  name: string;
  price: number;
  restaurant_id: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  rating: number;
};
type Restrictions = {
  request_budget: number | null;
  request_diet: Diet | null;
  request_allergens: string[] | null;
};
function rules(p: Profile, input: z.infer<typeof limits>, cart?: Restrictions) {
  const budgets = [p.budget, input.budget, cart?.request_budget].filter(
    (v) => v != null,
  );
  return {
    budget: budgets.length ? Math.min(...budgets) : null,
    diet: diets[
      Math.max(
        ...[p.diet, input.diet, cart?.request_diet].map((d) =>
          diets.indexOf(d ?? "nonveg"),
        ),
      )
    ],
    allergens: [
      ...new Set(
        [
          ...p.allergens,
          ...(input.allergens ?? []),
          ...(cart?.request_allergens ?? []),
        ].flatMap(canonical),
      ),
    ],
    maxEta: input.maxEta,
  };
}

// Great-circle distance in km at a simulated 20 km/h.
export function travelMinutes(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((a.lng - b.lng) * rad) / 2) ** 2;
  return Math.ceil(3 * 12742 * Math.asin(Math.sqrt(Math.min(1, h))));
}
const listedAllergens = new Set(labels);
function violation(
  d: Dish,
  r: Restaurant,
  eta: number,
  s: ReturnType<typeof rules>,
) {
  if (!r.is_open) return "Restaurant closed";
  if (s.allergens.some((a) => !listedAllergens.has(a)))
    return "Allergen information unavailable";
  if (d.allergens.some((a) => s.allergens.includes(a)))
    return "Allergen conflict";
  if (
    (s.diet === "jain" && !d.jain_friendly) ||
    (s.diet !== "nonveg" && d.veg_type === "nonveg") ||
    (["veg", "jain"].includes(s.diet) && d.veg_type !== "veg")
  )
    return "Diet conflict";
  if (s.budget !== null && d.price > s.budget) return "Budget exceeded";
  if (s.maxEta !== undefined && eta > s.maxEta) return "ETA exceeded";
}

type Query = Pick<DB, "query">;
async function customer(db: Query, id: string, lock = false) {
  // Read-only views need one snapshot. Writes must read sessions AFTER obtaining the profile lock.
  if (!lock) {
    const {
      rows: [p],
    } = await db.query<Profile & { extras: string[] }>(
      `SELECT p.*,ARRAY(SELECT DISTINCT unnest(chat_allergens) FROM sessions
       WHERE user_id=p.user_id AND revoked_at IS NULL AND expires_at>now()) extras
       FROM profiles p WHERE p.user_id=$1`,
      [id],
    );
    if (!p) throw new ShopError("Profile required");
    return { ...p, allergens: [...p.allergens, ...p.extras] };
  }
  const {
    rows: [p],
  } = await db.query<Profile>(
    "SELECT * FROM profiles WHERE user_id=$1 FOR UPDATE",
    [id],
  );
  if (!p) throw new ShopError("Profile required");
  const { rows } = await db.query<{ chat_allergens: string[] }>(
    "SELECT chat_allergens FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now() AND cardinality(chat_allergens)>0",
    [id],
  );
  return {
    ...p,
    allergens: [...p.allergens, ...rows.flatMap((r) => r.chat_allergens)],
  };
}
async function catalogue(db: Query, p: Profile, ids?: string[]) {
  // Calculate the fallback from all restaurants in the profile city, even on a single menu.
  const { rows } = await db.query<
    Dish & { restaurant: Restaurant; center_lat: number; center_lng: number }
  >(
    `
 WITH local AS (SELECT id,name,city,cuisine,lat,lng,is_open,rating FROM restaurants WHERE lower(city)=lower($1)),
 center AS (SELECT avg(lat) center_lat,avg(lng) center_lng FROM local)
 SELECT d.*, d.rating::float8 AS rating, row_to_json(r) restaurant,center.*
 FROM dishes d JOIN (SELECT id,name,city,cuisine,lat,lng,is_open,rating FROM restaurants) r ON r.id=d.restaurant_id CROSS JOIN center
 WHERE ($2::text[] IS NULL AND lower(r.city)=lower($1)) OR d.id=ANY($2)`,
    [p.city, ids],
  );
  return rows.map(({ center_lat, center_lng, restaurant, ...dish }) => {
    const approximate = p.lat === null || p.lng === null;
    const origin = approximate
      ? { lat: center_lat, lng: center_lng }
      : { lat: p.lat!, lng: p.lng! };
    return {
      ...dish,
      restaurant,
      approximate,
      eta: dish.prep_minutes + travelMinutes(origin, restaurant),
    };
  });
}

export function shop(db: DB) {
  async function search(user: string, body: unknown, menuId?: string) {
    const f = filters.parse(body);
    if (menuId !== undefined)
      z.string()
        .regex(/^R\d{3}$/)
        .parse(menuId);
    const p = await customer(db, user);
    const {
      rows: [active],
    } = await db.query<Restrictions & { restaurant_id: string }>(
      "SELECT restaurant_id,request_budget,request_diet,request_allergens FROM carts WHERE user_id=$1 AND status='active' AND restaurant_id IS NOT NULL",
      [user],
    );
    const s = rules(p, f, active);
    const candidates = await catalogue(db, p);
    // Prefer dish matches before ranking. Only use restaurant lookup for non-dish terms.
    const dishQuery =
      f.q &&
      (candidates.some((d) => d.name.toLowerCase().includes(f.q!)) ||
        /^(dosa|idli|biryani|paneer|noodles|chicken|rice|thali|salad|rasmalai|sambar)$/.test(
          f.q,
        ));
    const score = (d: (typeof candidates)[number]) =>
      0.35 *
        (1 -
          Math.abs(d.spice_level - (f.preferredSpice ?? d.spice_level)) / 5) +
      0.25 / (1 + d.eta / 30) +
      (0.2 * d.rating) / 5 +
      0.2 / (1 + d.price / 300);
    const matches = candidates
      .filter((d) => {
        const r = d.restaurant;
        return (
          (!menuId || r.id === menuId) &&
          (!active || active.restaurant_id === r.id) &&
          !violation(d, r, d.eta, s) &&
          (!f.cuisine || r.cuisine.toLowerCase() === f.cuisine) &&
          (!f.q || (dishQuery ? d.name : r.name).toLowerCase().includes(f.q)) &&
          (!f.veg || d.veg_type === "veg") &&
          r.rating >= (f.minRating ?? 0) &&
          d.price <= (f.maxPrice ?? Infinity) &&
          d.spice_level >= (f.minSpice ?? 0)
        );
      })
      .sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
    if (menuId) {
      const entry = candidates.find((d) => d.restaurant_id === menuId);
      if (!entry) throw new ShopError("Restaurant unavailable in your city");
      return { restaurant: entry.restaurant, dishes: matches };
    }
    if (active) return { results: matches.slice(0, 5) };
    const best = new Map<string, (typeof matches)[number]>();
    for (const d of matches)
      if (!best.has(d.restaurant_id)) best.set(d.restaurant_id, d);
    return { results: [...best.values()].slice(0, 5) };
  }

  function cart(user: string, body?: unknown) {
    return transaction(db, (client) => lockedCart(client, user, body));
  }
  async function browse(user: string, raw: unknown) {
    const input = z
      .strictObject({ city: z.string().trim().min(1).max(80).optional() })
      .parse(raw);
    const profile = await customer(db, user);
    const { rows } = await db.query<{
      id: string;
      city: string;
      price_band: number;
      open_hours: string;
    }>(
      "SELECT id,city,price_band,open_hours FROM restaurants ORDER BY city,id",
    );
    const cities = [...new Set(rows.map((r) => r.city))];
    const city = cities.find(
      (c) => c.toLowerCase() === (input.city ?? profile.city).toLowerCase(),
    );
    if (!city) throw new ShopError("Unknown city");
    const local = city.toLowerCase() === profile.city.toLowerCase();
    const [menu, active] = await Promise.all([
      catalogue(
        db,
        local ? profile : { ...profile, city, lat: null, lng: null },
      ),
      db.query<Restrictions & { restaurant_id: string; spent: number }>(
        `SELECT restaurant_id,request_budget,request_diet,request_allergens,
      (SELECT coalesce(sum(quantity*price),0)::int FROM cart_items i JOIN dishes d ON i.dish_id=d.id WHERE i.cart_id=c.id) spent
      FROM carts c WHERE user_id=$1 AND status='active'`,
        [user],
      ),
    ]);
    const current = active.rows[0];
    const limits = rules(
      profile,
      {},
      current?.restaurant_id ? current : undefined,
    );
    const restaurants = rows
      .filter((r) => r.city === city)
      .map((r) => {
        const lines = menu.filter((d) => d.restaurant_id === r.id);
        const { name, cuisine, rating, is_open } = lines[0].restaurant;
        return {
          ...r,
          name,
          cuisine,
          rating,
          is_open,
          dishes: lines
            .map(({ restaurant, ...d }) => {
              const blocked = !local
                ? "Outside delivery city"
                : (violation(d, restaurant, d.eta, limits) ??
                  (current?.restaurant_id && current.restaurant_id !== r.id
                    ? "One restaurant per cart"
                    : limits.budget !== null &&
                        d.price + (current?.spent ?? 0) > limits.budget
                      ? "Budget exceeded"
                      : null));
              return { ...d, blocked, eta: local && is_open ? d.eta : null };
            })
            .sort(
              (a, b) =>
                Number(!!a.blocked) - Number(!!b.blocked) ||
                a.price - b.price ||
                a.id.localeCompare(b.id),
            ),
        };
      });
    return { cities, city, local, restaurants };
  }
  async function memory(user: string) {
    const { rows } = await db.query<{ dish_id: string; times: number }>(
      `SELECT i.dish_id,count(*)::int times FROM order_items i JOIN orders o ON o.id=i.order_id
       WHERE o.user_id=$1 AND o.status='DELIVERED' GROUP BY i.dish_id ORDER BY times DESC,i.dish_id`,
      [user],
    );
    if (!rows.length) return { usual: [] };
    const candidates = (await browse(user, {})).restaurants.flatMap((r) =>
      r.dishes
        .filter((d) => !d.blocked)
        .map((d) => ({
          id: d.id,
          name: d.name,
          restaurant: r.name,
          price: d.price,
          allergens: d.allergens,
        })),
    );
    return {
      usual: rows
        .flatMap((row) => {
          const dish = candidates.find((d) => d.id === row.dish_id);
          return dish ? [{ ...dish, times: row.times }] : [];
        })
        .slice(0, 3),
    };
  }
  // A link grants access to a draft only. Never return private cart/profile details to guests.
  async function group(user: string, raw: unknown) {
    const invite = z.string().regex(/^[a-f0-9]{64}$/);
    const input = z
      .discriminatedUnion("op", [
        z.strictObject({ op: z.literal("create") }),
        z.strictObject({ op: z.enum(["view", "close"]), invite }),
        z.strictObject({
          op: z.literal("change"),
          invite,
          dishId,
          delta: z.union([z.literal(1), z.literal(-1)]),
        }),
        z.strictObject({
          op: z.literal("merge"),
          invite,
          revision: z.int().nonnegative(),
        }),
      ])
      .parse(raw);
    const key =
      input.op === "create" ? randomBytes(32).toString("hex") : input.invite;
    const hash = createHash("sha256").update(key).digest("hex");
    return transaction(db, async (client) => {
      if (input.op === "create") {
        await client.query(
          "DELETE FROM group_baskets WHERE host=$1 OR expires_at<=now()",
          [user],
        );
        const created = await client.query(
          `INSERT INTO group_baskets(invite_hash,host,cart_id,restaurant_id)
          SELECT $1,user_id,id,restaurant_id FROM carts WHERE user_id=$2 AND status='active' AND restaurant_id IS NOT NULL`,
          [hash, user],
        );
        if (!created.rowCount)
          throw new ShopError("Add one dish to your cart first.");
      }
      const {
        rows: [room],
      } = await client.query(
        `SELECT * FROM group_baskets WHERE invite_hash=$1 AND expires_at>now() FOR UPDATE`,
        [hash],
      );
      if (!room) throw new ShopError("This group link is closed or expired.");
      const host = room.host === user;
      const end = () =>
        client.query("DELETE FROM group_baskets WHERE invite_hash=$1", [hash]);
      if (input.op === "close" || input.op === "merge") {
        if (!host) throw new ShopError("Only the host can do that.");
        if (input.op === "close") {
          await end();
          return { closed: true };
        }
        if (input.op === "merge" && input.revision !== room.revision)
          throw new ShopError("Basket changed. Refresh and review again.");
      }
      const owner = await customer(client, room.host, true);
      const {
        rows: [cart],
      } = await client.query(
        `SELECT * FROM carts WHERE id=$1 AND status='active' AND restaurant_id=$2 FOR UPDATE`,
        [room.cart_id, room.restaurant_id],
      );
      if (!cart) throw new ShopError("Host cart changed. Start a new group.");
      const { rows: ids } = await client.query(
        "SELECT id FROM dishes WHERE restaurant_id=$1",
        [room.restaurant_id],
      );
      const dishes = await catalogue(
        client,
        owner,
        ids.map((d) => d.id),
      );
      const restaurant = dishes[0].restaurant;
      const member = host ? owner : await customer(client, user);
      const checkCity = (p: Profile) => {
        if (p.city.toLowerCase() !== restaurant.city.toLowerCase())
          throw new ShopError("Choose the same delivery city as the host.");
      };
      checkCity(owner);
      checkCity(member);
      const constraints = rules(owner, {}, cart);
      const permitted = (d: (typeof dishes)[number], p: Profile) =>
        !violation(d, restaurant, d.eta, constraints) &&
        !violation(d, restaurant, d.eta, rules(p, {}));
      const menu = dishes
        .filter((d) => permitted(d, member))
        .map(({ id, name, price, allergens, veg_type }) => ({
          id,
          name,
          price,
          allergens,
          veg_type,
        }))
        .sort((a, b) => a.price - b.price);
      if (input.op === "change") {
        if (input.delta === 1) {
          if (!menu.some((d) => d.id === input.dishId))
            throw new ShopError("Dish unavailable for this group.");
          const added = await client.query(
            `INSERT INTO group_choices VALUES($1,$2,$3,1) ON CONFLICT(invite_hash,member,dish_id)
            DO UPDATE SET quantity=group_choices.quantity+1 WHERE group_choices.quantity<10`,
            [hash, user, input.dishId],
          );
          if (!added.rowCount)
            throw new ShopError("Maximum 10 portions per person per dish.");
        } else {
          const removed = await client.query(
            "DELETE FROM group_choices WHERE invite_hash=$1 AND member=$2 AND dish_id=$3 AND quantity=1",
            [hash, user, input.dishId],
          );
          if (!removed.rowCount)
            await client.query(
              "UPDATE group_choices SET quantity=quantity-1 WHERE invite_hash=$1 AND member=$2 AND dish_id=$3",
              [hash, user, input.dishId],
            );
        }
        await client.query(
          "UPDATE group_baskets SET revision=revision+1 WHERE invite_hash=$1",
          [hash],
        );
        room.revision++;
      }
      const { rows } = await client.query(
        `SELECT g.member,g.quantity,d.id,d.name,d.price FROM group_choices g JOIN dishes d ON g.dish_id=d.id WHERE invite_hash=$1 ORDER BY d.id`,
        [hash],
      );
      const total = rows.reduce((n, r) => n + r.price * r.quantity, 0);
      const items = rows.map(({ member: who, ...r }) => ({
        ...r,
        mine: who === user,
      }));
      if (
        input.op === "merge" ||
        (input.op === "change" && input.delta === 1)
      ) {
        const current = await lockedCart(client, room.host);
        if (
          current.problems.length ||
          (current.remaining !== null && total > current.remaining)
        )
          throw new ShopError("Check host cart or remaining budget.");
        if (rows.length > 30) throw new ShopError("Group basket is full.");
        const mine = rows
          .filter((r) => r.member === user)
          .reduce((n, r) => n + r.price * r.quantity, 0);
        if (member.budget !== null && mine > member.budget)
          throw new ShopError("Over your budget.");
      }
      if (input.op === "merge") {
        if (!rows.length) throw new ShopError("The group basket is empty.");
        let updated;
        for (const row of rows) {
          const p = await customer(client, row.member);
          checkCity(p);
          const d = dishes.find((x) => x.id === row.id);
          if (
            !d ||
            !permitted(d, p) ||
            (p.budget !== null &&
              rows
                .filter((r) => r.member === row.member)
                .reduce((n, r) => n + r.quantity * r.price, 0) > p.budget)
          )
            throw new ShopError(
              "A guest's restrictions changed. Review the basket.",
            );
          updated = await lockedCart(client, user, {
            action: "add",
            dishId: row.id,
            quantity: row.quantity,
          });
        }
        await end();
        return { closed: true, cart: updated };
      }
      return {
        host,
        invite: key,
        restaurant: restaurant.name,
        city: restaurant.city,
        expires: room.expires_at,
        revision: room.revision,
        menu,
        items,
        total,
      };
    });
  }
  return { search, cart, browse, memory, group };
}

// Caller holds the transaction until all edits or checkout writes finish.
export async function lockedCart(
  client: PoolClient,
  user: string,
  body?: unknown,
) {
  const change = body === undefined ? undefined : edit.parse(body);

  // Lock even when the first cart has not been created yet.
  const p = await customer(client, user, true);
  const {
    rows: [active],
  } = await client.query<Restrictions & { id: string; revision: string }>(
    "SELECT * FROM carts WHERE user_id=$1 AND status='active' FOR UPDATE",
    [user],
  );
  const lines = new Map<string, number>();
  if (active) {
    const { rows } = await client.query(
      "SELECT dish_id,quantity FROM cart_items WHERE cart_id=$1",
      [active.id],
    );
    for (const row of rows) lines.set(row.dish_id, row.quantity);
  }
  if (change) {
    const { action, dishId: id, quantity, replaceId } = change;
    if (action === "clear") lines.clear();
    else if (id) {
      const old = lines.get(id);
      if (action !== "add" && !old) throw new ShopError("Item missing");
      if (action === "remove") lines.delete(id);
      if (action === "add") lines.set(id, (old ?? 0) + (quantity ?? 1));
      if (action === "set") lines.set(id, quantity!);
      if (action === "replace" && replaceId) {
        lines.delete(id);
        lines.set(replaceId, (lines.get(replaceId) ?? 0) + (quantity ?? old!));
      }
    }
  }
  const s = rules(p, change ?? {}, lines.size ? active : undefined);
  const dishes = lines.size
    ? await catalogue(client, p, [...lines.keys()])
    : [];
  if (dishes.length !== lines.size) throw new ShopError("Dish missing");
  const restaurantId = dishes[0]?.restaurant_id ?? null;
  let total = 0;
  const problems = new Set<string>();
  const items = dishes
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((d) => {
      const quantity = lines.get(d.id)!;
      if (quantity > 99) throw new ShopError("Quantity exceeds 99");
      if (d.restaurant_id !== restaurantId)
        throw new ShopError("One restaurant per cart");
      if (d.restaurant.city.toLowerCase() !== p.city.toLowerCase())
        problems.add("Outside delivery city");
      const reason = violation(d, d.restaurant, d.eta, s);
      if (reason) problems.add(reason);
      total += quantity * d.price;
      return { ...d, quantity, subtotal: quantity * d.price };
    });
  if (s.budget !== null && total > s.budget) problems.add("Budget exceeded");
  let revision = active?.revision ?? "0";
  if (change) {
    if (problems.size && change.action !== "remove")
      throw new ShopError([...problems][0]);
    if (active || items.length) {
      const {
        rows: [saved],
      } = await client.query(
        `INSERT INTO carts(user_id,restaurant_id,request_budget,request_diet,request_allergens,revision)
 VALUES ($1,$2,$3,$4,$5,1) ON CONFLICT(user_id) WHERE status='active' DO UPDATE SET
 restaurant_id=$2,request_budget=$3,request_diet=$4,request_allergens=$5,revision=carts.revision+1 RETURNING id,revision`,
        [
          user,
          restaurantId,
          items.length ? s.budget : null,
          items.length ? s.diet : null,
          items.length ? s.allergens : null,
        ],
      );
      revision = saved.revision;
      await client.query("DELETE FROM cart_items WHERE cart_id=$1", [saved.id]);
      if (items.length)
        await client.query(
          "INSERT INTO cart_items SELECT $1, * FROM unnest($2::text[],$3::int[])",
          [saved.id, [...lines.keys()], [...lines.values()]],
        );
    }
  }
  return {
    items,
    total,
    revision,
    budget: s.budget,
    remaining: s.budget === null ? null : s.budget - total,
    problems: [...problems],
  };
}
