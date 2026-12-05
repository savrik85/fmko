/** Náklady a příjmy klubu za poslední čtyři týdny, ze kterých se počítá rezerva pondělní správy. */
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { weeklyFinance } from "./weekly";

let mf: Miniflare;
let db: D1Database;

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await mf.getD1Database("DB");
  await db.exec("CREATE TABLE transactions (id INTEGER PRIMARY KEY, team_id TEXT, type TEXT, amount INTEGER, game_date TEXT)");
}, 60_000);

afterAll(async () => { await mf.dispose(); });

beforeEach(async () => { await db.exec("DELETE FROM transactions"); });

/** Pondělní výplata 7 000 Kč a sponzor 8 000 Kč. Výplaty chodí ve 3 ráno, správa běží až v 7. */
async function payday(...days: string[]): Promise<void> {
  await db.batch(days.flatMap((day) => [["wage", -7000], ["sponsor_income", 8000]].map(([type, amount]) =>
    db.prepare("INSERT INTO transactions (team_id, type, amount, game_date) VALUES ('club', ?, ?, ?)").bind(type, amount, `${day}T16:00:00.000Z`))));
}

it("čtyři týdny mají čtyři výplaty, i když dnešní už přišla", async () => {
  await payday("2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30");
  expect(await weeklyFinance(db, "club", "2026-11-30T16:00:00.000Z", null)).toEqual({ running: 7000, income: 8000 });
});

it("klub, který hraje dva týdny, má průměr ze dvou výplat", async () => {
  await payday("2026-11-16", "2026-11-23", "2026-11-30");
  expect(await weeklyFinance(db, "club", "2026-11-30T16:00:00.000Z", null)).toEqual({ running: 7000, income: 8000 });
});
