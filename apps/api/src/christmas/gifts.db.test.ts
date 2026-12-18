/** Dárek od Ježíška na skutečné D1 (Miniflare) se všemi migracemi: doručení, losování a připsání obsahu. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { loadEducation, startCourse } from "../coach/courses";
import { CATEGORIES } from "../equipment/equipment-generator";
import {
  GIFT_CASH, GIFT_MAX_VALUE, GIFT_MIN_VALUE, deliverChristmasGifts, deliverGift, getGift, loadGiftPool, openGift,
  type GiftKind,
} from "./gifts";

// Na vytíženém stroji trvá přihláška na kurz nad celým schématem déle než výchozích 5 s.
vi.setConfig({ testTimeout: 30_000 });

const EVE_MORNING = new Date("2026-12-24T07:30:00Z");
let mf: Miniflare;
let db: D1Database;
let villageId: string;

interface ClubOptions { userId?: string; parentId?: string; name?: string; budget?: number; attribute?: number }

async function addClub(id: string, o: ClubOptions = {}): Promise<void> {
  const userId = o.userId ?? `u-${id}`;
  if (!o.userId) {
    await db.prepare("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')").bind(userId, `${id}@example.test`).run();
  }
  const attribute = o.attribute ?? 40;
  await db.batch([
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, reputation, game_date, parent_team_id) VALUES (?, ?, ?, ?, ?, 50, '2026-12-24T05:00:00.000Z', ?)")
      .bind(id, userId, villageId, o.name ?? `Klub ${id}`, o.budget ?? 1_000, o.parentId ?? null),
    db.prepare("INSERT INTO equipment (id, team_id) VALUES (?, ?)").bind(`e-${id}`, id),
    db.prepare("INSERT INTO stadiums (id, team_id, showers, parking) VALUES (?, ?, 0, 0)").bind(`s-${id}`, id),
    db.prepare(
      `INSERT INTO managers (id, user_id, team_id, name, backstory, avatar, coaching, motivation, tactics, youth_development, discipline, reputation, licence_level)
       VALUES (?, ?, ?, 'Trenér', 'local', '{}', ?, ?, ?, ?, ?, 40, 0)`,
    ).bind(`m-${id}`, userId, id, attribute, attribute, attribute, attribute, attribute),
  ]);
}

/** Náhoda, která vybere daný druh dárku a v něm první kus. */
async function pick(teamId: string, kind: GiftKind): Promise<() => number> {
  const pool = await loadGiftPool(db, teamId);
  const index = pool.findIndex((gifts) => gifts[0].kind === kind);
  expect(index, `v losování chybí ${kind}`).toBeGreaterThanOrEqual(0);
  const draws = [(index + 0.5) / pool.length, 0];
  return () => draws.shift() ?? 0;
}

async function unwrap(teamId: string, kind: GiftKind) {
  await deliverGift(db, teamId);
  return openGift(db, teamId, EVE_MORNING, await pick(teamId, kind));
}

/** Databáze, která každý příkaz začínající na `start` změní funkcí `change`. */
function tamperedDb(start: string, change: (sql: string) => string): D1Database {
  return new Proxy(db, {
    get(target, key) {
      if (key === "prepare") return (sql: string) => target.prepare(sql.startsWith(start) ? change(sql) : sql);
      const value = Reflect.get(target, key) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

const budgetOf = async (id: string) => (await db.prepare("SELECT budget FROM teams WHERE id = ?").bind(id).first<{ budget: number }>())!.budget;
const giftRow = (id: string) => db.prepare("SELECT * FROM christmas_gifts WHERE team_id = ?").bind(id)
  .first<{ opened_at: string | null; item: string; level: number; used_at: string | null }>();
const smsOf = async (id: string) => (await db.prepare(
  "SELECT m.body, m.metadata FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? AND c.title = 'Ježíšek'",
).bind(id).all<{ body: string; metadata: string }>()).results;

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await mf.getD1Database("DB");
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  villageId = (await db.prepare("SELECT id FROM villages WHERE district = 'Prachatice' LIMIT 1").first<{ id: string }>())!.id;
}, 180_000);

afterAll(async () => { await mf?.dispose(); });

describe("doručení", () => {
  it("na Štědrý den od osmi ráno dostane dárek a SMS každý klub s trenérem, a jen jednou", async () => {
    await addClub("human");
    await addClub("human-u21", { userId: "u-human", parentId: "human" });
    await addClub("ai-club", { userId: "ai" });
    await addClub("gone", { name: "DELETED-gone" });

    expect(await deliverChristmasGifts(db, new Date("2026-12-23T12:00:00Z"))).toBe(0);
    expect(await deliverChristmasGifts(db, new Date("2026-12-24T06:59:59Z"))).toBe(0);
    expect(await deliverChristmasGifts(db, EVE_MORNING)).toBe(1);
    expect(await deliverChristmasGifts(db, new Date("2026-12-24T08:30:00Z"))).toBe(0);
    expect(await deliverChristmasGifts(db, new Date("2026-12-24T23:00:00Z"))).toBe(0);

    const sms = await smsOf("human");
    expect(sms).toHaveLength(1);
    expect(JSON.parse(sms[0].metadata)).toEqual({ type: "guide", href: "/vanoce/darek?zpet=%2Ftelefon", label: "🎁 Rozbalit dárek" });
    expect(await getGift(db, "human")).toEqual({ opened: false, content: null });
    for (const id of ["human-u21", "ai-club", "gone"]) expect(await getGift(db, id)).toBeNull();
  });

  it("když se SMS nezapíše, klub dárek nemá a za hodinu ho dostane i se SMS", async () => {
    await addClub("no-signal");
    const broken = tamperedDb("INSERT INTO messages", (sql) => sql.replace("INSERT INTO messages", "INSERT INTO no_such_table"));
    expect(await deliverChristmasGifts(broken, EVE_MORNING)).toBe(0);
    expect(await getGift(db, "no-signal")).toBeNull();
    expect(await deliverChristmasGifts(db, new Date("2026-12-24T08:30:00Z"))).toBe(1);
    expect(await smsOf("no-signal")).toHaveLength(1);
    expect(await getGift(db, "no-signal")).toEqual({ opened: false, content: null });
  });

  it("klub bez dárku nemá co rozbalit", async () => {
    await addClub("empty");
    expect(await openGift(db, "empty", EVE_MORNING)).toBeNull();
  });
});

describe("z čeho se losuje", () => {
  it("jen věci, které klub nemá, smí si je koupit a mají podobnou hodnotu", async () => {
    await addClub("pool");
    // Plné dresy a lékárnička na první úrovni: dresy už nejde vylepšit, druhá úroveň lékárničky stojí míň.
    await db.prepare("UPDATE equipment SET jerseys = 3, first_aid = 1, boots_stock = 1, area_security = 1 WHERE team_id = 'pool'").run();
    await db.prepare("UPDATE stadiums SET toilets = 1, fence = 0 WHERE team_id = 'pool'").run();
    const gifts = (await loadGiftPool(db, "pool")).flat();
    const items = gifts.map((g) => g.item);

    expect(new Set(gifts.map((g) => g.kind))).toEqual(new Set(["cash", "stadium", "course"]));
    expect(items).toEqual(expect.arrayContaining(["showers", "fence", "parking"]));
    expect(items).not.toContain("toilets");
    // Druhá úroveň kopaček (15 000 Kč) je zamčená, dokud klub neodehraje 5 zápasů.
    expect(items).not.toContain("boots_stock");
    for (const g of gifts.filter((gift) => gift.value !== null)) {
      expect(g.value).toBeGreaterThanOrEqual(GIFT_MIN_VALUE);
      expect(g.value).toBeLessThanOrEqual(GIFT_MAX_VALUE);
    }
    expect(gifts.some((g) => g.item?.startsWith("stand"))).toBe(false);
  });

  it("trenér na stropu licence kurz nedostane a klubu, kterému nic nechybí, zbývá hotovost", async () => {
    await addClub("full", { attribute: 60 });
    await db.prepare(`UPDATE equipment SET ${CATEGORIES.map((c) => `${c} = 3`).join(", ")} WHERE team_id = 'full'`).run();
    await db.prepare("UPDATE stadiums SET showers = 3, toilets = 3, parking = 3, fence = 3, entrance_gate = 3 WHERE team_id = 'full'").run();
    expect((await loadGiftPool(db, "full")).map((gifts) => gifts[0].kind)).toEqual(["cash"]);
  });
});

describe("rozbalení", () => {
  it("hotovost se připíše jednou, ani dvě zařízení naráz ji nezdvojí", async () => {
    await addClub("cash", { budget: -500 });
    await deliverGift(db, "cash");
    const [a, b] = await Promise.all([
      openGift(db, "cash", EVE_MORNING, () => 0), openGift(db, "cash", EVE_MORNING, () => 0),
    ]);
    const again = await openGift(db, "cash", EVE_MORNING);
    expect(a).toEqual(b);
    expect(again).toEqual(a);
    expect(a?.content?.kind).toBe("cash");
    expect(await budgetOf("cash")).toBe(GIFT_CASH - 500);
    const rows = await db.prepare("SELECT type, amount FROM transactions WHERE team_id = 'cash'").all();
    expect(rows.results).toEqual([{ type: "christmas_gift", amount: GIFT_CASH }]);
  });

  it("vybavení dostane další úroveň v plném stavu a účet zůstane, jak byl", async () => {
    await addClub("gear");
    const gift = await unwrap("gear", "equipment");
    const row = (await giftRow("gear"))!;
    expect(gift?.content?.title).toContain(`úroveň ${row.level}`);
    const equipment = await db.prepare(`SELECT ${row.item} AS level, ${row.item}_condition AS condition FROM equipment WHERE team_id = 'gear'`).first();
    expect(equipment).toEqual({ level: row.level, condition: 100 });
    expect(await budgetOf("gear")).toBe(1_000);
  });

  it("stavba stojí hned a v historii je za nulu", async () => {
    await addClub("build");
    await unwrap("build", "stadium");
    const row = (await giftRow("build"))!;
    expect(await db.prepare(`SELECT ${row.item} AS level FROM stadiums WHERE team_id = 'build'`).first()).toEqual({ level: 1 });
    const history = await db.prepare("SELECT facility, label, cost FROM stadium_builds WHERE team_id = 'build'").first<{ facility: string; label: string; cost: number }>();
    expect(history).toMatchObject({ facility: row.item, cost: 0 });
    expect(history!.label).toContain("dárek od Ježíška");
    expect(await budgetOf("build")).toBe(1_000);
  });

  it("když se obsah nepřipíše, dárek zůstane zabalený a jde rozbalit znovu", async () => {
    await addClub("broken");
    await deliverGift(db, "broken");
    const random = await pick("broken", "stadium");
    // Stavba se mezi losem a zápisem postavila jinudy: losování proběhne nad starou úrovní.
    const racing = tamperedDb("UPDATE stadiums", (sql) => `${sql} AND 1 = 0`);
    await expect(openGift(racing, "broken", EVE_MORNING, random)).rejects.toThrow();
    expect(await getGift(db, "broken")).toEqual({ opened: false, content: null });
    expect((await openGift(db, "broken", EVE_MORNING, () => 0))?.content?.kind).toBe("cash");
  });
});

describe("kurz zdarma", () => {
  it("platí na jeden základní kurz i bez peněz, druhý už se platí", async () => {
    await addClub("pupil", { budget: 0 });
    await unwrap("pupil", "course");
    expect((await loadEducation(db, "pupil", true)).freeBasicCourse).toBe(true);
    expect((await loadEducation(db, "pupil", false)).freeBasicCourse).toBe(false);

    const course = await startCourse(db, "pupil", { kind: "attr_basic", attr: "tactics" });
    expect(course).toMatchObject({ price: 0, retake_price: 3_600, status: "in_progress" });
    expect((await giftRow("pupil"))!.used_at).not.toBeNull();
    expect(await budgetOf("pupil")).toBe(0);
    expect((await loadEducation(db, "pupil", true)).freeBasicCourse).toBe(false);

    await db.prepare("UPDATE coach_courses SET status = 'passed' WHERE id = ?").bind(course.id).run();
    await expect(startCourse(db, "pupil", { kind: "attr_basic", attr: "coaching" })).rejects.toThrow();
    await db.prepare("UPDATE teams SET budget = 50000 WHERE id = 'pupil'").run();
    expect((await startCourse(db, "pupil", { kind: "attr_basic", attr: "coaching" })).price).toBe(18_000);
    expect(await budgetOf("pupil")).toBe(32_000);
  });

  it("zabalený dárek kurz zdarma nedává", async () => {
    await addClub("wrapped", { budget: 0 });
    await deliverGift(db, "wrapped");
    expect((await loadEducation(db, "wrapped", true)).freeBasicCourse).toBe(false);
  });

  it("nepoužije se na licenci ani při neúspěšné přihlášce", async () => {
    await addClub("licence", { budget: 100_000 });
    await unwrap("licence", "course");
    const course = await startCourse(db, "licence", { kind: "licence" });
    expect(course.price).toBe(25_000);
    await expect(startCourse(db, "licence", { kind: "attr_basic", attr: "tactics" })).rejects.toThrow();
    expect((await giftRow("licence"))!.used_at).toBeNull();
  });
});

