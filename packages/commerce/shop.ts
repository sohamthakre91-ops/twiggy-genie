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
const canonical = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[ -]+/g, "_")
    .replace(/^(peanut|tree_nut|egg)s$/, "$1");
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
        ].map(canonical),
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
const listedAllergens = new Set([
  "peanut",
  "egg",
  "dairy",
  "gluten",
  "soy",
  "tree_nut",
  "shellfish",
]);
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
  const {
    rows: [p],
  } = await db.query<Profile>(
    "SELECT * FROM profiles WHERE user_id=$1" + (lock ? " FOR UPDATE" : ""),
    [id],
  );
  if (!p) throw new ShopError("Profile required");
  return p;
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
    const s = rules(p, f);
    const candidates = await catalogue(db, p);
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
          !violation(d, r, d.eta, s) &&
          (!f.cuisine || r.cuisine.toLowerCase() === f.cuisine) &&
          (!f.q ||
            [r.name, d.name].some((n) => n.toLowerCase().includes(f.q!))) &&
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
  return { search, cart, browse };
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
