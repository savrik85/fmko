/**
 * Směšná nabídka (pod polovinou tržní hodnoty): hráč ji nebere vážně. Nechce kvůli ní odejít,
 * odmítnutí ho nerozhodí a sám o ní trenérovi nepíše. Jinak šlo soupeři kazit náladu nabídkami za 1 Kč.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { marketValue } from "@okresni-masina/shared";
import { createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

vi.mock("../community/notifications", () => ({ createNotification: async () => undefined }));
vi.mock("./registration-window", () => ({ registrationLockError: async () => null }));
const fx = vi.hoisted(() => ({ sendEventSms: vi.fn(async () => ({ convId: "conv", body: "", aiGenerated: false })) }));
vi.mock("../messaging/event-sms", () => ({ sendEventSms: fx.sendEventSms }));

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { computePlayerInterest, isJokeOffer, type InterestInputs } from "./player-interest";
import { createTransferOffer, rejectTransferOffer } from "../services/transfer-actions";
import { runPlayerOfferReactions } from "./player-offer-reaction";

const base: InterestInputs = {
  personality: { patriotism: 20 }, morale: 20, coachRelationship: 20, recentMinutes: 0, age: 24, overallRating: 55,
  position: "MID", currentTeamStrength: 40, offerTeamStrength: 60, offerAmount: 0,
};

describe("směšná nabídka: výpočet", () => {
  const mv = marketValue(55, 24, "MID");
  it("pod polovinou tržní hodnoty, jen trvalý přestup bez výměny", () => {
    expect(isJokeOffer(1, mv, { isLoan: false, swapCount: 0 })).toBe(true);
    expect(isJokeOffer(Math.floor(mv * 0.49), mv, { isLoan: false, swapCount: 0 })).toBe(true);
    expect(isJokeOffer(Math.ceil(mv * 0.5), mv, { isLoan: false, swapCount: 0 })).toBe(false);
    expect(isJokeOffer(1, mv, { isLoan: true, swapCount: 0 })).toBe(false);
    expect(isJokeOffer(1, mv, { isLoan: false, swapCount: 1 })).toBe(false);
  });
  it("hráč, který jinak chce pryč, na ni nikam nechce", () => {
    const serious = computePlayerInterest({ ...base, offerAmount: mv });
    expect(serious.level).toBeGreaterThanOrEqual(2);
    const joke = computePlayerInterest({ ...base, offerAmount: 1, jokeOffer: true });
    expect(joke).toMatchObject({ level: 0, joke: true });
  });
});

describe("směšná nabídka mezi lidmi", () => {
  let t: TransferTestDb;
  beforeAll(async () => { t = await createTransferTestDb(); });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => {
    vi.clearAllMocks();
    await t.reset();
    // Kupující z jiné obce, jinak by šlo o derby a hráč by k rivalovi nechtěl.
    await t.db.prepare("INSERT INTO villages (id, name, district, lat, lng) VALUES ('village-b', 'Jinov', 'Test', 49.1, 14.1)").run();
    await t.db.prepare("UPDATE teams SET village_id = 'village-b' WHERE id IN ('buyer-a', 'buyer-u21')").run();
    // Nespokojený náhradník: na slušnou nabídku by chtěl jít.
    await insertTestPlayer(t.db, { id: "bench", teamId: "seller-a", rating: 55, lifeContext: { condition: 100, morale: 20 } });
  });

  async function unrestOf(): Promise<{ morale: number; unrest: number | null }> {
    const r = await t.db.prepare(
      "SELECT json_extract(life_context, '$.morale') AS morale, json_extract(life_context, '$.transferUnrest.level') AS unrest FROM players WHERE id = 'bench'",
    ).first<{ morale: number; unrest: number | null }>();
    return { morale: r!.morale, unrest: r!.unrest };
  }

  it("nabídka za 1 Kč: zájem 0, hráč o ní nepíše a odmítnutí ho nerozhodí", async () => {
    const res = await createTransferOffer(t.env, "buyer-a", { playerId: "bench", amount: 1 });
    if (!res.ok) throw new Error(res.error);
    const row = await t.db.prepare("SELECT player_interest, player_reaction_due_at FROM transfer_offers WHERE id = ?").bind(res.offerId)
      .first<{ player_interest: number; player_reaction_due_at: string | null }>();
    expect(row).toEqual({ player_interest: 0, player_reaction_due_at: null });
    expect(await runPlayerOfferReactions(t.env, new Date(Date.now() + 6 * 3_600_000))).toEqual({ offers: 0, inquiries: 0 });

    const rej = await rejectTransferOffer(t.env, "seller-a", res.offerId);
    expect(rej.ok).toBe(true);
    expect(await unrestOf()).toEqual({ morale: 20, unrest: null });
    expect(fx.sendEventSms).not.toHaveBeenCalled();
  });

  it("slušná nabídka: hráč chce jít a po odmítnutí trucuje (beze změny)", async () => {
    const res = await createTransferOffer(t.env, "buyer-a", { playerId: "bench", amount: marketValue(55, 24, "MID") });
    if (!res.ok) throw new Error(res.error);
    const row = await t.db.prepare("SELECT player_interest FROM transfer_offers WHERE id = ?").bind(res.offerId).first<{ player_interest: number }>();
    expect(row!.player_interest).toBeGreaterThanOrEqual(2);
    expect((await rejectTransferOffer(t.env, "seller-a", res.offerId)).ok).toBe(true);
    const after = await unrestOf();
    expect(after.morale).toBeLessThan(20);
    expect(after.unrest).toBeGreaterThan(0);
  });
});
