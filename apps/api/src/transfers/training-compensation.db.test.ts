/** Výchovné: 2 % z každého dalšího prodeje odchovance jdou klubu, který ho vychoval. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetOf, createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

vi.mock("../community/notifications", () => ({ createNotification: async () => undefined }));
vi.mock("./registration-window", () => ({ registrationLockError: async () => null }));
vi.mock("./player-interest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./player-interest")>()),
  computeInterestForOffer: async () => null,
}));
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { acceptTransferOffer, createTransferOffer } from "../services/transfer-actions";

describe("výchovné za odchovance", () => {
  let t: TransferTestDb;
  beforeAll(async () => { t = await createTransferTestDb(); });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => { await t.reset(); });

  async function sell(playerId: string, buyer: string, seller: string, amount: number) {
    const offer = await createTransferOffer(t.env, buyer, { playerId, amount });
    if (!offer.ok) throw new Error(offer.error);
    const res = await acceptTransferOffer(t.env, seller, offer.offerId);
    if (!res.ok) throw new Error(res.error);
    return offer.offerId;
  }

  it("cizí klub prodává odchovance: mateřský klub dostane 2 %, prodávající je zaplatí", async () => {
    await insertTestPlayer(t.db, { id: "grad", teamId: "third-a" });
    await t.db.prepare("UPDATE players SET raised_by_team_id = 'seller-u21' WHERE id = 'grad'").run();
    const mother = await budgetOf(t.db, "seller-a");
    const seller = await budgetOf(t.db, "third-a");
    await sell("grad", "buyer-a", "third-a", 10_000);
    expect(await budgetOf(t.db, "seller-a") - mother).toBe(200);
    expect(await budgetOf(t.db, "third-a") - seller).toBe(10_000 - 200);
    const tx = await t.db.prepare("SELECT type, amount FROM transactions WHERE type LIKE 'training_compensation%' ORDER BY type").all<{ type: string; amount: number }>();
    expect(tx.results).toEqual([{ type: "training_compensation", amount: -200 }, { type: "training_compensation_income", amount: 200 }]);
  });

  it("mateřský klub prodává vlastního odchovance: nic navíc", async () => {
    await insertTestPlayer(t.db, { id: "own", teamId: "seller-a" });
    await t.db.prepare("UPDATE players SET raised_by_team_id = 'seller-a' WHERE id = 'own'").run();
    const seller = await budgetOf(t.db, "seller-a");
    await sell("own", "buyer-a", "seller-a", 10_000);
    expect(await budgetOf(t.db, "seller-a") - seller).toBe(10_000);
  });
});
