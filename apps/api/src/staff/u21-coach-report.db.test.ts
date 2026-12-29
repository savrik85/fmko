/**
 * Pondělní SMS trenéra U21 a jeho odpovědi v telefonu: kdo je zralý na áčko a kdo jen sedí.
 * Áčko má samé čtyřicítky, U21 hrála od 22. prosince šestkrát.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { clearDistrictDb, createDistrictDb, seedClub, seedMatch, seedU21Coach, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { answerTopic } from "./staff-answers";
import { loadStaffInRole } from "./staff-member";
import { executeStaffTick } from "./staff-tick";
import { sendU21Report, u21Report } from "./u21-coach-report";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

// Trh zaměstnanců a skauti mají vlastní testy, tady jde o zprávu trenéra.
vi.mock("./staff-generator", () => ({ maintainStaffPool: async () => 0 }));
vi.mock("../scouting/scout-work", () => ({ maintainScoutReports: async () => ({ expired: 0, gone: 0 }), runScoutWork: async () => ({ reports: 0 }) }));

const [MON, TUE, NEXT_MON] = ["2027-01-11", "2027-01-12", "2027-01-18"];
const PLAYED = ["2026-12-22", "2026-12-25", "2026-12-29", "2027-01-01", "2027-01-05", "2027-01-08"];
const FULL = 90;

let ctx: DistrictTestDb;
let db: D1Database;

interface Boy { rating?: number; age?: number; minutes?: number[] }
/** Kluk z U21 klubu `club`. Minuty jsou po zápasech, chybějící = nehrál. */
async function boy(n: number, { rating = 30, age = 18, minutes = [] }: Boy) {
  const id = `club-y${n}`;
  await db.batch([
    db.prepare("UPDATE players SET overall_rating = ?, age = ? WHERE id = ?").bind(rating, age, id),
    db.prepare("DELETE FROM match_player_stats WHERE player_id = ?").bind(id),
    ...minutes.map((m, i) => db.prepare("INSERT INTO match_player_stats (id, match_id, player_id, team_id, minutes_played) VALUES (?, ?, ?, 'club-u21', ?)").bind(`${id}-${i}`, `y-${PLAYED[i]}`, id, m)),
  ]);
}
const update = (n: number, set: string) => db.prepare(`UPDATE players SET ${set} WHERE id = 'club-y${n}'`).run();
const ids = (players: { id: string }[]) => players.map((p) => p.id.replace("club-", ""));
const tick = (day: string, options = {}, database = db, hour = "05") => executeStaffTick({ DB: database } as Bindings, new Date(`${day}T${hour}:00:00.000Z`), options);
const reports = async () => (await db.prepare(
  `SELECT c.team_id, c.participant_id, c.unread_count, m.body, m.metadata FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE json_extract(m.metadata, '$.type') = 'u21_report' ORDER BY m.rowid`,
).all<{ team_id: string; participant_id: string; unread_count: number; body: string; metadata: string }>()).results;
/** Koho která SMS jmenuje, v pořadí. */
const named = async () => (await reports()).map((r) => [...r.body.matchAll(/Mladýclub(\d+)/g)].map((m) => Number(m[1])));
const ask = async (topic: string) => {
  const coach = await loadStaffInRole(db, "club", "u21_coach");
  return (await answerTopic(db, coach!, topic)).text;
};

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  await db.prepare("ALTER TABLE teams ADD COLUMN training_days TEXT").run();
  await db.prepare("INSERT OR REPLACE INTO game_clock (id, offset_days) VALUES (1, 0)").run();
}, 180_000);
afterAll(async () => { await ctx?.dispose(); });

beforeEach(async () => {
  await db.prepare("DELETE FROM match_player_stats").run();
  await db.prepare("DELETE FROM transfer_listings").run();
  await clearDistrictDb(db);
  for (const id of ["club", "rival"]) await seedClub(db, { id, players: 12, gameDate: `${MON}T16:00:00.000Z` });
  await seedClub(db, { id: "robot", players: 12, userId: "ai", gameDate: `${MON}T16:00:00.000Z` });
  for (const id of ["club", "rival", "robot"]) await seedU21Team(db, id, { players: 16 });
  await seedU21Coach(db, "club");
  await seedU21Coach(db, "robot");
  for (const day of PLAYED) {
    await seedMatch(db, { id: `y-${day}`, day, home: "club-u21", away: "rival-u21", leagueId: "l-Prachatice-u21", status: "simulated" });
  }
  // Kdo není v testu jmenovaný, hrál pokaždé a na áčko nemá.
  for (let n = 1; n <= 16; n++) await boy(n, { minutes: PLAYED.map(() => FULL) });
});

describe("koho trenér U21 vybere", () => {
  it("zralý je ten, kdo má hodnocení nejslabšího ze sestavy áčka a aspoň 15 let", async () => {
    await boy(1, { rating: 45, minutes: PLAYED.map(() => FULL) });
    await boy(2, { rating: 41, age: 15 });
    await boy(3, { rating: 40, age: 21, minutes: PLAYED.map(() => FULL) });
    await boy(4, { rating: 39, minutes: PLAYED.map(() => FULL) });
    await boy(5, { rating: 50, age: 14, minutes: PLAYED.map(() => FULL) });
    const report = await u21Report(db, "club", MON);
    expect(ids(report.ready)).toEqual(["y1", "y2"]);
    expect(report.ready[0]).toEqual({ id: "club-y1", name: "Petr Mladýclub1", age: 18, rating: 45, minutes: 540, matches: 6 });
    // y2 nehrál ani minutu, ale patří mezi zralé, ne mezi ty, co mají jít na hostování.
    expect(report.sitting).toEqual([]);
  });

  it("jsou to přesně ti, u kterých záložka Rozvoj píše, že na to už mají", async () => {
    for (const [n, rating] of [[1, 45], [2, 41], [3, 40], [4, 39]] as const) await boy(n, { rating });
    const { developmentRouter } = await import("../routes/development");
    const { createSession } = await import("../auth/session");
    const entries = new Map<string, string>();
    const sessions = {
      get: async (key: string, type?: unknown) => { const v = entries.get(key) ?? null; return v && type ? JSON.parse(v) : v; },
      put: async (key: string, value: string) => { entries.set(key, value); }, delete: async (key: string) => { entries.delete(key); },
    } as unknown as KVNamespace;
    const token = await createSession(sessions, "u-club", "club@example.test", "club");
    const app = new Hono<{ Bindings: Bindings }>();
    app.route("/api", developmentRouter);
    const res = await app.request("/api/teams/club/u21/rozvoj", { headers: { Authorization: `Bearer ${token}` } }, { DB: db, SESSION_KV: sessions, CACHE_KV: sessions } as unknown as Bindings);
    const page = await res.json() as { hraci: { id: string; pripravenyDoAcka: boolean }[] };
    expect(ids(page.hraci.filter((h) => h.pripravenyDoAcka))).toEqual(["y1", "y2", "y3"]);
    expect(await ask("u21_ready")).toMatch(/Mladýclub1 .*Mladýclub2 .*Mladýclub3 /);
    expect(await ask("u21_ready")).not.toContain("Mladýclub4");
  });

  it("sedí ten, kdo odehrál míň než čtvrtinu minut, nejlepší první a nejvýš dva", async () => {
    await boy(6, { rating: 35 });
    await boy(7, { rating: 38, minutes: [90, 44] });
    await boy(8, { rating: 39, minutes: [90, 45] });
    await boy(9, { rating: 20 });
    const report = await u21Report(db, "club", MON);
    expect(ids(report.sitting)).toEqual(["y7", "y6"]);
    expect(report.sitting[0]).toMatchObject({ minutes: 134, matches: 6 });
    expect(await ask("u21_sitting")).toContain("Petr Mladýclub9 (18 let, 0 z 540 minut)");
  });

  it("na hostování neposílá zraněného, se stopkou, hosta, nabízeného ani kluka do 15 let", async () => {
    for (let n = 1; n <= 7; n++) await boy(n, { rating: 35, age: n === 6 ? 14 : 18 });
    await db.prepare("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES ('i1', 'club-y1', 'club-u21', 'sval', 'natažený sval', 'lehke', 5, 7)").run();
    await update(2, "suspended_matches = 1");
    await update(3, "loan_from_team_id = 'rival'");
    await update(4, "next_match_return = 1, parent_club_id = 'club'");
    await db.prepare("INSERT INTO transfer_listings (id, player_id, team_id, asking_price, league_id, expires_at, deal_type) VALUES ('t1', 'club-y5', 'club', 0, 'l-Prachatice', '2027-02-01', 'loan')").run();
    expect(ids((await u21Report(db, "club", MON)).sitting)).toEqual(["y7"]);
  });

  it("host z áčka na jeden zápas není zralý, do áčka už patří", async () => {
    await boy(1, { rating: 45 });
    await update(1, "next_match_return = 1, parent_club_id = 'club'");
    expect((await u21Report(db, "club", MON)).ready).toEqual([]);
  });

  it("z méně než čtyř zápasů se nedá poznat, kdo sedí", async () => {
    await boy(6, { rating: 35 });
    await db.prepare("UPDATE matches SET status = 'scheduled' WHERE id IN ('y-2026-12-22', 'y-2026-12-25', 'y-2026-12-29')").run();
    expect((await u21Report(db, "club", MON)).sitting).toEqual([]);
    expect(await ask("u21_sitting")).toContain("málo zápasů");
  });

  it("klub bez U21 nemá koho vybrat", async () => {
    await seedClub(db, { id: "lone", players: 2 });
    expect(await u21Report(db, "lone", MON)).toEqual({ ready: [], sitting: [] });
  });
});

describe("pondělní SMS", () => {
  beforeEach(async () => {
    await boy(1, { rating: 45, minutes: PLAYED.map(() => FULL) });
    await boy(6, { rating: 35 });
  });

  it("přijde jedna do vlákna trenéra a vede na záložku Rozvoj", async () => {
    expect((await tick(MON)).failedSteps).toBeUndefined();
    const [sms, ...more] = await reports();
    expect(more).toEqual([]);
    expect(sms).toMatchObject({ team_id: "club", participant_id: "st-club-coach", unread_count: 1 });
    expect(JSON.parse(sms.metadata)).toEqual({ type: "u21_report", href: "/u21?tab=rozvoj", label: "Rozvoj U21" });
    expect(sms.body).toContain("Petr Mladýclub1 (18 let, hodnocení 45)");
    expect(sms.body).toContain("Petr Mladýclub6 (18 let, 0 z 540 minut)");
    expect(sms.body).not.toMatch(/[{}–—]|undefined|null/);
  });

  it("druhé puštění ani vynucené další neposílá", async () => {
    await tick(MON);
    expect((await tick(MON, {}, db, "06")).skipped).toBe("done");
    await tick(MON, { force: true }, db, "07");
    await sendU21Report(db, "club", MON);
    expect(await reports()).toHaveLength(1);
  });

  it("dva běhy najednou pošlou jen jednu", async () => {
    const sent = await Promise.all([sendU21Report(db, "club", MON), sendU21Report(db, "club", MON)]);
    expect(sent.sort()).toEqual([false, true]);
    expect(await reports()).toHaveLength(1);
  });

  it("běh utnutý před zprávou ji po pokračování pošle, utnutý po zprávě ne podruhé", async () => {
    for (const cutAfterSend of [false, true]) {
      await db.batch([db.prepare("DELETE FROM messages"), db.prepare("DELETE FROM conversations"), db.prepare("DELETE FROM daily_tick_steps"), db.prepare("UPDATE u21_coach_weeks SET report = NULL")]);
      let dead = false;
      const cut = () => { throw new Error("běh utnut"); };
      const cutDb = new Proxy(db, {
        get(target, prop) {
          if (prop === "prepare") {
            return (sql: string) => {
              if (dead) cut();
              if (!cutAfterSend && sql.startsWith("INSERT INTO messages")) { dead = true; cut(); }
              return target.prepare(sql);
            };
          }
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              if (dead) cut();
              const res = await target.batch(stmts);
              if (cutAfterSend && (await reports()).length > 0) dead = true;
              return res;
            };
          }
          const value = Reflect.get(target, prop) as unknown;
          return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
      await tick(MON, {}, cutDb).catch((e: Error) => expect(e.message).toBe("běh utnut"));
      expect(await reports()).toHaveLength(cutAfterSend ? 1 : 0);
      expect((await tick(MON, {}, db, "06")).resumed).toBe(true);
      expect(await reports()).toHaveLength(1);
    }
  });

  it("o kom už psal, toho vynechá a připomene ho až po čtyřech týdnech", async () => {
    await tick(MON);
    await tick(NEXT_MON);
    expect(await named()).toEqual([[1, 6]]);
    // Kdo ze seznamu zmizel, taky není novina.
    await boy(6, { rating: 35, minutes: PLAYED.map(() => FULL) });
    expect(await sendU21Report(db, "club", NEXT_MON)).toBe(false);
    await boy(3, { rating: 41, minutes: PLAYED.map(() => FULL) });
    await tick("2027-01-25");
    expect(await named()).toEqual([[1, 6], [3]]);
    await tick("2027-02-01");
    expect(await named()).toHaveLength(2);
    // První jméno je z 11. ledna, druhé z 25.
    for (const day of ["2027-02-08", "2027-02-15", "2027-02-22"]) await tick(day);
    expect(await named()).toEqual([[1, 6], [3], [1], [3]]);
  });

  it("když jich sedí víc, jmenuje každé pondělí další dva a nikoho dvakrát", async () => {
    for (const [n, rating] of [[6, 39], [7, 38], [8, 37], [9, 36], [10, 35]] as const) await boy(n, { rating });
    await tick(MON);
    // Tentýž den znovu, i když by měl o kom psát dál.
    await tick(MON, { force: true }, db, "07");
    expect(await named()).toEqual([[1, 6, 7]]);
    for (const day of [NEXT_MON, "2027-01-25"]) await tick(day);
    expect(await named()).toEqual([[1, 6, 7], [8, 9], [10]]);
  });

  it("kdo seděl a teď je zralý, je novina", async () => {
    await tick(MON);
    await boy(6, { rating: 42 });
    await tick(NEXT_MON);
    expect(await named()).toEqual([[1, 6], [6]]);
    expect((await reports())[1].body).toContain("hodnocení 42");
  });

  it("nový trenér píše sám za sebe, i když předchůdce psal totéž", async () => {
    await tick(MON);
    await db.prepare("DELETE FROM staff_members WHERE id = 'club-coach'").run();
    await seedU21Coach(db, "club", { id: "second" });
    await tick(NEXT_MON);
    expect((await reports()).map((r) => r.participant_id)).toEqual(["st-club-coach", "st-second"]);
  });

  it("jiný den, bez koho psát, bez trenéra ani v AI klubu se nepíše", async () => {
    await tick(TUE);
    expect(await reports()).toEqual([]);
    await boy(1, { minutes: PLAYED.map(() => FULL) });
    await boy(6, { minutes: PLAYED.map(() => FULL) });
    await db.prepare("UPDATE players SET overall_rating = 60 WHERE team_id IN ('rival-u21', 'robot-u21')").run();
    await tick(MON);
    expect(await reports()).toEqual([]);
  });
});

describe("otázky v telefonu", () => {
  it("vyjmenuje všechny zralé a všechny, kdo málo hrají", async () => {
    for (const [n, rating] of [[1, 45], [2, 43], [3, 41]] as const) await boy(n, { rating });
    for (const [n, rating] of [[6, 35], [7, 34], [8, 33]] as const) await boy(n, { rating });
    expect(await ask("u21_ready")).toBe("Na áčko už mají: Petr Mladýclub1 (18 let, hodnocení 45), Petr Mladýclub2 (18 let, hodnocení 43), Petr Mladýclub3 (18 let, hodnocení 41).");
    const sitting = await ask("u21_sitting");
    expect(sitting).toContain("Petr Mladýclub6 (18 let, 0 z 540 minut), Petr Mladýclub7 (18 let, 0 z 540 minut), Petr Mladýclub8 (18 let, 0 z 540 minut)");
    expect(sitting).toContain("hostování");
  });

  it("když nikdo zralý není, řekne nejbližšího a kolik mu chybí", async () => {
    await boy(4, { rating: 38 });
    expect(await ask("u21_ready")).toBe("Na áčko zatím nikdo nemá, trenére. Nejblíž je Petr Mladýclub4 (18 let, hodnocení 38), do sestavy áčka je potřeba 40.");
  });

  it("když nemá koho poslat na hostování, netvrdí, že hrají všichni", async () => {
    const nobody = "Nikdo, koho by mělo smysl poslat na hostování, trenére.";
    expect(await ask("u21_sitting")).toBe(nobody);
    // Zralý na áčko a kluk do 15 let taky sedí, na hostování ale nepatří.
    await boy(1, { rating: 45 });
    await boy(2, { age: 14 });
    expect(await ask("u21_sitting")).toBe(nobody);
  });

  it("prázdná U21 nevymýšlí jména", async () => {
    await db.prepare("DELETE FROM match_player_stats").run();
    await db.prepare("DELETE FROM players WHERE team_id = 'club-u21'").run();
    for (const topic of ["u21_ready", "u21_sitting"]) expect(await ask(topic)).toBe("V U21 teď nikoho nemáme, trenére.");
  });
});
