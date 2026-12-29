/**
 * Závazný nákup s pozdějším příchodem hráče: dohoda, zákazy do termínu, příchod a vrácení
 * peněz, když hráč mezitím skončí nebo zmizí.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetOf, createTransferTestDb, insertTestOffer, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

vi.mock("../transfers/attach-relations", () => ({ attachNewcomerRelations: async () => 0 }));
vi.mock("../lib/coach-relation", () => ({ initNewcomerCoachRelation: async () => undefined }));
vi.mock("../transfers/transfer-news", () => ({ createTransferNews: vi.fn(async () => undefined) }));
vi.mock("../players/squad-numbers", () => ({ ensureSquadNumbers: async () => undefined }));
vi.mock("../transfers/demands", () => ({ closeDemandsForArrival: vi.fn(async () => undefined) }));
vi.mock("../community/notifications", () => ({ createNotification: async () => undefined }));
vi.mock("../community/web-push", () => ({ sendWebPushToPlayerWatchers: async () => undefined }));
vi.mock("../transfers/player-interest", () => ({ computeInterestForOffer: async () => null }));
vi.mock("../hearsay/transfers", () => ({ recordTransferReactions: vi.fn(async () => undefined) }));

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { closeDemandsForArrival } from "./demands";
import { createTransferNews } from "./transfer-news";
import { recordTransferReactions } from "../hearsay/transfers";
import { acceptTransferOffer, counterTransferOffer, createTransferOffer, listPlayerOnMarket } from "../services/transfer-actions";
import { arrivalWindowFor, cancelDelayedDeals, completeDelayedDeals, marketArrivalWindows, processDelayedArrivals, soldPlayerError } from "./delayed-arrival";
import { createPriceInquiry } from "./price-inquiry";
import { dismissalError } from "../incidents/dismissal";
import { shiftHolidayExtras } from "../season/holiday-extras";
import { loadTransferAhead } from "../messaging/ai-player-spawn";
import { checkLoanAgreements, loanOverview, recallLoan } from "./loan-agreements";

const TODAY = "2026-10-20T16:00:00.000Z";
const SEASON_END = "2027-03-15T17:00:00.000Z";
const DAY = "2026-11-10";
const PRICE = 45_000;
const morning = (day: string) => new Date(`${day}T16:00:00.000Z`);

describe("nákup s pozdějším příchodem", () => {
  let t: TransferTestDb;

  beforeAll(async () => { t = await createTransferTestDb(); });
  afterAll(async () => { await t.dispose(); });

  beforeEach(async () => {
    await t.reset();
    vi.clearAllMocks();
    await t.db.prepare("UPDATE teams SET game_date = ?, season_start = '2026-08-01T10:00:00.000Z', season_end = ?").bind(TODAY, SEASON_END).run();
    await insertTestPlayer(t.db, { id: "star", teamId: "seller-a", age: 24 });
    await t.db.prepare("INSERT INTO player_contracts (id, player_id, team_id, season_id, joined_at, join_type, fee, is_active) VALUES ('c-home', 'star', 'seller-a', 'season', '2026-08-01T10:00:00.000Z', 'generated', 0, 1)").run();
  });

  const player = (id = "star") => t.db.prepare("SELECT team_id, loan_from_team_id, loan_until, status FROM players WHERE id = ?").bind(id)
    .first<{ team_id: string; loan_from_team_id: string | null; loan_until: string | null; status: string }>();
  const offerRow = (id: string) => t.db.prepare("SELECT status, arrival FROM transfer_offers WHERE id = ?").bind(id).first<{ status: string; arrival: string | null }>();
  const deal = () => t.db.prepare("SELECT * FROM loan_agreements WHERE player_id = 'star' ORDER BY created_at DESC LIMIT 1").first<Record<string, unknown>>();
  const contracts = () => t.db.prepare("SELECT team_id, join_type, fee, is_active, leave_type FROM player_contracts WHERE player_id = 'star' ORDER BY joined_at, id")
    .all<{ team_id: string; join_type: string; fee: number; is_active: number; leave_type: string | null }>().then((r) => r.results);
  const smsOf = (teamId: string) => t.db.prepare(
    "SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? ORDER BY m.rowid",
  ).bind(teamId).all<{ body: string }>().then((r) => r.results.map((m) => m.body.replace(/\u00a0/g, " ")));

  /** Nabídka kupce a přijetí prodávajícím. */
  async function agree(arrival: string | null, extra: { upfrontPct?: number; installments?: number; sellOnPct?: number; targetSquad?: "u21" } = {}) {
    const offer = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: PRICE, arrival, ...extra });
    if (!offer.ok) throw new Error(offer.error);
    expect(await acceptTransferOffer(t.env, "seller-a", offer.offerId)).toMatchObject({ ok: true });
    return offer.offerId;
  }

  describe("nabídka", () => {
    it("nese termín, prodávající ho má v SMS i v historii jednání", async () => {
      const res = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: PRICE, arrival: DAY });
      if (!res.ok) throw new Error(res.error);
      expect(await offerRow(res.offerId)).toEqual({ status: "pending", arrival: DAY });
      expect(await t.db.prepare("SELECT arrival FROM transfer_offer_events WHERE offer_id = ?").bind(res.offerId).first()).toEqual({ arrival: DAY });
      expect((await smsOf("seller-a")).join("\n")).toContain("45 000 Kč · hráč přijde 10. listopadu.");
    });

    it.each([
      ["dřív než za týden", { arrival: "2026-10-26" }, "Hráč může přijít nejdřív 27. října, nebo hned."],
      ["po konci sezóny", { arrival: "2027-03-20" }, "Sezóna končí 15. března. Na pozdější příchod zvol „po sezóně“."],
      ["nesmyslný den", { arrival: "2026-13-40" }, "Neplatný den příchodu hráče."],
      ["u hostování", { arrival: DAY, offerType: "loan" as const, loanDuration: 30 }, "Pozdější příchod jde domluvit jen u přestupu."],
    ])("odmítne termín %s", async (_label, extra, error) => {
      expect(await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: PRICE, ...extra })).toMatchObject({ ok: false, status: 400, error });
      expect(await t.db.prepare("SELECT COUNT(*) AS n FROM transfer_offers").first()).toEqual({ n: 0 });
    });

    it("s výměnou hráčů termín domluvit nejde", async () => {
      await insertTestPlayer(t.db, { id: "swap", teamId: "buyer-a" });
      expect(await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: PRICE, arrival: DAY, offeredPlayerIds: ["swap"] }))
        .toMatchObject({ ok: false, error: "S výměnou hráčů pozdější příchod domluvit nejde." });
    });

    it("s klubem, který nevede člověk, jde jen příchod hned", async () => {
      await t.db.prepare("UPDATE teams SET user_id = 'ai' WHERE id = 'seller-a'").run();
      expect(await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: PRICE, arrival: DAY })).toMatchObject({ ok: false, status: 400 });
      expect(await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: PRICE })).toMatchObject({ ok: true });
    });

    it("protinávrh termín změní, zruší, nebo ho nechá být", async () => {
      const res = await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: PRICE, arrival: DAY });
      if (!res.ok) throw new Error(res.error);
      expect(await counterTransferOffer(t.env, "seller-a", res.offerId, { amount: 50_000, arrival: "season" })).toEqual({ ok: true });
      expect((await offerRow(res.offerId))?.arrival).toBe("season");
      expect((await smsOf("buyer-a")).join("\n")).toContain("50 000 Kč · hráč přijde po sezóně");
      expect(await counterTransferOffer(t.env, "buyer-a", res.offerId, { amount: 48_000 })).toEqual({ ok: true });
      expect((await offerRow(res.offerId))?.arrival).toBe("season");
      expect(await counterTransferOffer(t.env, "seller-a", res.offerId, { amount: 48_000, arrival: null })).toEqual({ ok: true });
      expect((await offerRow(res.offerId))?.arrival).toBeNull();
    });

    it("protinávrh jen na cenu projde, i když domluvený den už je blíž než za týden; nový den tak blízko ne", async () => {
      await insertTestOffer(t.db, { id: "o", playerId: "star", from: "buyer-a", to: "seller-a", amount: PRICE, arrival: "2026-10-24" });
      expect(await counterTransferOffer(t.env, "seller-a", "o", { amount: 50_000, arrival: "2026-10-25" })).toMatchObject({ ok: false });
      expect(await counterTransferOffer(t.env, "seller-a", "o", { amount: 50_000 })).toEqual({ ok: true });
    });
  });

  describe("dohoda", () => {
    it("peníze jdou hned, hráč zůstane hrát u prodávajícího a patří kupci", async () => {
      await agree(DAY);
      expect(await budgetOf(t.db, "buyer-a")).toBe(500_000 - PRICE);
      expect(await budgetOf(t.db, "seller-a")).toBe(100_000 + PRICE);
      expect(await player()).toMatchObject({ team_id: "seller-a", loan_from_team_id: "buyer-a", loan_until: `${DAY}T12:00:00.000Z` });
      expect(await deal()).toMatchObject({
        deal_kind: "delayed_transfer", status: "active", lender_team_id: "buyer-a", borrower_team_id: "seller-a", fee: PRICE, arrives_after_season: 0,
      });
      expect(await contracts()).toEqual([{ team_id: "seller-a", join_type: "generated", fee: 0, is_active: 1, leave_type: null }]);
      expect(await t.db.prepare("SELECT arrival FROM transfer_offer_events WHERE event_type = 'accept'").first()).toEqual({ arrival: DAY });
    });

    it("oba kluby i Zpravodaj vědí, kdy hráč přijde", async () => {
      await agree(DAY);
      expect((await smsOf("buyer-a")).at(-1)).toContain("Přijde 10. listopadu");
      expect((await smsOf("seller-a")).at(-1)).toContain("do 10. listopadu");
      expect(vi.mocked(createTransferNews).mock.calls.at(-1)?.[3]).toBe("transfer_completed");
      expect(vi.mocked(createTransferNews).mock.calls.at(-1)?.[4]).toMatchObject({ arrival: DAY });
      expect(vi.mocked(closeDemandsForArrival).mock.calls.map((c) => c.slice(1))).toEqual([["star", "buyer-a"]]);
      expect(recordTransferReactions).not.toHaveBeenCalled();
    });

    it("bez termínu přestupuje hned jako dřív", async () => {
      await agree(null);
      expect(await player()).toMatchObject({ team_id: "buyer-a", loan_from_team_id: null });
      expect(await deal()).toBeNull();
    });

    it("když domluvený den při přijetí už nastal, hráč přijde hned", async () => {
      await insertTestOffer(t.db, { id: "late", playerId: "star", from: "buyer-a", to: "seller-a", amount: PRICE, arrival: "2026-10-20" });
      expect(await acceptTransferOffer(t.env, "seller-a", "late")).toMatchObject({ ok: true });
      expect(await player()).toMatchObject({ team_id: "buyer-a", loan_from_team_id: null });
    });

    it("po sezóně: den po jejím konci", async () => {
      await agree("season");
      expect(await player()).toMatchObject({ team_id: "seller-a", loan_until: "2027-03-16T12:00:00.000Z" });
      expect(await deal()).toMatchObject({ arrives_after_season: 1 });
      expect((await smsOf("seller-a")).at(-1)).toContain("do konce sezóny");
    });
  });

  describe("do termínu", () => {
    beforeEach(async () => { await agree(DAY); });

    it("kupec hráče nestáhne a prodávající ho nikomu dalšímu neprodá", async () => {
      expect(await recallLoan(t.db, "buyer-a", "star")).toMatchObject({ ok: false, status: 409 });
      expect(await listPlayerOnMarket(t.env, "seller-a", "star", 90_000)).toMatchObject({ ok: false, status: 400 });
      const third = await createTransferOffer(t.env, "third-a", { playerId: "star", amount: 90_000 });
      expect(third).toMatchObject({ ok: false, status: 400, error: "Hráč je už prodaný do klubu Kupující, odejde 10. listopadu." });
      expect(await createTransferOffer(t.env, "seller-a", { playerId: "star", amount: 90_000 })).toMatchObject({ ok: false, error: "Hráč je už prodaný do klubu Kupující, odejde 10. listopadu." });
      expect(await createTransferOffer(t.env, "buyer-a", { playerId: "star", amount: 90_000 })).toMatchObject({ ok: false, error: "Hráč je už tvůj, přijde 10. listopadu." });
      expect(await player()).toMatchObject({ team_id: "seller-a", loan_from_team_id: "buyer-a" });
    });

    it("mezi hostováními se neukazuje a kontrola hostování ho nechá být", async () => {
      expect(await loanOverview(t.db, "buyer-a")).toEqual({ lent: [], borrowed: [] });
      expect(await loanOverview(t.db, "seller-a")).toEqual({ lent: [], borrowed: [] });
      await checkLoanAgreements(t.db);
      expect(await deal()).toMatchObject({ status: "active" });
    });
  });

  describe("zákazy a přehledy do termínu", () => {
    it("vyhodit po průšvihu nejde prodaný ani hostující hráč, vlastní ano", async () => {
      expect(await dismissalError(t.db, "star", "Petr Test")).toBeNull();
      await agree(DAY);
      expect(await dismissalError(t.db, "star", "Petr Test")).toContain("už patří klubu");
      await insertTestPlayer(t.db, { id: "guest", teamId: "seller-a" });
      await t.db.prepare("UPDATE players SET loan_from_team_id = 'third-a', loan_until = '2026-12-01T12:00:00.000Z' WHERE id = 'guest'").run();
      expect(await dismissalError(t.db, "guest", "Jan Host")).toContain("je tu na hostování");
    });

    it("hláška mluví jinak s kupcem a jinak s ostatními", async () => {
      await agree(DAY);
      expect(await soldPlayerError(t.db, "star", "buyer-a")).toBe("Hráč je už tvůj, přijde 10. listopadu.");
      expect(await soldPlayerError(t.db, "star", "third-a")).toMatch(/^Hráč je už prodaný do klubu .+, odejde 10\. listopadu\.$/);
      expect(await soldPlayerError(t.db, "star")).toMatch(/^Hráč je už prodaný/);
    });

    it("když se dohodu nepodaří načíst, zákaz se nepřeskočí a akce spadne", async () => {
      await agree(DAY);
      const db = {
        prepare: (sql: string) => {
          if (!sql.includes("FROM loan_agreements")) return t.db.prepare(sql);
          return { bind: () => ({ first: async () => { throw new Error("D1_ERROR"); } }) };
        },
      } as unknown as typeof t.db;
      await expect(soldPlayerError(db, "star", "seller-a")).rejects.toThrow("D1_ERROR");
      await expect(dismissalError(db, "star", "Petr Test")).rejects.toThrow("D1_ERROR");
      expect(await loadTransferAhead(db, "star", "seller-a")).toBeUndefined();
    });

    it("na cenu prodaného hráče se nikdo neptá", async () => {
      await agree(DAY);
      const res = await createPriceInquiry(t.env, "third-a", "star");
      expect(res).toMatchObject({ ok: false });
      expect((res as { error: string }).error).toContain("Hráč je už prodaný");
    });

    it("posun hostování ze svátků domluvený den příchodu nechá být", async () => {
      await t.db.prepare("CREATE TABLE IF NOT EXISTS cup_matches (id TEXT PRIMARY KEY, status TEXT, scheduled_at TEXT)").run();
      await agree("2026-12-29");
      expect((await shiftHolidayExtras(t.db, { from: "2026-12-27", dryRun: false })).loans).toEqual([]);
      expect((await player())?.loan_until).toBe("2026-12-29T12:00:00.000Z");
    });

    it("hráč ve zprávách ví, kdo ho koupil a kdy odejde", async () => {
      expect(await loadTransferAhead(t.db, "star", "seller-a")).toBeUndefined();
      await agree("season");
      expect(await loadTransferAhead(t.db, "star", "buyer-a")).toMatchObject({ kind: "bought", when: "po sezóně" });
      expect(await loadTransferAhead(t.db, "star", "seller-a")).toMatchObject({ kind: "sold", when: "po sezóně" });
      expect(await loadTransferAhead(t.db, "star", "third-a")).toBeUndefined();
    });

    it("formulář dostane rozmezí dnů, u klubu AI žádné", async () => {
      expect(await arrivalWindowFor(t.db, "seller-a", "buyer-a")).toEqual({ earliest: "2026-10-27", latest: "2027-03-15" });
      expect(await listPlayerOnMarket(t.env, "seller-a", "star", PRICE)).toMatchObject({ ok: true });
      expect((await marketArrivalWindows(t.db)).get("seller-a")).toEqual({ earliest: "2026-10-27", latest: "2027-03-15" });
      await t.db.prepare("UPDATE teams SET user_id = 'ai' WHERE id = 'seller-a'").run();
      expect(await arrivalWindowFor(t.db, "seller-a", "buyer-a")).toBeNull();
      expect((await marketArrivalWindows(t.db)).size).toBe(0);
    });
  });

  describe("příchod", () => {
    it("ráno v domluvený den se hráč přesune sám, jednou, a oba kluby dostanou SMS", async () => {
      await agree(DAY);
      expect(await processDelayedArrivals(t.env, morning("2026-11-09"))).toEqual({ arrived: 0, cancelled: 0 });
      expect((await player())?.team_id).toBe("seller-a");
      expect(await processDelayedArrivals(t.env, morning(DAY))).toEqual({ arrived: 1, cancelled: 0 });
      expect(await player()).toMatchObject({ team_id: "buyer-a", loan_from_team_id: null, loan_until: null });
      expect(await contracts()).toEqual([
        { team_id: "seller-a", join_type: "generated", fee: 0, is_active: 0, leave_type: "transfer" },
        { team_id: "buyer-a", join_type: "transfer", fee: PRICE, is_active: 1, leave_type: null },
      ]);
      expect(await deal()).toMatchObject({ status: "ended" });
      expect((await smsOf("buyer-a")).at(-1)).toContain("Hráč star");
      expect((await smsOf("seller-a")).at(-1)).toContain("Kupující");
      expect(recordTransferReactions).toHaveBeenCalledTimes(2);
      const counts = [(await smsOf("buyer-a")).length, (await smsOf("seller-a")).length];
      expect(await processDelayedArrivals(t.env, morning(DAY))).toEqual({ arrived: 0, cancelled: 0 });
      expect([(await smsOf("buyer-a")).length, (await smsOf("seller-a")).length]).toEqual(counts);
      expect(await budgetOf(t.db, "buyer-a")).toBe(500_000 - PRICE);
    });

    it("hráč poslaný mezitím do U21 prodávajícího odejde taky", async () => {
      await agree(DAY);
      await t.db.prepare("UPDATE players SET team_id = 'seller-u21', parent_club_id = 'seller-a', next_match_return = 1 WHERE id = 'star'").run();
      await processDelayedArrivals(t.env, morning(DAY));
      expect(await t.db.prepare("SELECT team_id, parent_club_id, next_match_return FROM players WHERE id = 'star'").first())
        .toEqual({ team_id: "buyer-a", parent_club_id: null, next_match_return: 0 });
    });

    it("koupený do U21, ale mezitím přerostl: přijde do áčka", async () => {
      await t.db.prepare("UPDATE players SET age = 21 WHERE id = 'star'").run();
      await agree("season", { targetSquad: "u21" });
      expect(await player()).toMatchObject({ loan_from_team_id: "buyer-u21" });
      await t.db.prepare("UPDATE players SET age = 22 WHERE id = 'star'").run();
      await processDelayedArrivals(t.env, morning("2027-03-16"));
      expect((await player())?.team_id).toBe("buyer-a");
    });

    it("procenta třetímu klubu jdou až s příchodem hráče", async () => {
      await t.db.prepare("INSERT INTO sell_on_clauses (id, offer_id, player_id, player_name, beneficiary_team_id, owner_team_id, pct) VALUES ('old', 'x', 'star', 'Jan Hráč', 'third-a', 'seller-a', 20)").run();
      await agree(DAY, { sellOnPct: 10 });
      expect(await budgetOf(t.db, "third-a")).toBe(500_000);
      await processDelayedArrivals(t.env, morning(DAY));
      expect(await budgetOf(t.db, "third-a")).toBe(500_000 + PRICE / 5);
      expect(await budgetOf(t.db, "seller-a")).toBe(100_000 + PRICE - PRICE / 5);
      expect(await t.db.prepare("SELECT beneficiary_team_id, owner_team_id, status FROM sell_on_clauses WHERE id != 'old'").first())
        .toEqual({ beneficiary_team_id: "seller-a", owner_team_id: "buyer-a", status: "active" });
    });

    it("po sezóně: termín jde s koncem sezóny a s novou sezónou přijde hned", async () => {
      await agree("season");
      await t.db.prepare("UPDATE teams SET season_end = '2027-03-29T17:00:00.000Z' WHERE id = 'seller-a'").run();
      expect(await processDelayedArrivals(t.env, morning("2027-03-16"))).toEqual({ arrived: 0, cancelled: 0 });
      expect((await player())?.loan_until).toBe("2027-03-30T12:00:00.000Z");
      expect(await deal()).toMatchObject({ until: "2027-03-30T12:00:00.000Z" });
      await t.db.prepare("UPDATE teams SET season_start = '2027-03-20T10:00:00.000Z', season_end = '2027-09-01T17:00:00.000Z' WHERE id = 'seller-a'").run();
      expect(await processDelayedArrivals(t.env, morning("2027-03-21"))).toEqual({ arrived: 1, cancelled: 0 });
      expect((await player())?.team_id).toBe("buyer-a");
    });
  });

  describe("když obchod padne", () => {
    it("hráč skončil s fotbalem: kupci se vrátí celá cena a hráč zůstane v evidenci prodávajícího", async () => {
      await agree(DAY, { sellOnPct: 10 });
      await t.db.prepare("UPDATE players SET status = 'quit' WHERE id = 'star'").run();
      expect(await processDelayedArrivals(t.env, morning("2026-10-25"))).toEqual({ arrived: 0, cancelled: 1 });
      expect(await budgetOf(t.db, "buyer-a")).toBe(500_000);
      expect(await budgetOf(t.db, "seller-a")).toBe(100_000);
      expect(await player()).toEqual({ team_id: "seller-a", loan_from_team_id: null, loan_until: null, status: "quit" });
      expect(await deal()).toMatchObject({ status: "recalled" });
      expect(await t.db.prepare("SELECT status FROM sell_on_clauses").first()).toEqual({ status: "lapsed" });
      const txs = await t.db.prepare("SELECT team_id, type, amount, balance_after FROM transactions WHERE type LIKE 'transfer_refund%' ORDER BY amount").all();
      expect(txs.results).toEqual([
        { team_id: "seller-a", type: "transfer_refund", amount: -PRICE, balance_after: 100_000 },
        { team_id: "buyer-a", type: "transfer_refund_income", amount: PRICE, balance_after: 500_000 },
      ]);
      expect((await smsOf("buyer-a")).at(-1)).toContain("45 000 Kč");
      expect((await smsOf("seller-a")).at(-1)).toContain("45 000 Kč");
      expect(await processDelayedArrivals(t.env, morning("2026-10-26"))).toEqual({ arrived: 0, cancelled: 0 });
      expect(await budgetOf(t.db, "buyer-a")).toBe(500_000);
    });

    it("na splátky: vrátí se záloha i zaplacené splátky, další se neplatí", async () => {
      await agree(DAY, { upfrontPct: 60, installments: 6 });
      const paid = 27_000 + 3_000;
      await t.db.batch([
        t.db.prepare("UPDATE transfer_installments SET installments_paid = 1, remaining = remaining - 3000"),
        t.db.prepare("UPDATE teams SET budget = budget - 3000 WHERE id = 'buyer-a'"),
        t.db.prepare("UPDATE teams SET budget = 1000 WHERE id = 'seller-a'"),
        t.db.prepare("UPDATE players SET status = 'quit' WHERE id = 'star'"),
      ]);
      await processDelayedArrivals(t.env, morning("2026-10-27"));
      expect(await budgetOf(t.db, "buyer-a")).toBe(500_000);
      // Prodávající peníze utratil: jde do minusu, kupec o ně nepřijde.
      expect(await budgetOf(t.db, "seller-a")).toBe(1_000 - paid);
      expect(await t.db.prepare("SELECT status, remaining FROM transfer_installments").first()).toEqual({ status: "settled", remaining: 0 });
    });

    it("přestup mezi soutěžemi: kupci se vrátí i poplatek", async () => {
      await t.db.prepare("UPDATE teams SET league_id = 'league-b' WHERE id = 'buyer-a'").run();
      await agree(DAY);
      expect(await budgetOf(t.db, "buyer-a")).toBe(500_000 - PRICE - PRICE / 5);
      await t.db.prepare("UPDATE players SET status = 'quit' WHERE id = 'star'").run();
      await processDelayedArrivals(t.env, morning("2026-10-25"));
      expect(await budgetOf(t.db, "buyer-a")).toBe(500_000);
    });

    it("hráč z klubu zmizel: peníze zpátky a jméno do zprávy z evidence odešlých", async () => {
      await agree(DAY);
      await t.db.batch([
        t.db.prepare("INSERT INTO departed_players (id, first_name, last_name) VALUES ('star', 'Jan', 'Utečený')"),
        t.db.prepare("DELETE FROM players WHERE id = 'star'"),
      ]);
      expect(await processDelayedArrivals(t.env, morning("2026-10-25"))).toEqual({ arrived: 0, cancelled: 1 });
      expect(await budgetOf(t.db, "buyer-a")).toBe(500_000);
      expect((await smsOf("buyer-a")).at(-1)).toContain("Jan Utečený");
    });

    it("hráč už u kupce je: dohoda se jen uzavře, peníze se nevracejí", async () => {
      await agree(DAY);
      const before = [await budgetOf(t.db, "buyer-a"), await budgetOf(t.db, "seller-a")];
      await t.db.prepare("UPDATE players SET team_id = 'buyer-a', loan_from_team_id = NULL, loan_until = NULL WHERE id = 'star'").run();
      expect(await processDelayedArrivals(t.env, morning("2026-10-25"))).toEqual({ arrived: 0, cancelled: 0 });
      expect([await budgetOf(t.db, "buyer-a"), await budgetOf(t.db, "seller-a")]).toEqual(before);
      expect(await deal()).toMatchObject({ status: "ended" });
    });

    it("klub prodávajícího převzal nový trenér: prodaný hráč odejde kupci hned", async () => {
      await agree(DAY);
      await completeDelayedDeals(t.env, "seller-a", morning("2026-10-25"));
      expect(await player()).toMatchObject({ team_id: "buyer-a", loan_from_team_id: null, loan_until: null });
      expect(await budgetOf(t.db, "buyer-a")).toBe(500_000 - PRICE);
      expect((await deal())?.status).not.toBe("active");
    });

    it("klub kupce převzal nový trenér: dohody se ruší a hráč zůstane, kde je", async () => {
      await agree(DAY);
      expect(await cancelDelayedDeals(t.env, "buyer-a", new Date(TODAY))).toBe(1);
      expect(await player()).toMatchObject({ team_id: "seller-a", loan_from_team_id: null });
      expect(await budgetOf(t.db, "seller-a")).toBe(100_000);
    });
  });
});
