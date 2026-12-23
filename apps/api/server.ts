import { lifecycle } from "@twiggy/commerce";
import { database } from "@twiggy/db";
import { app } from "./index.ts";
const db = database();
const port = Number(process.env.PORT ?? 3001);
try {
  await db.query("SELECT user_id FROM profiles LIMIT 0");
  const simulator = lifecycle(db);
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let again = false;
  async function run() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    clearTimeout(timer);
    let delay: number | null = 60000;
    try {
      delay = await simulator.tick();
    } catch {
      console.error("Order simulator will retry");
    }
    running = false;
    if (again) {
      delay = 0;
      again = false;
    }
    if (delay !== null) timer = setTimeout(run, Math.max(50, delay)).unref();
  }
  void run();
  app(db, run).listen(port, () =>
    console.log("Twiggy API listening on port", port),
  );
} catch {
  console.error("Check DATABASE_URL and run npm run db:setup first");
  await db.end();
  process.exitCode = 1;
}
