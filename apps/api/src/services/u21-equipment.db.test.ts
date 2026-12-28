/**
 * Vybavení U21 na skutečné D1 (všechny migrace): co zdědí po áčku, za kolik jí klub koupí nebo
 * opraví vlastní a co z toho uvidí trenér. Ceny jsou z ceníku áčka, U21 platí polovinu.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";
import { equipmentMarketRouter } from "../routes/equipment-market";
import u21Router from "../routes/u21";
import { clearDistrictDb, createDistrictDb, seedClub, seedMatch, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { repairEquipment, setEquipmentLevel, upgradeEquipment } from "./equipment";
import { U21_GEAR, buyU21Gear, handDownGear, loadU21Gear, repairU21Gear, type U21GearItem } from "./u21-equipment";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", u21Router);
app.route("/api", equipmentMarketRouter);

let ctx: DistrictTestDb;
let db: D1Database;
let env: Bindings;
let coach: string;
let stranger: string;

/** Vybavení týmu: `{ balls: [1, 60] }` = míče úrovně 1 ve stavu 60 %. Ostatní nemá. */
async function gear(teamId: string, items: Record<string, [number, number]>): Promise<void> {
  await db.prepare("INSERT INTO equipment (id, team_id) VALUES (?, ?)").bind(`e-${teamId}`, teamId).run();
  for (const [category, [level, condition]] of Object.entries(items)) {
    await db.prepare(`UPDATE equipment SET ${category} = ?, ${category}_condition = ? WHERE team_id = ?`).bind(level, condition, teamId).run();
  }
}
const piece = async (teamId: string, category: string) => {
  const row = await db.prepare(`SELECT ${category} AS level, ${category}_condition AS condition FROM equipment WHERE team_id = ?`)
    .bind(teamId).first<{ level: number; condition: number }>();
  return row ? [row.level, row.condition] : null;
};
const budget = async (teamId = "club") => (await db.prepare("SELECT budget FROM teams WHERE id = ?").bind(teamId).first<{ budget: number }>())?.budget;
const payments = async (teamId = "club") => (await db.prepare("SELECT type, amount, description FROM transactions WHERE team_id = ? ORDER BY rowid")
  .bind(teamId).all<{ type: string; amount: number; description: string }>()).results;
const item = (items: U21GearItem[] | null, category: string) => items?.find((i) => i.category === category);
const request = async (method: string, path: string, body?: unknown, token = coach) => {
  const executionCtx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const res = await app.request(`/api/teams/${path}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}),
  }, env, executionCtx);
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  const store = new Map<string, string>();
  const kv = {
    get: async (key: string) => store.get(key) ?? null, put: async (key: string, value: string) => { store.set(key, value); },
    delete: async (key: string) => { store.delete(key); }, list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
  } as unknown as KVNamespace;
  env = { DB: db, SESSION_KV: kv, CACHE_KV: kv } as unknown as Bindings;
  coach = await createSession(kv, "u-club", "club@test.invalid", "club");
  stranger = await createSession(kv, "u-rival", "rival@test.invalid", "rival");
}, 120_000);
afterAll(async () => { await ctx.dispose(); });

// Klub, který si úroveň 2 smí koupit: reputace 45 a pět odehraných zápasů.
beforeEach(async () => {
  await db.batch([db.prepare("DELETE FROM equipment"), db.prepare("DELETE FROM equipment_listings")]);
  await clearDistrictDb(db);
  for (const id of ["club", "rival"]) await seedClub(db, { id, players: 0, budget: 60_000 });
  await db.prepare("UPDATE teams SET reputation = 45").run();
  for (const i of [1, 2, 3, 4, 5]) await seedMatch(db, { id: `m-${i}`, day: `2027-01-0${i}`, home: "club", away: "rival", leagueId: "l-Prachatice", status: "simulated" });
  await seedU21Team(db, "club");
});

describe("starý kus po áčku", () => {
  it("po nákupu lepšího ho dostane U21 ve stavu, v jakém je", async () => {
    await gear("club", { balls: [1, 60] });
    await gear("club-u21", { balls: [1, 22], jerseys: [1, 30] });
    expect(await upgradeEquipment(db, "club", "balls")).toEqual({ ok: true, cost: 15_000, newLevel: 2, handedDown: true });
    expect(await piece("club", "balls")).toEqual([2, 100]);
    expect(await piece("club-u21", "balls")).toEqual([1, 60]);
    expect(await piece("club-u21", "jerseys")).toEqual([1, 30]);
  });

  it("vyšší úroveň U21 nikdy nenahradí nižší, ani když je sešlá", async () => {
    await gear("club", { balls: [1, 60], jerseys: [1, 60] });
    await gear("club-u21", { balls: [2, 10], jerseys: [1, 80] });
    expect(await upgradeEquipment(db, "club", "balls")).toMatchObject({ ok: true, handedDown: false });
    expect(await upgradeEquipment(db, "club", "jerseys")).toMatchObject({ ok: true, handedDown: false });
    expect(await piece("club-u21", "balls")).toEqual([2, 10]);
    expect(await piece("club-u21", "jerseys")).toEqual([1, 80]);
  });

  it("věc, kterou U21 v zápase nevyužije, a první kus nic nepředají", async () => {
    await gear("club", { laundry: [1, 60] });
    await gear("club-u21", {});
    expect(await upgradeEquipment(db, "club", "laundry")).toMatchObject({ ok: true, newLevel: 2, handedDown: false });
    expect(await upgradeEquipment(db, "club", "balls")).toMatchObject({ ok: true, newLevel: 1, handedDown: false });
    expect(await piece("club-u21", "laundry")).toEqual([0, 50]);
    expect(await piece("club-u21", "balls")).toEqual([0, 50]);
  });

  it("U21 bez řádku vybavení ho dostane i se zděděným kusem", async () => {
    await gear("club", { balls: [1, 60] });
    expect(await upgradeEquipment(db, "club", "balls")).toMatchObject({ handedDown: true });
    expect(await piece("club-u21", "balls")).toEqual([1, 60]);
    expect(await piece("club-u21", "jerseys")).toEqual([0, 50]);
  });

  it("klub bez U21 nakoupí jako dřív", async () => {
    await gear("rival", { balls: [1, 60] });
    expect(await upgradeEquipment(db, "rival", "balls")).toMatchObject({ ok: true, newLevel: 2, handedDown: false });
    expect(await handDownGear(db, "rival", "balls", { level: 1, condition: 60 })).toBe(false);
  });

  it("předá se i po dárku, který jde mimo obchod", async () => {
    await gear("club", { balls: [2, 70] });
    await setEquipmentLevel(db, "club", "balls", 3);
    expect(await piece("club-u21", "balls")).toEqual([2, 70]);
  });

  it("nákup v bazaru předá totéž a odpověď to řekne", async () => {
    await gear("club", { balls: [1, 60] });
    await db.prepare(`INSERT INTO equipment_listings (id, team_id, league_id, category, level, condition_at_listing, price, expires_at, seller_name)
      VALUES ('offer', NULL, 'l-Prachatice', 'balls', 2, 80, 9000, '2099-01-01T00:00:00.000Z', 'Sokol Odjinud')`).run();
    const bought = await request("POST", "club/equipment-market/offer/buy");
    expect(bought.status).toBe(200);
    expect(bought.body).toMatchObject({ ok: true, handedDown: true });
    expect(await piece("club", "balls")).toEqual([2, 80]);
    expect(await piece("club-u21", "balls")).toEqual([1, 60]);
  });
});

describe("vlastní vybavení U21", () => {
  it("první míče stojí polovinu, platí je áčko a jsou nové", async () => {
    await gear("club-u21", {});
    expect(await buyU21Gear(db, "club", "balls", 1)).toEqual({ ok: true, cost: 1500, newLevel: 1 });
    expect(await piece("club-u21", "balls")).toEqual([1, 100]);
    expect(await budget()).toBe(58_500);
    expect(await budget("club-u21")).toBe(0);
    expect(await payments()).toEqual([{ type: "equipment_upgrade", amount: -1500, description: "Vybavení U21: Míče → úroveň 1" }]);
  });

  it("řádek vybavení, který U21 ještě nemá, nákup založí", async () => {
    expect(await buyU21Gear(db, "club", "first_aid", 1)).toMatchObject({ ok: true, cost: 750 });
    expect(await piece("club-u21", "first_aid")).toEqual([1, 100]);
    expect(await piece("club-u21", "balls")).toEqual([0, 50]);
  });

  it("odemyká se podle reputace, zápasů a sezóny áčka", async () => {
    await gear("club-u21", { balls: [1, 40] });
    await db.prepare("UPDATE teams SET reputation = CASE id WHEN 'club' THEN 39 ELSE 90 END").run();
    const locked = await buyU21Gear(db, "club", "balls", 2);
    expect(locked).toMatchObject({ ok: false, status: 400 });
    expect(await piece("club-u21", "balls")).toEqual([1, 40]);
    await db.prepare("UPDATE teams SET reputation = 40 WHERE id = 'club'").run();
    expect(await buyU21Gear(db, "club", "balls", 2)).toEqual({ ok: true, cost: 7500, newLevel: 2 });
  });

  it("bez peněz, cizí věc, nejvyšší úroveň ani klub bez U21 neprojdou a nic nestojí", async () => {
    await gear("club-u21", { jerseys: [3, 50] });
    expect(await buyU21Gear(db, "club", "laundry", 1)).toEqual({ ok: false, status: 400, error: "Tohle vybavení U21 nemá." });
    expect(await buyU21Gear(db, "club", "balls = 3, jerseys", 1)).toMatchObject({ ok: false, status: 400 });
    expect(await buyU21Gear(db, "club", "jerseys", 3)).toEqual({ ok: false, status: 400, error: "Lepší už koupit nejde." });
    expect(await buyU21Gear(db, "rival", "balls", 1)).toEqual({ ok: false, status: 404, error: "Klub nemá U21." });
    await db.prepare("UPDATE teams SET budget = 1499 WHERE id = 'club'").run();
    expect(await buyU21Gear(db, "club", "balls", 1)).toEqual({ ok: false, status: 400, error: "Nedostatek peněz" });
    expect(await piece("club-u21", "balls")).toEqual([0, 50]);
    expect(await payments()).toEqual([]);
  });

  it("dva stejné požadavky naráz zaplatí a zvednou úroveň jednou", async () => {
    await gear("club-u21", {});
    const results = await Promise.all([buyU21Gear(db, "club", "balls", 1), buyU21Gear(db, "club", "balls", 1)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await piece("club-u21", "balls")).toEqual([1, 100]);
    expect(await budget()).toBe(58_500);
  });

  it("podruhé potvrzený nákup nekoupí další úroveň za víc peněz", async () => {
    // Odpověď na první nákup se cestou ztratila, stránka pořád nabízí míče 1 za 1 500 Kč a trenér to potvrdí znovu.
    await gear("club-u21", {});
    expect(await buyU21Gear(db, "club", "balls", 1)).toMatchObject({ ok: true, cost: 1500 });
    expect(await buyU21Gear(db, "club", "balls", 1)).toEqual({ ok: false, status: 409, error: "Stav vybavení se mezitím změnil, načti stránku znovu" });
    expect(await piece("club-u21", "balls")).toEqual([1, 100]);
    expect(await budget()).toBe(58_500);
  });

  it("nabídka, kterou mezitím předběhl zděděný kus, neprojde", async () => {
    await gear("club-u21", {});
    await handDownGear(db, "club", "balls", { level: 1, condition: 60 });
    expect(await buyU21Gear(db, "club", "balls", 1)).toMatchObject({ ok: false, status: 409 });
    expect(await piece("club-u21", "balls")).toEqual([1, 60]);
    expect(await budget()).toBe(60_000);
  });

  it("oprava stojí polovinu, nad 90 % není co opravovat", async () => {
    // Míče 2 stojí nové 18 000 Kč, oprava ze 40 % áčko 1 940 Kč.
    await gear("club", { balls: [2, 40] });
    await gear("club-u21", { balls: [2, 40], jerseys: [1, 90], first_aid: [0, 30] });
    expect(await repairEquipment(db, "club", "balls")).toEqual({ ok: true, cost: 1940 });
    expect(await repairU21Gear(db, "club", "balls")).toEqual({ ok: true, cost: 970 });
    expect(await piece("club-u21", "balls")).toEqual([2, 100]);
    expect(await repairU21Gear(db, "club", "jerseys")).toEqual({ ok: false, status: 400, error: "Stav je 90 %, opravovat není co." });
    expect(await repairU21Gear(db, "club", "first_aid")).toEqual({ ok: false, status: 400, error: "Tohle U21 ještě nemá, opravovat není co." });
    expect(await repairU21Gear(db, "club", "laundry")).toMatchObject({ ok: false, status: 400 });
    expect(await repairU21Gear(db, "rival", "balls")).toMatchObject({ ok: false, status: 404 });
    expect(await budget()).toBe(60_000 - 1940 - 970);
    expect((await payments()).at(-1)).toEqual({ type: "equipment_expense", amount: -970, description: "Oprava vybavení U21: Míče (ze stavu 40 %)" });
  });

  it("různé nákupy a opravy naráz projdou, jen na kolik má klub peníze", async () => {
    await gear("club-u21", { jerseys: [2, 40], water_bottles: [2, 40] });
    const gearBefore = await loadU21Gear(db, "club");
    await db.prepare("UPDATE teams SET budget = 1600 WHERE id = 'club'").run();
    const bought = await Promise.all(["balls", "goalkeeper_gear", "sports_drinks"].map((c) => buyU21Gear(db, "club", c, 1)));
    expect(bought.filter((r) => r.ok)).toEqual([{ ok: true, cost: 1500, newLevel: 1 }]);
    expect(bought.filter((r) => !r.ok)).toEqual(Array(2).fill({ ok: false, status: 400, error: "Nedostatek peněz" }));
    const levels = await Promise.all(["balls", "goalkeeper_gear", "sports_drinks"].map((c) => piece("club-u21", c)));
    expect(levels.filter((p) => p?.[0] === 1)).toHaveLength(1);
    expect(levels.filter((p) => p?.[0] === 0)).toHaveLength(2);
    expect(await budget()).toBe(100);
    expect(await payments()).toHaveLength(1);

    const [jerseys, bottles] = ["jerseys", "water_bottles"].map((c) => item(gearBefore, c)?.repairCost ?? 0);
    await db.prepare("UPDATE teams SET budget = ? WHERE id = 'club'").bind(Math.max(jerseys, bottles)).run();
    const repaired = await Promise.all(["jerseys", "water_bottles"].map((c) => repairU21Gear(db, "club", c)));
    expect(repaired.filter((r) => r.ok)).toHaveLength(1);
    expect(await budget()).toBeGreaterThanOrEqual(0);
    const conditions = await Promise.all(["jerseys", "water_bottles"].map((c) => piece("club-u21", c)));
    expect(conditions.map((p) => p?.[1]).sort()).toEqual([100, 40].sort());
  });

  it("dvě stejné opravy naráz zaplatí jednou", async () => {
    await gear("club-u21", { balls: [2, 40] });
    const results = await Promise.all([repairU21Gear(db, "club", "balls"), repairU21Gear(db, "club", "balls")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await budget()).toBe(60_000 - 970);
  });
});

describe("co trenér uvidí", () => {
  it("osm věcí se stavem, účinkem v zápase, cenou za polovinu a zámkem", async () => {
    await gear("club-u21", { balls: [1, 22], first_aid: [1, 95], jerseys: [2, 60], sports_drinks: [3, 100] });
    const items = await loadU21Gear(db, "club");
    expect(items?.map((i) => i.category)).toEqual([...U21_GEAR]);
    // Trénuje se na míčích klubu, takže u míčů U21 nesmí být bonus k tréninku.
    expect(item(items, "balls")).toMatchObject({
      label: "Míče", level: 1, condition: 22, description: "5 použitelných míčů Gala", effect: "+1 technika v zápase", repairCost: 210,
      upgrade: { level: 2, cost: 7500, effect: "+3 technika v zápase", locked: false, lockReason: null },
    });
    expect(item(items, "first_aid")).toMatchObject({ effect: "Šance na zranění -10 %", repairCost: null });
    expect(item(items, "boots_stock")).toMatchObject({ level: 0, effect: null, repairCost: null, upgrade: { level: 1, cost: 1750 } });
    expect(item(items, "jerseys")?.upgrade).toMatchObject({ level: 3, cost: 25_000, locked: true });
    expect(item(items, "jerseys")?.upgrade?.lockReason).toContain("reputac");
    expect(item(items, "sports_drinks")).toMatchObject({ level: 3, upgrade: null });
  });

  it("U21 bez řádku vybavení ukáže prázdné vybavení, klub bez U21 nic", async () => {
    const items = await loadU21Gear(db, "club");
    expect(items?.every((i) => i.level === 0 && i.upgrade?.level === 1 && !i.upgrade.locked)).toBe(true);
    expect(await loadU21Gear(db, "rival")).toBeNull();
  });

  it("přes web: jen vlastník, nákup i oprava, chyby s vysvětlením", async () => {
    await gear("club-u21", { balls: [1, 22] });
    const view = await request("GET", "club/u21/equipment");
    expect(view.status).toBe(200);
    expect(view.body.gear).toHaveLength(8);
    expect((await request("GET", "club/u21/equipment", undefined, stranger)).status).toBe(403);
    expect((await request("GET", "rival/u21/equipment", undefined, stranger)).status).toBe(404);
    expect(await request("POST", "club/u21/equipment/repair", { category: "balls" })).toEqual({ status: 200, body: { ok: true, cost: 210 } });
    expect(await request("POST", "club/u21/equipment/upgrade", { category: "balls", level: 2 })).toEqual({ status: 200, body: { ok: true, cost: 7500, newLevel: 2 } });
    expect((await request("POST", "club/u21/equipment/upgrade", { category: "balls", level: 3 }, stranger)).status).toBe(403);
    expect(await request("POST", "club/u21/equipment/upgrade", { category: 5, level: 1 })).toEqual({ status: 400, body: { error: "Tohle vybavení U21 nemá." } });
    for (const level of [undefined, "3", 2, null]) {
      expect((await request("POST", "club/u21/equipment/upgrade", { category: "balls", level })).status).toBe(409);
    }
    expect(await piece("club-u21", "balls")).toEqual([2, 100]);
    expect((await request("POST", "club/u21/equipment/repair")).status).toBe(400);
  });

  it("prodat, zastavit ani kupovat mimo klub U21 svoje vybavení nemůže", async () => {
    await gear("club-u21", { balls: [2, 80] });
    await db.prepare("UPDATE teams SET budget = 50000 WHERE id = 'club-u21'").run();
    expect((await request("POST", "club-u21/equipment/pawn", { category: "balls" })).status).toBe(400);
    expect((await request("POST", "club-u21/equipment-market/list", { category: "balls", price: 9000 })).status).toBe(400);
    expect(await upgradeEquipment(db, "club-u21", "jerseys")).toMatchObject({ ok: false, status: 400 });
    expect(await repairEquipment(db, "club-u21", "balls")).toMatchObject({ ok: false, status: 400 });
    expect(await piece("club-u21", "balls")).toEqual([2, 80]);
    expect(await budget("club-u21")).toBe(50_000);
  });
});
