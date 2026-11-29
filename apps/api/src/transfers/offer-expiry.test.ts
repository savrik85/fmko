import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";
import type { Bindings } from "../index";

const sideEffects = vi.hoisted(() => ({
  applyOfferRejectionImpact: vi.fn(async (_db: unknown, _offer: { id: string }, _trigger: string, _env: unknown) => undefined),
  sendSystemSMS: vi.fn(async (_db: unknown, _teamId: string, _role: string, _body: string) => undefined),
  createNotification: vi.fn(async (_db: unknown, _teamId: string, _type: string, _title: string, _body: string, _url?: string) => undefined),
  // Zájem hráče teď (stejný výpočet jako při propadnutí). Úroveň si nastaví každý test.
  computeInterestForOffer: vi.fn(async (_db: unknown, _playerId: string, _offer: unknown): Promise<{ level: number; score: number; factors: [] } | null> => null),
}));

vi.mock("./offer-rejection-impact", () => ({ applyOfferRejectionImpact: sideEffects.applyOfferRejectionImpact }));
vi.mock("../messaging/system-sms", () => ({ sendSystemSMS: sideEffects.sendSystemSMS }));
vi.mock("../community/notifications", () => ({ createNotification: sideEffects.createNotification }));
vi.mock("./player-interest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./player-interest")>()),
  computeInterestForOffer: sideEffects.computeInterestForOffer,
}));

import { expireIdleOffers, remindIdleOffers } from "./offer-expiry";
import { OFFER_REPLY_DAYS, offerReplyDeadline } from "./offer-deadline";

let miniflare: Miniflare;
let db: D1Database;
let env: Bindings;

const NOW = new Date("2026-10-11T10:00:00.000Z");
const PAST = "2026-10-10T09:00:00.000Z";
const FUTURE = "2026-10-12T09:00:00.000Z";

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["CACHE_KV"],
  });
  db = await miniflare.getD1Database("DB");
  const cacheKv = await miniflare.getKVNamespace("CACHE_KV") as unknown as KVNamespace;
  for (const sql of [
    "CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_team_id TEXT)",
    "CREATE TABLE players (id TEXT PRIMARY KEY, first_name TEXT NOT NULL, last_name TEXT NOT NULL)",
    `CREATE TABLE transfer_offers (
      id TEXT PRIMARY KEY, player_id TEXT NOT NULL, from_team_id TEXT NOT NULL, to_team_id TEXT NOT NULL,
      offer_amount INTEGER NOT NULL, counter_amount INTEGER, status TEXT NOT NULL, last_action_by TEXT,
      offer_type TEXT, virtual_team_data TEXT, player_interest INTEGER, expires_at TEXT NOT NULL, resolved_at TEXT)`,
    `INSERT INTO teams VALUES ('buyer', 'FK Kupec', NULL), ('seller', 'SK Prodej', NULL), ('seller-u21', 'SK Prodej U21', 'seller')`,
    `INSERT INTO players VALUES ('p1', 'Karel', 'Chtivý')`,
  ]) await db.prepare(sql).run();
  env = { DB: db, CACHE_KV: cacheKv } as unknown as Bindings;
});

afterAll(async () => {
  await miniflare.dispose();
});

beforeEach(async () => {
  sideEffects.applyOfferRejectionImpact.mockClear();
  sideEffects.sendSystemSMS.mockClear();
  sideEffects.createNotification.mockClear();
  sideEffects.computeInterestForOffer.mockReset();
  sideEffects.computeInterestForOffer.mockResolvedValue(null);
  await db.prepare("DELETE FROM transfer_offers").run();
});

async function addOffer(id: string, o: { status: string; lastActionBy: string | null; expiresAt: string; from?: string; to?: string; virtual?: string; interest?: number; counter?: number }) {
  await db.prepare(
    `INSERT INTO transfer_offers (id, player_id, from_team_id, to_team_id, offer_amount, counter_amount, status, last_action_by, offer_type, virtual_team_data, player_interest, expires_at)
     VALUES (?, 'p1', ?, ?, 10000, ?, ?, ?, 'transfer', ?, ?, ?)`,
  ).bind(id, o.from ?? "buyer", o.to ?? "seller", o.counter ?? null, o.status, o.lastActionBy, o.virtual ?? null, o.interest ?? null, o.expiresAt).run();
}

/** Hráč o přestup stojí teď tolik (0–3), ať je v nabídce uloženo cokoli. */
const interestNow = (level: number) => sideEffects.computeInterestForOffer.mockResolvedValue({ level, score: 0, factors: [] });

async function statusOf(id: string) {
  return (await db.prepare("SELECT status FROM transfer_offers WHERE id = ?").bind(id).first<{ status: string }>())?.status;
}

const impactedOffers = () => sideEffects.applyOfferRejectionImpact.mock.calls.map((call) => call[1].id);
const smsTo = (teamId: string) => sideEffects.sendSystemSMS.mock.calls.filter((call) => call[1] === teamId).map((call) => call[3]);

describe("propadnutí nabídek bez odpovědi", () => {
  it("lhůta je tři dny od tahu", () => {
    expect(OFFER_REPLY_DAYS).toBe(3);
    expect(offerReplyDeadline(NOW)).toBe("2026-10-14T10:00:00.000Z");
  });

  it("prodávající mlčí: nabídka propadne a hráč to bere jako odmítnutí", async () => {
    await addOffer("silent-seller", { status: "pending", lastActionBy: "buyer", expiresAt: PAST });
    expect(await expireIdleOffers(env, NOW)).toBe(1);
    expect(await statusOf("silent-seller")).toBe("expired");
    expect(impactedOffers()).toEqual(["silent-seller"]);
    expect(sideEffects.applyOfferRejectionImpact.mock.calls[0][2]).toBe("expire");
    expect(smsTo("seller")[0]).toContain("jsi neodpověděl");
    expect(smsTo("buyer")[0]).toContain("SK Prodej na tvou nabídku");
  });

  it("prodávající mlčí i po protinávrhu kupce", async () => {
    await addOffer("buyer-countered", { status: "countered", lastActionBy: "buyer", expiresAt: PAST });
    await expireIdleOffers(env, NOW);
    expect(await statusOf("buyer-countered")).toBe("expired");
    expect(impactedOffers()).toEqual(["buyer-countered"]);
  });

  it("kupec mlčí po protinávrhu prodávajícího: propadne bez dopadu na hráče", async () => {
    await addOffer("silent-buyer", { status: "countered", lastActionBy: "seller", expiresAt: PAST });
    await expireIdleOffers(env, NOW);
    expect(await statusOf("silent-buyer")).toBe("expired");
    expect(impactedOffers()).toEqual([]);
    expect(smsTo("buyer")[0]).toContain("Na protinabídku od SK Prodej");
  });

  it("hráč v U21: na tahu je mateřský klub", async () => {
    await addOffer("u21", { status: "pending", lastActionBy: "buyer", expiresAt: PAST, to: "seller-u21" });
    await expireIdleOffers(env, NOW);
    expect(impactedOffers()).toEqual(["u21"]);
    expect(smsTo("seller")).toHaveLength(1);
  });

  it("nabídka cizího klubu: dopad ano, cizí klub SMS nedostává", async () => {
    await addOffer("virtual", {
      status: "pending", lastActionBy: null, expiresAt: PAST, from: "virtual_ai", virtual: '{"name":"Slavoj Výšlap"}',
    });
    await expireIdleOffers(env, NOW);
    expect(impactedOffers()).toEqual(["virtual"]);
    expect(smsTo("seller")[0]).toContain("Slavoj Výšlap");
    expect(smsTo("virtual_ai")).toEqual([]);
  });

  it("nabídka ve lhůtě zůstává", async () => {
    await addOffer("fresh", { status: "pending", lastActionBy: "buyer", expiresAt: FUTURE });
    expect(await expireIdleOffers(env, NOW)).toBe(0);
    expect(await statusOf("fresh")).toBe("pending");
    expect(impactedOffers()).toEqual([]);
  });
});

describe("připomínka před koncem lhůty", () => {
  const SOON = "2026-10-12T08:00:00.000Z"; // za 22 h
  const LATER = "2026-10-13T08:00:00.000Z"; // za 46 h

  it("prodávajícímu na tahu připomene lhůtu a že to hráč vezme jako odmítnutí", async () => {
    await addOffer("remind-seller", { status: "pending", lastActionBy: "buyer", expiresAt: SOON, interest: 3 });
    interestNow(3);
    expect(await remindIdleOffers(env, NOW)).toBe(1);
    const [sms] = smsTo("seller");
    expect(sms).toContain("Na nabídku od FK Kupec na přestup Karel Chtivý máš čas do");
    expect(sms).toContain("Karel to vezme jako odmítnutí");
    expect(sideEffects.createNotification.mock.calls[0]?.[1]).toBe("seller");
    expect(sideEffects.createNotification.mock.calls[0]?.[5]).toBe("/prestupy/nabidka/remind-seller");
    expect(await statusOf("remind-seller")).toBe("pending");
  });

  it("podruhé už nepřipomíná", async () => {
    await addOffer("remind-once", { status: "pending", lastActionBy: "buyer", expiresAt: SOON });
    await remindIdleOffers(env, NOW);
    expect(await remindIdleOffers(env, NOW)).toBe(0);
    expect(smsTo("seller")).toHaveLength(1);
  });

  it("po protinávrhu prodávajícího připomene kupci", async () => {
    await addOffer("remind-buyer", { status: "countered", lastActionBy: "seller", expiresAt: SOON, interest: 3 });
    await remindIdleOffers(env, NOW);
    expect(smsTo("seller")).toEqual([]);
    expect(smsTo("buyer")[0]).toContain("Na protinabídku od SK Prodej");
    expect(smsTo("buyer")[0]).not.toContain("odmítnutí");
  });

  it("se vzdálenou lhůtou nepřipomíná", async () => {
    await addOffer("remind-later", { status: "pending", lastActionBy: "buyer", expiresAt: LATER });
    expect(await remindIdleOffers(env, NOW)).toBe(0);
  });

  it("následek podle toho, jak o přestup stojí teď, ne při vzniku nabídky", async () => {
    // Při vzniku chtěl pryč, teď už ne: propadnutí ho nenaštve, připomínka nesmí strašit.
    await addOffer("cooled-down", { status: "pending", lastActionBy: "buyer", expiresAt: SOON, interest: 3 });
    interestNow(1);
    await remindIdleOffers(env, NOW);
    expect(smsTo("seller")[0]).toMatch(/Když neodpovíš, propadne\.$/);
    expect(sideEffects.createNotification.mock.calls[0]?.[4]).not.toContain("odmítnutí");

    // Při vzniku nechtěl, teď chce: propadnutí ho naštve, připomínka to musí říct.
    sideEffects.sendSystemSMS.mockClear();
    await addOffer("warmed-up", { status: "pending", lastActionBy: "buyer", expiresAt: SOON, interest: 0 });
    interestNow(2);
    await remindIdleOffers(env, NOW);
    expect(smsTo("seller")[0]).toContain("propadne a Karel to vezme jako odmítnutí");
  });

  it("zájem počítá jako propadnutí: z aktuální částky, u cizího klubu z jeho síly a země", async () => {
    await addOffer("countered-by-buyer", { status: "countered", lastActionBy: "buyer", expiresAt: SOON, counter: 15000 });
    await addOffer("german", {
      status: "pending", lastActionBy: null, expiresAt: "2026-10-12T09:00:00.000Z", from: "virtual_ai",
      virtual: '{"name":"SV Grafenau","rating":52,"country":"DE"}',
    });
    await remindIdleOffers(env, NOW);
    expect(sideEffects.computeInterestForOffer.mock.calls.map((call) => call.slice(1))).toEqual([
      ["p1", { fromTeamId: "buyer", offerAmount: 15000, virtualRating: null, virtualCountry: null, isLoan: false, offerId: "countered-by-buyer" }],
      ["p1", { fromTeamId: "virtual_ai", offerAmount: 10000, virtualRating: 52, virtualCountry: "DE", isLoan: false, offerId: "german" }],
    ]);
  });

  it("kupci na tahu zájem hráče nepočítá, následek se ho netýká", async () => {
    await addOffer("buyer-turn", { status: "countered", lastActionBy: "seller", expiresAt: SOON });
    interestNow(3);
    await remindIdleOffers(env, NOW);
    expect(sideEffects.computeInterestForOffer).not.toHaveBeenCalled();
    expect(smsTo("buyer")[0]).not.toContain("odmítnutí");
  });
});
