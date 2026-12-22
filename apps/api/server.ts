import { database } from "@twiggy/db";
import { app } from "./index.ts";
const db = database();
const port = Number(process.env.PORT ?? 3001);
try {
  await db.query("SELECT user_id FROM profiles LIMIT 0");
  app(db).listen(port, () => console.log("Twiggy API listening on port", port));
} catch {
  console.error("Check DATABASE_URL and run npm run db:setup first");
  await db.end();
  process.exitCode = 1;
}
