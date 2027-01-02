/**
 * Dotaz na cenu mezi lidskými kluby a reakce hráče na nabídku nad skutečnou databází (Miniflare).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

const fx = vi.hoisted(() => ({
  interest: { level: 2 as 0 | 1 | 2 | 3 },
  sendEventSms: vi.fn(async (_db: unknown, _env: unknown, _req: { scenarioId: string; fallback: readonly string[]; metadata?: Record<string, unknown> }) => ({ convId: "conv", body: "", aiGenerated: false })),
}));

vi.mock("./player-interest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./player-interest")>()),
  computeInterestForOffer: async () => ({ level: fx.interest.level, score: 50, factors: [] }),
}));
vi.mock("../community/notifications", () => ({ createNotification: async () => undefined }));
vi.mock("./registration-window", () => ({ registrationLockError: async () => null }));
vi.mock("../messaging/event-sms", () => ({ sendEventSms: fx.sendEventSms }));
// Připomínka slibu píše do konverzace hráče, kterou testovací schéma nemá; slib samotný se čte doopravdy.
vi.mock("./promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./promises")>()),
  remindTransferPromise: async () => undefined,
}));

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { createTransferOffer } from "../services/transfer-actions";
import { answerPriceInquiry, createPriceInquiry, expireInquiries, INQUIRY_DAILY_CAP, listInquiries } from "./price-inquiry";
import { runPlayerOfferReactions } from "./player-offer-reaction";

async function smsBodies(db: D1Database, teamId: string): Promise<string[]> {
  const rows = await db.prepare(
    "SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? ORDER BY m.rowid",
  ).bind(teamId).all<{ body: string }>();
  return rows.results.map((r) => r.body);
}

describe("dotaz na cenu mezi lidmi", () => {
  let t: TransferTestDb;
  beforeAll(async () => { t = await createTransferTestDb(); });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => {
    vi.clearAllMocks();
    fx.interest.level = 2;
    await t.reset();
    await insertTestPlayer(t.db, { id: "star", teamId: "seller-a", rating: 55 });
    await insertTestPlayer(t.db, { id: "youth", teamId: "seller-u21", age: 18 });
  });

  it("dotaz dojde prodávajícímu SMS a podruhé za 14 dní nejde", async () => {
    const res = await createPriceInquiry(t.env, "buyer-a", "star");
    expect(res.ok).toBe(true);
    expect((await smsBodies(t.db, "seller-a")).some((b) => b.includes("Kupující se ptá") && b.includes("Hráč star"))).toBe(true);
    const again = await createPriceInquiry(t.env, "buyer-a", "star");
    expect(again).toMatchObject({ ok: false, status: 429, retryInDays: 14 });
    // Jiný klub se zeptat smí.
    expect((await createPriceInquiry(t.env, "third-a", "star")).ok).toBe(true);
  });

  it("hráč z U21 patří mateřskému klubu, na vlastního hráče se ptát nejde", async () => {
    const res = await createPriceInquiry(t.env, "buyer-a", "youth");
    expect(res.ok).toBe(true);
    const row = await t.db.prepare("SELECT seller_team_id FROM transfer_inquiries").first<{ seller_team_id: string }>();
    expect(row?.seller_team_id).toBe("seller-a");
    expect(await createPriceInquiry(t.env, "seller-a", "star")).toMatchObject({ ok: false, status: 400 });
    expect(await createPriceInquiry(t.env, "buyer-a", "nikdo")).toMatchObject({ ok: false, status: 404 });
  });

  it("během pauzy po odmítnuté nabídce se ptát nejde (cena by byla k ničemu)", async () => {
    await t.db.prepare(
      `INSERT INTO transfer_offers (id, player_id, from_team_id, to_team_id, offer_amount, status, expires_at, last_action_by, resolved_at)
       VALUES ('old', 'star', 'buyer-a', 'seller-a', 10000, 'rejected', '2099-01-01', 'seller-a', ?)`,
    ).bind(new Date(Date.now() - 86_400_000).toISOString()).run();
    expect(await createPriceInquiry(t.env, "buyer-a", "star")).toMatchObject({ ok: false, status: 429, retryInDays: 9 });
  });

  it("denní strop dotazů", async () => {
    for (let i = 0; i < INQUIRY_DAILY_CAP; i++) {
      await insertTestPlayer(t.db, { id: `p${i}`, teamId: "seller-a" });
      expect((await createPriceInquiry(t.env, "buyer-a", `p${i}`)).ok).toBe(true);
    }
    expect(await createPriceInquiry(t.env, "buyer-a", "star")).toMatchObject({ ok: false, status: 429 });
  });

  it("denní strop řekne přesný čas a v tu chvíli další dotaz opravdu projde", async () => {
    // Nejstarší z pěti dotazů odešel v 10:20 pražského času, další po hodině.
    const first = Date.parse("2026-12-28T09:20:30.000Z");
    for (let i = 0; i < INQUIRY_DAILY_CAP; i++) {
      await insertTestPlayer(t.db, { id: `p${i}`, teamId: "seller-a" });
      expect((await createPriceInquiry(t.env, "buyer-a", `p${i}`, new Date(first + i * 3_600_000))).ok).toBe(true);
    }
    expect(await createPriceInquiry(t.env, "buyer-a", "star", new Date("2026-12-29T07:00:00.000Z"))).toMatchObject({
      ok: false, status: 429,
      error: "Za den jde poslat nejvýš 5 dotazů. Další půjde poslat za 2 h 21 min (dnes od 10:21).",
    });
    expect((await createPriceInquiry(t.env, "buyer-a", "star", new Date("2026-12-29T09:20:00.000Z"))).ok).toBe(false);
    expect((await createPriceInquiry(t.env, "buyer-a", "star", new Date("2026-12-29T09:21:00.000Z"))).ok).toBe(true);
  });

  it("odpověď s cenou: nabídka za ni zaplacená naráz projde hned, jen jednou", async () => {
    const created = await createPriceInquiry(t.env, "buyer-a", "star");
    if (!created.ok) throw new Error(created.error);
    // Kupec odpovídat nesmí, jen prodávající.
    expect(await answerPriceInquiry(t.env, "buyer-a", created.inquiryId, { answer: "price", price: 20_000 })).toMatchObject({ ok: false, status: 404 });
    expect(await answerPriceInquiry(t.env, "seller-a", created.inquiryId, { answer: "price", price: 20_050 })).toMatchObject({ ok: false, status: 400 });
    expect((await answerPriceInquiry(t.env, "seller-a", created.inquiryId, { answer: "price", price: 20_000 })).ok).toBe(true);
    expect(await answerPriceInquiry(t.env, "seller-a", created.inquiryId, { answer: "not_for_sale" })).toMatchObject({ ok: false, status: 409 });
    expect((await smsBodies(t.db, "buyer-a")).some((b) => b.includes("pustí za 20"))).toBe(true);

    // Pod cenou: běžná nabídka, čeká na prodávajícího.
    const low = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 19_000 });
    expect(low.ok).toBe(true);
    const lowRow = await t.db.prepare("SELECT status FROM transfer_offers WHERE id = ?").bind(low.ok ? low.offerId : "").first<{ status: string }>();
    expect(lowRow?.status).toBe("pending");
    await t.db.prepare("UPDATE transfer_offers SET status = 'withdrawn', resolved_at = datetime('now') WHERE id = ?").bind(low.ok ? low.offerId : "").run();

    // Za cenu: přestup proběhne bez čekání.
    const ok = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 20_000 });
    expect(ok.ok).toBe(true);
    const player = await t.db.prepare("SELECT team_id FROM players WHERE id = 'star'").first<{ team_id: string }>();
    expect(player?.team_id).toBe("buyer-a");
    const inq = await t.db.prepare("SELECT quote_offer_id FROM transfer_inquiries WHERE id = ?").bind(created.inquiryId).first<{ quote_offer_id: string }>();
    expect(inq?.quote_offer_id).toBe(ok.ok ? ok.offerId : "");
  });

  it("splátky za cenu neprojdou hned, „neprodám“ nic nezaručuje", async () => {
    const created = await createPriceInquiry(t.env, "buyer-a", "star");
    if (!created.ok) throw new Error(created.error);
    await answerPriceInquiry(t.env, "seller-a", created.inquiryId, { answer: "price", price: 20_000 });
    const res = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 20_000, upfrontPct: 50, installments: 4 });
    expect(res.ok).toBe(true);
    const row = await t.db.prepare("SELECT status FROM transfer_offers WHERE id = ?").bind(res.ok ? res.offerId : "").first<{ status: string }>();
    expect(row?.status).toBe("pending");
  });

  it("seznam: prodávající vidí čekající dotaz se zájmem hráče, kupec bez něj", async () => {
    await createPriceInquiry(t.env, "buyer-a", "star");
    const seller = await listInquiries(t.db, "seller-a");
    expect(seller.incoming).toHaveLength(1);
    expect(seller.incoming[0]).toMatchObject({ otherClub: { name: "Kupující" }, playerInterest: 2, status: "pending" });
    const buyer = await listInquiries(t.db, "buyer-a");
    expect(buyer.outgoing).toHaveLength(1);
    expect(buyer.outgoing[0].playerInterest).toBeNull();
  });

  it("vlastní dotaz ví o běžící nabídce klubu i jeho U21, o ukončené a cizí ne", async () => {
    const created = await createPriceInquiry(t.env, "buyer-a", "star");
    if (!created.ok) throw new Error(created.error);
    const activeOfferId = async () => (await listInquiries(t.db, "buyer-a")).outgoing[0].activeOfferId;
    const addOffer = (id: string, fromTeamId: string, status: string) => t.db.prepare(
      `INSERT INTO transfer_offers (id, player_id, from_team_id, to_team_id, offer_amount, status, expires_at, last_action_by)
       VALUES (?, 'star', ?, 'seller-a', 10000, ?, '2099-01-01', ?)`,
    ).bind(id, fromTeamId, status, fromTeamId).run();

    expect(await activeOfferId()).toBeNull();
    await addOffer("foreign", "third-a", "pending");
    await addOffer("closed", "buyer-a", "rejected");
    expect(await activeOfferId()).toBeNull();
    await addOffer("running", "buyer-a", "pending");
    expect(await activeOfferId()).toBe("running");
    await t.db.prepare("UPDATE transfer_offers SET status = 'countered' WHERE id = 'running'").run();
    expect(await activeOfferId()).toBe("running");
    await t.db.prepare("UPDATE transfer_offers SET from_team_id = 'buyer-u21' WHERE id = 'running'").run();
    expect(await activeOfferId()).toBe("running");
    // Prodávající odkaz na cizí nabídku z dotazu nedostane.
    expect((await listInquiries(t.db, "seller-a")).incoming[0].activeOfferId).toBeNull();
  });

  it("bez odpovědi do lhůty dotaz propadne a kupec dostane SMS", async () => {
    const created = await createPriceInquiry(t.env, "buyer-a", "star");
    if (!created.ok) throw new Error(created.error);
    await t.db.prepare("UPDATE transfer_inquiries SET expires_at = '2020-01-01T00:00:00Z'").run();
    expect(await expireInquiries(t.env)).toBe(1);
    expect(await expireInquiries(t.env)).toBe(0);
    expect((await smsBodies(t.db, "buyer-a")).some((b) => b.includes("neodpověděl"))).toBe(true);
    expect(await answerPriceInquiry(t.env, "seller-a", created.inquiryId, { answer: "not_for_sale" })).toMatchObject({ ok: false, status: 409 });
  });
});

describe("hráč sám napíše o nabídce", () => {
  let t: TransferTestDb;
  beforeAll(async () => { t = await createTransferTestDb(); });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => {
    vi.clearAllMocks();
    await t.reset();
    await insertTestPlayer(t.db, { id: "star", teamId: "seller-a" });
  });

  const later = () => new Date(Date.now() + 6 * 3_600_000);

  it("nechce odejít: napíše „odmítněte to“ a uloží se postoj zůstat", async () => {
    fx.interest.level = 0;
    const res = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 20_000 });
    if (!res.ok) throw new Error(res.error);
    // Dřív, než se dozví, nepíše.
    expect(await runPlayerOfferReactions(t.env, new Date())).toEqual({ offers: 0, inquiries: 0 });
    expect(await runPlayerOfferReactions(t.env, later())).toEqual({ offers: 1, inquiries: 0 });
    expect(fx.sendEventSms).toHaveBeenCalledTimes(1);
    const req = fx.sendEventSms.mock.calls[0][2];
    expect(req.scenarioId).toBe("offer_reaction");
    expect(req.metadata).toMatchObject({ stance: "stay", offerIds: [res.offerId] });
    expect(req.fallback[0]).toContain("Kupující");
    const lc = await t.db.prepare("SELECT json_extract(life_context, '$.offerStance.stance') AS s FROM players WHERE id = 'star'").first<{ s: string }>();
    expect(lc?.s).toBe("stay");
    // Podruhé už ne.
    expect(await runPlayerOfferReactions(t.env, later())).toEqual({ offers: 0, inquiries: 0 });
  });

  it("dvě nabídky = jedna zpráva o obou, chce jít", async () => {
    fx.interest.level = 3;
    const a = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 20_000 });
    const b = await createTransferOffer(t.env, "third-a", { playerId: "star", amount: 22_000 });
    expect(a.ok && b.ok).toBe(true);
    expect(await runPlayerOfferReactions(t.env, later())).toEqual({ offers: 1, inquiries: 0 });
    const req = fx.sendEventSms.mock.calls[0][2];
    expect(req.metadata).toMatchObject({ stance: "leave" });
    expect(req.fallback[0]).toMatch(/Kupující a Třetí klub|Třetí klub a Kupující/);
  });

  it("hráč se slibem prodeje se ozve vlastní připomínkou, reakce se nepošle", async () => {
    fx.interest.level = 3;
    await t.db.prepare(
      "INSERT INTO player_promises (id, player_id, team_id, type, status, made_at, deadline) VALUES ('pr', 'star', 'seller-a', 'transfer', 'active', datetime('now'), '2099-01-01')",
    ).run();
    const res = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 20_000 });
    expect(res.ok).toBe(true);
    expect(await runPlayerOfferReactions(t.env, later())).toEqual({ offers: 0, inquiries: 0 });
    expect(fx.sendEventSms).not.toHaveBeenCalled();
  });

  it("dotaz: chtěl jít, slyší „neprodám“, má horší náladu", async () => {
    fx.interest.level = 3;
    const created = await createPriceInquiry(t.env, "buyer-a", "star");
    if (!created.ok) throw new Error(created.error);
    await answerPriceInquiry(t.env, "seller-a", created.inquiryId, { answer: "not_for_sale" });
    // Doslechne se jen někdy: pro test ho nechat doslechnout.
    await t.db.prepare("UPDATE transfer_inquiries SET player_reaction_due_at = '2020-01-01T00:00:00Z'").run();
    expect(await runPlayerOfferReactions(t.env, new Date())).toEqual({ offers: 0, inquiries: 1 });
    expect(fx.sendEventSms.mock.calls[0][2].scenarioId).toBe("inquiry_reaction");
    const m = await t.db.prepare("SELECT json_extract(life_context, '$.morale') AS m FROM players WHERE id = 'star'").first<{ m: number }>();
    expect(m?.m).toBe(46);
  });
});
