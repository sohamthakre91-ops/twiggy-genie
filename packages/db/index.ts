import pg from "pg";
import { readFile } from "node:fs/promises";
export type DB = pg.Pool;
export function database() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Missing DATABASE_URL");
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 15000,
  });
  pool.on("error", (error) => {
    // pg-cloudflare can report a second close after PostgreSQL accepts
    // Terminate. Ignore only that shutdown race, never a live pool error.
    if (pool.ending && error.message === "This socket has been closed.") return;
    console.error("Idle database connection failed");
  });
  return pool;
}
export async function transaction<T>(
  db: DB,
  work: (client: pg.PoolClient) => Promise<T>,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");
export async function setup(db: DB) {
  return transaction(db, async (client) => {
    await client.query(await read("./schema.sql"));
    // Only fixed table names enter SQL. All catalogue content travels as parameters.
    for (const table of ["restaurants", "dishes"]) {
      const json = await read("../../data/" + table + ".json");
      await client.query(
        `INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1) ON CONFLICT(id) DO NOTHING`,
        [json],
      );
      const mismatch = await client.query(
        `SELECT 1 FROM jsonb_populate_recordset(NULL::${table}, $1) src
 FULL JOIN ${table} dest USING(id) WHERE src IS DISTINCT FROM dest LIMIT 1`,
        [json],
      );
      if (mismatch.rowCount) throw new Error("Catalogue differs from source");
    }
    const {
      rows: [counts],
    } =
      await client.query(`SELECT count(*)::int restaurants, count(distinct city)::int cities,
 sum(n)::int dishes, min(n)::int smallest FROM restaurants r
 CROSS JOIN LATERAL (SELECT count(*) n FROM dishes WHERE restaurant_id=r.id) menu`);
    if (
      counts.restaurants !== 120 ||
      counts.cities !== 6 ||
      counts.dishes !== 3000 ||
      counts.smallest !== 25
    )
      throw new Error("Unexpected seed counts");
    return counts;
  });
}
