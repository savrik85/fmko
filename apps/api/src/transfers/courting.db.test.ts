/** Pivo pro známého z jiného klubu: kdo je na seznamu, co pozvání stojí a co udělá se zájmem. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetOf, createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

const fx = vi.hoisted(() => ({ sendEventSms: vi.fn(async () => ({ convId: "conv-mate", body: "", aiGenerated: false })) }));
vi.mock("../messaging/event-sms", () => ({ sendEventSms: fx.sendEventSms }));
vi.mock("../community/notifications", () => ({ createNotification: async () => undefined }));
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { COURTING_COST, inviteForBeer, listAcquaintances } from "./courting";
import { loadInterestInputs } from "./player-interest";

describe("pivo pro známého", () => {
  let t: TransferTestDb;
  beforeAll(async () => {
    t = await createTransferTestDb();
    await t.db.prepare("CREATE TABLE IF NOT EXISTS relationships (id TEXT PRIMARY KEY, player_a_id TEXT NOT NULL, player_b_id TEXT NOT NULL, type TEXT NOT NULL, strength INTEGER NOT NULL DEFAULT 50)").run();
    for (const col of ["phone_credit INTEGER", "phone_credit_date TEXT"]) {
      await t.db.prepare(`ALTER TABLE teams ADD COLUMN ${col}`).run();
    }
  });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => {
    vi.clearAllMocks();
    await t.reset();
    await t.db.prepare("DELETE FROM relationships").run();
    await t.db.prepare("DELETE FROM player_courting").run();
    await t.db.prepare("UPDATE teams SET phone_credit = 36, phone_credit_date = substr(game_date, 1, 10)").run();
    await insertTestPlayer(t.db, { id: "mine", teamId: "buyer-a" });
    await insertTestPlayer(t.db, { id: "friend", teamId: "seller-a" });
    await insertTestPlayer(t.db, { id: "rival", teamId: "seller-a" });
    // Vlastní hráč na hostování u prodávajícího: není „známý z jiného klubu“.
    await insertTestPlayer(t.db, { id: "loaned", teamId: "seller-a", loanFrom: "buyer-a" });
    await t.db.batch([
      t.db.prepare("INSERT INTO relationships (id, player_a_id, player_b_id, type) VALUES ('r1', 'mine', 'friend', 'drinking_buddies')"),
      t.db.prepare("INSERT INTO relationships (id, player_a_id, player_b_id, type) VALUES ('r2', 'rival', 'mine', 'rivals')"),
      t.db.prepare("INSERT INTO relationships (id, player_a_id, player_b_id, type) VALUES ('r3', 'mine', 'loaned', 'classmates')"),
    ]);
  });

  it("seznam: jen známí z cizích klubů, bez rivalů a bez vlastních hráčů na hostování", async () => {
    const list = await listAcquaintances(t.db, "buyer-a");
    expect(list.map((a) => a.playerId)).toEqual(["friend"]);
    expect(list[0]).toMatchObject({ clubName: "Prodávající", via: { playerId: "mine", tie: "kámoš od piva" }, retryInDays: null });
  });

  it("pozvání stojí 300 Kč a SMS, zvedne zájem o naši nabídku a jde jednou za 14 dní", async () => {
    const before = await budgetOf(t.db, "buyer-a");
    const res = await inviteForBeer(t.env, "buyer-a", "friend");
    expect(res).toMatchObject({ ok: true, conversationId: "conv-mate" });
    expect(before - await budgetOf(t.db, "buyer-a")).toBe(COURTING_COST);
    expect((await t.db.prepare("SELECT phone_credit FROM teams WHERE id = 'buyer-a'").first<{ phone_credit: number }>())!.phone_credit).toBe(33);
    expect(fx.sendEventSms).toHaveBeenCalledTimes(1);
    expect((await loadInterestInputs(t.db, "friend", { fromTeamId: "buyer-a", offerAmount: 10_000 }))!.courted).toBe(true);
    // Jinému klubu pivo nepomáhá.
    expect((await loadInterestInputs(t.db, "friend", { fromTeamId: "third-a", offerAmount: 10_000 }))!.courted).toBe(false);
    expect(await inviteForBeer(t.env, "buyer-a", "friend")).toMatchObject({ ok: false, status: 429, retryInDays: 14 });
  });

  it("neznámého, rivala ani vlastního hráče na hostování pozvat nejde", async () => {
    for (const id of ["rival", "loaned", "nobody"]) {
      expect(await inviteForBeer(t.env, "buyer-a", id)).toMatchObject({ ok: false, status: 404 });
    }
  });
});
