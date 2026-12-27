/** Kdo trenérovi napíše o události mezi koly: zranění z tréninku lékař, ne správce hřiště. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { sendBetweenRoundMessage } from "./between-rounds-message";

let testDb: DistrictTestDb;
let db: D1Database;
const send = (type: string | undefined) => sendBetweenRoundMessage(db, "home", {
  emoji: "🤕", title: "Zranění na tréninku", description: "Jan si natáhl sval.", category: "training",
  effect: type ? { type } : undefined,
} as Parameters<typeof sendBetweenRoundMessage>[2]);
const last = () => db.prepare(
  `SELECT c.title, c.last_message_text AS preview, m.sender_name AS sender, m.body, m.metadata
     FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.team_id = 'home' ORDER BY m.rowid DESC LIMIT 1`,
).first<Record<string, string>>();

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  await seedClub(db, { id: "home" });
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => { for (const t of ["messages", "conversations", "staff_members"]) await db.prepare(`DELETE FROM ${t}`).run(); });

describe("zpráva o události mezi koly", () => {
  it("zranění hlásí lékař ve svém vlákně", async () => {
    await db.prepare(
      `INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, gender, age, weekly_wage, signing_fee, avatar)
       VALUES ('doc', 'Prachatice', 'home', 'lekar', 'lekar', 'Eva', 'Malá', 'f', 45, 230, 900, '{}')`,
    ).run();
    await send("injury");
    expect(await last()).toEqual({
      title: "Eva Malá (lékařka)", preview: "🤕 Zranění na tréninku", sender: "Eva Malá", body: "🤕 Jan si natáhl sval.",
      metadata: '{"type":"event","category":"training"}',
    });
  });
  it("bez lékaře Zdravotník, nikdy správce hřiště", async () => {
    await send("injury");
    expect(await last()).toMatchObject({ title: "Zdravotník", sender: "Zdravotník" });
  });
  it("ostatní události píšou dál ti, co dřív", async () => {
    for (const [type, title, sender] of [
      ["budget", "Účetní klubu", "Účetní"], ["reputation", "Starosta obce", "Starosta"], ["player_leave", "Kapitán týmu", "Kapitán"],
      ["morale", "Asistent", "Asistent trenéra"], ["condition", "Masér", "Masér"], [undefined, "Vedení", "Vedení klubu"],
    ] as const) {
      await send(type);
      expect(await last()).toMatchObject({ title, sender });
    }
  });
});
