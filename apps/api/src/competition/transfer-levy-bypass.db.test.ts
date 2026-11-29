/**
 * Meziligový poplatek nejde obejít (audit 2026-11-29): hráčem ze soupisky U21 prodávajícího
 * ani výměnou bez doplatku. Soutěž se bere podle áčka klubu, základ i s tržní hodnotou hráčů na výměnu.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { marketValue } from "@okresni-masina/shared";
import { budgetOf, createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

vi.mock("../community/notifications", () => ({ createNotification: async () => undefined }));
vi.mock("../transfers/registration-window", () => ({ registrationLockError: async () => null }));
vi.mock("../transfers/player-interest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../transfers/player-interest")>()),
  computeInterestForOffer: async () => null,
}));
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { acceptTransferOffer, createTransferOffer } from "../services/transfer-actions";

describe("meziligový poplatek", () => {
  let t: TransferTestDb;
  beforeAll(async () => { t = await createTransferTestDb(); });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => {
    await t.reset();
    // Kupující hraje jinou soutěž v jiném okrese.
    await t.db.prepare("UPDATE teams SET league_id = 'league-b' WHERE id = 'third-a'").run();
  });

  it("hráč ze soupisky U21 prodávajícího: platí se 20 % jako u áčka", async () => {
    await insertTestPlayer(t.db, { id: "young", teamId: "seller-u21", age: 19, rating: 45 });
    const before = await budgetOf(t.db, "third-a");
    const offer = await createTransferOffer(t.env, "third-a", { playerId: "young", amount: 10_000 });
    if (!offer.ok) throw new Error(offer.error);
    const res = await acceptTransferOffer(t.env, "seller-a", offer.offerId);
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
    expect(before - await budgetOf(t.db, "third-a")).toBe(10_000 + 2_000);
  });

  it("výměna bez doplatku: poplatek z tržní hodnoty hráče, který jde k prodávajícímu", async () => {
    await insertTestPlayer(t.db, { id: "star", teamId: "seller-a", age: 26, rating: 55 });
    await insertTestPlayer(t.db, { id: "swap", teamId: "third-a", age: 26, rating: 50, position: "DEF" });
    const before = await budgetOf(t.db, "third-a");
    const offer = await createTransferOffer(t.env, "third-a", { playerId: "star", amount: 0, offeredPlayerIds: ["swap"] });
    if (!offer.ok) throw new Error(offer.error);
    const res = await acceptTransferOffer(t.env, "seller-a", offer.offerId);
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
    expect(before - await budgetOf(t.db, "third-a")).toBe(Math.round(marketValue(50, 26, "DEF") * 0.2));
  });

  it("stejná soutěž: poplatek se neplatí ani u U21", async () => {
    await insertTestPlayer(t.db, { id: "young2", teamId: "seller-u21", age: 19, rating: 45 });
    const before = await budgetOf(t.db, "buyer-a");
    const offer = await createTransferOffer(t.env, "buyer-a", { playerId: "young2", amount: 10_000 });
    if (!offer.ok) throw new Error(offer.error);
    expect((await acceptTransferOffer(t.env, "seller-a", offer.offerId)).ok).toBe(true);
    expect(before - await budgetOf(t.db, "buyer-a")).toBe(10_000);
  });
});
