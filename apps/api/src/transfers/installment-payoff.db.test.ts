/**
 * Doplacení zbytku splátek najednou: zaplatí se přesně to, co zbývá, jen z peněz, které klub má,
 * a nikdy dvakrát.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetOf, createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

vi.mock("../transfers/attach-relations", () => ({ attachNewcomerRelations: async () => 0 }));
vi.mock("../lib/coach-relation", () => ({ initNewcomerCoachRelation: async () => undefined }));
vi.mock("../transfers/transfer-news", () => ({ createTransferNews: async () => undefined }));
vi.mock("../players/squad-numbers", () => ({ ensureSquadNumbers: async () => undefined }));
vi.mock("../transfers/demands", () => ({ closeDemandsForArrival: async () => undefined }));
vi.mock("../community/notifications", () => ({ createNotification: async () => undefined }));
vi.mock("../community/web-push", () => ({ sendWebPushToPlayerWatchers: async () => undefined }));
vi.mock("../transfers/player-interest", () => ({ computeInterestForOffer: async () => null }));
vi.mock("../hearsay/transfers", () => ({ recordTransferReactions: async () => undefined }));

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { obligationsRouter } from "../routes/obligations";
import { acceptTransferOffer, createTransferOffer } from "../services/transfer-actions";
import { processDelayedArrivals } from "./delayed-arrival";
import { installmentLimitError, processTransferInstallments } from "./installments";

const REMAINING = 31_500;

describe("doplacení splátek najednou", () => {
  let t: TransferTestDb;

  beforeAll(async () => {
    t = await createTransferTestDb();
    for (const user of ["user-buyer", "user-seller"]) await t.env.SESSION_KV.put(`session:token-${user}`, JSON.stringify({ userId: user, email: `${user}@test` }));
  });
  afterAll(async () => { await t.dispose(); });

  beforeEach(async () => {
    await t.reset();
    await insertTestPlayer(t.db, { id: "star", teamId: "buyer-a" });
    await addDeal("deal");
  });

  const addDeal = (id: string, over: { seller?: string; sellerName?: string; remaining?: number; status?: string } = {}) => t.db.prepare(
    `INSERT INTO transfer_installments (id, offer_id, player_id, player_name, buyer_team_id, seller_team_id, seller_name, total_amount,
       upfront_amount, installment_amount, installments_total, installments_paid, remaining, status, created_game_date)
     VALUES (?, ?, 'star', 'Jan Novák', 'buyer-a', ?, ?, 60000, 18000, 10500, 4, 1, ?, ?, '2026-10-01')`,
  ).bind(id, `offer-${id}`, over.seller ?? "seller-a", over.sellerName ?? null, over.remaining ?? REMAINING, over.status ?? "active").run();
  const dealRow = (id = "deal") => t.db.prepare("SELECT status, remaining, closed_at FROM transfer_installments WHERE id = ?").bind(id)
    .first<{ status: string; remaining: number; closed_at: string | null }>();
  const moves = () => t.db.prepare("SELECT team_id, type, amount, balance_after, description, reference_id FROM transactions ORDER BY amount")
    .all<{ team_id: string; type: string; amount: number; balance_after: number; description: string; reference_id: string }>().then((r) => r.results);
  const smsOf = (teamId: string) => t.db.prepare("SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? ORDER BY m.rowid")
    .bind(teamId).all<{ body: string }>().then((r) => r.results.map((m) => m.body.replace(/\u00a0/g, " ")));

  async function payOff(dealId = "deal", teamId = "buyer-a", user: string | null = "user-buyer") {
    const res = await obligationsRouter.request(`/teams/${teamId}/installments/${dealId}/payoff`, {
      method: "POST", headers: user ? { Authorization: `Bearer token-${user}` } : {},
    }, t.env);
    return { status: res.status, body: await res.json() as { paid?: number; error?: string } };
  }

  it("strhne celý zbytek, prodávající ho dostane hned a dohoda končí", async () => {
    expect(await payOff()).toEqual({ status: 200, body: { paid: REMAINING } });
    expect(await dealRow()).toMatchObject({ status: "settled", remaining: 0, closed_at: expect.any(String) });
    expect(await budgetOf(t.db, "buyer-a")).toBe(500_000 - REMAINING);
    expect(await budgetOf(t.db, "seller-a")).toBe(100_000 + REMAINING);
    expect(await moves()).toEqual([
      { team_id: "buyer-a", type: "transfer_installment_settlement", amount: -REMAINING, balance_after: 500_000 - REMAINING, description: "Doplacení splátek za Jan Novák", reference_id: "inst-settle-deal" },
      { team_id: "seller-a", type: "transfer_installment_settlement_income", amount: REMAINING, balance_after: 100_000 + REMAINING, description: "Doplacení splátek za Jan Novák", reference_id: "inst-settle-deal" },
    ]);
  });

  it("prodávající se o penězích dozví, kupující žádnou SMS nedostane", async () => {
    await payOff();
    expect(await smsOf("seller-a")).toEqual(["💰 Jan Novák je doplacený. Klub Kupující poslal celý zbytek najednou: 31 500 Kč. Další splátky už nepřijdou."]);
    expect(await smsOf("buyer-a")).toEqual([]);
  });

  it("v pondělí už se nic nestrhne a místo na splátky je volné", async () => {
    await addDeal("second");
    await addDeal("third");
    expect(await installmentLimitError(t.db, "buyer-a")).toContain("nejvýš 3 hráče");
    await payOff();
    expect(await installmentLimitError(t.db, "buyer-a")).toBeNull();
    const before = await budgetOf(t.db, "buyer-a");
    expect(await processTransferInstallments(t.db, "buyer-a", "2026-10-26T16:00:00.000Z")).toBe(2);
    expect(await budgetOf(t.db, "buyer-a")).toBe(before - 2 * 10_500);
  });

  it("cizí klub z trhu ve hře není, peníze jen odejdou", async () => {
    await addDeal("market", { seller: "cpu", sellerName: "FK Horní Lhota" });
    expect(await payOff("market")).toEqual({ status: 200, body: { paid: REMAINING } });
    expect((await moves()).map((m) => [m.team_id, m.amount])).toEqual([["buyer-a", -REMAINING]]);
  });

  it("do mínusu doplatit nejde, na korunu přesně ano", async () => {
    await t.db.prepare("UPDATE teams SET budget = ? WHERE id = 'buyer-a'").bind(REMAINING - 1_200).run();
    const denied = await payOff();
    expect(denied.status).toBe(400);
    expect(denied.body.error?.replace(/\u00a0/g, " ")).toBe("Na doplacení ti chybí 1 200 Kč.");
    expect(await dealRow()).toMatchObject({ status: "active", remaining: REMAINING });
    expect(await moves()).toEqual([]);

    await t.db.prepare("UPDATE teams SET budget = ? WHERE id = 'buyer-a'").bind(REMAINING).run();
    expect((await payOff()).status).toBe(200);
    expect(await budgetOf(t.db, "buyer-a")).toBe(0);
  });

  it("dvě kliknutí naráz zaplatí jednou", async () => {
    const results = await Promise.all([payOff(), payOff(), payOff()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await moves()).toHaveLength(2);
    expect(await budgetOf(t.db, "buyer-a")).toBe(500_000 - REMAINING);
    expect(await payOff()).toEqual({ status: 409, body: { error: "Hráč Jan Novák už je doplacený." } });
  });

  it("doplatit může jen kupující", async () => {
    expect((await payOff("deal", "seller-a", "user-seller")).status).toBe(404);
    expect((await payOff("deal", "buyer-a", "user-seller")).status).toBe(403);
    expect((await payOff("deal", "buyer-a", null)).status).toBe(401);
    expect((await payOff("nope")).status).toBe(404);
    expect(await dealRow()).toMatchObject({ status: "active", remaining: REMAINING });
    expect(await moves()).toEqual([]);
  });

  it("hráč, který teprve přijde, jde doplatit taky a při zrušení se vrátí celá cena", async () => {
    await t.db.prepare("UPDATE teams SET game_date = '2026-10-20T16:00:00.000Z', season_start = '2026-08-01T10:00:00.000Z', season_end = '2027-03-15T17:00:00.000Z'").run();
    await insertTestPlayer(t.db, { id: "late", teamId: "seller-a", age: 24 });
    await t.db.prepare("DELETE FROM transfer_installments").run();
    const offer = await createTransferOffer(t.env, "buyer-a", { playerId: "late", amount: 45_000, arrival: "2026-11-10", upfrontPct: 60, installments: 6 });
    if (!offer.ok) throw new Error(offer.error);
    const start = { buyer: await budgetOf(t.db, "buyer-a"), seller: await budgetOf(t.db, "seller-a") };
    expect(await acceptTransferOffer(t.env, "seller-a", offer.offerId)).toMatchObject({ ok: true });
    const deal = await t.db.prepare("SELECT id FROM transfer_installments WHERE player_id = 'late'").first<{ id: string }>();
    expect(await payOff(deal?.id)).toEqual({ status: 200, body: { paid: 18_000 } });

    await t.db.prepare("UPDATE players SET status = 'quit' WHERE id = 'late'").run();
    expect(await processDelayedArrivals(t.env, new Date("2026-10-25T16:00:00.000Z"))).toEqual({ arrived: 0, cancelled: 1 });
    expect({ buyer: await budgetOf(t.db, "buyer-a"), seller: await budgetOf(t.db, "seller-a") }).toEqual(start);
  });
});
