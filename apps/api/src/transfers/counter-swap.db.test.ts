/** Výměna hráčů v protinávrhu: kupující hráče přidá nebo vymění, prodávající si o ně řekne. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

vi.mock("../community/notifications", () => ({ createNotification: async () => undefined }));
vi.mock("./registration-window", () => ({ registrationLockError: async () => null }));
vi.mock("./player-interest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./player-interest")>()),
  computeInterestForOffer: async () => null,
}));
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { acceptTransferOffer, counterTransferOffer, createTransferOffer } from "../services/transfer-actions";

describe("výměna v protinávrhu", () => {
  let t: TransferTestDb;
  beforeAll(async () => { t = await createTransferTestDb(); });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => {
    await t.reset();
    await insertTestPlayer(t.db, { id: "star", teamId: "seller-a" });
    await insertTestPlayer(t.db, { id: "b1", teamId: "buyer-a" });
    await insertTestPlayer(t.db, { id: "b2", teamId: "buyer-a" });
    await insertTestPlayer(t.db, { id: "own", teamId: "seller-a" });
  });

  const swapsOf = async (offerId: string) => (await t.db.prepare("SELECT player_id FROM transfer_offer_swap_players WHERE offer_id = ? ORDER BY sort_order").bind(offerId).all<{ player_id: string }>()).results.map((r) => r.player_id);

  it("prodávající si řekne o hráče kupujícího, kupující přijme a hráč odejde k prodávajícímu", async () => {
    const offer = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 20_000 });
    if (!offer.ok) throw new Error(offer.error);
    // O vlastního hráče si říct nejde, jen o hráče kupujícího.
    expect(await counterTransferOffer(t.env, "seller-a", offer.offerId, { amount: 15_000, swapPlayerIds: ["own"] })).toMatchObject({ ok: false, status: 400 });
    expect((await counterTransferOffer(t.env, "seller-a", offer.offerId, { amount: 15_000, swapPlayerIds: ["b1"] })).ok).toBe(true);
    expect(await swapsOf(offer.offerId)).toEqual(["b1"]);
    expect((await acceptTransferOffer(t.env, "buyer-a", offer.offerId)).ok).toBe(true);
    const teams = await t.db.prepare("SELECT id, team_id FROM players WHERE id IN ('star', 'b1') ORDER BY id").all<{ id: string; team_id: string }>();
    expect(teams.results).toEqual([{ id: "b1", team_id: "seller-a" }, { id: "star", team_id: "buyer-a" }]);
  });

  it("kupující výměnu vymění, odebere, a bez výměny nula nejde", async () => {
    const offer = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 20_000 });
    if (!offer.ok) throw new Error(offer.error);
    expect((await counterTransferOffer(t.env, "seller-a", offer.offerId, { amount: 30_000 })).ok).toBe(true);
    // Hráči za hráče bez doplatku.
    expect((await counterTransferOffer(t.env, "buyer-a", offer.offerId, { amount: 0, swapPlayerIds: ["b1", "b2"] })).ok).toBe(true);
    expect(await swapsOf(offer.offerId)).toEqual(["b1", "b2"]);
    // Prodávající chce jen jednoho a peníze; protinávrh bez seznamu výměnu nemění.
    expect((await counterTransferOffer(t.env, "seller-a", offer.offerId, { amount: 10_000, swapPlayerIds: ["b2"] })).ok).toBe(true);
    expect((await counterTransferOffer(t.env, "buyer-a", offer.offerId, { amount: 8_000 })).ok).toBe(true);
    expect(await swapsOf(offer.offerId)).toEqual(["b2"]);
    // Bez výměny nula nejde.
    expect(await counterTransferOffer(t.env, "seller-a", offer.offerId, { amount: 0, swapPlayerIds: [] })).toMatchObject({ ok: false, status: 400 });
    expect(await counterTransferOffer(t.env, "seller-a", offer.offerId, { amount: 9_000, swapPlayerIds: ["b1", "b2", "own"] })).toMatchObject({ ok: false, status: 400 });
  });

  it("poznámka „bez výměny hráčů“ jen když se výměna z jednání opravdu ruší", async () => {
    const offer = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 20_000 });
    if (!offer.ok) throw new Error(offer.error);
    const lastNote = async () => (await t.db.prepare("SELECT message FROM transfer_offer_events WHERE offer_id = ? AND event_type = 'counter' ORDER BY rowid DESC LIMIT 1")
      .bind(offer.offerId).first<{ message: string | null }>())?.message ?? null;
    // Formulář posílá prázdný seznam vždycky, i když o výměně nikdo nemluvil.
    expect((await counterTransferOffer(t.env, "seller-a", offer.offerId, { amount: 30_000, swapPlayerIds: [] })).ok).toBe(true);
    expect(await lastNote()).toBeNull();
    expect((await counterTransferOffer(t.env, "buyer-a", offer.offerId, { amount: 15_000, swapPlayerIds: ["b1"] })).ok).toBe(true);
    expect((await counterTransferOffer(t.env, "seller-a", offer.offerId, { amount: 28_000, swapPlayerIds: [] })).ok).toBe(true);
    expect(await lastNote()).toBe("bez výměny hráčů");
  });
});
