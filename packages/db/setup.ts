import { database, setup } from "./index.ts";
const db = database();
try {
  console.log(await setup(db));
} catch (error) {
  console.error(
    "Database setup failed. Check connection and existing schema.",
    (error as { code?: string }).code ?? "Check catalogue consistency",
  );
  process.exitCode = 1;
} finally {
  await db.end();
}
