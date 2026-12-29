/**
 * Pondělní SMS trenéra U21 a jeho odpovědi v telefonu: kdo má na základ áčka, kdo na lavičku a kdo jen sedí.
 * Áčko má samé čtyřicítky, do základu je tak potřeba 40 a na lavičku 32. U21 hrála od 22. prosince šestkrát.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { clearDistrictDb, createDistrictDb, seedClub, seedMatch, seedU21Coach, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { answerTopic } from "./staff-answers";
import { loadStaffInRole, sendAsStaff } from "./staff-member";
import { executeStaffTick } from "./staff-tick";
import { withGender } from "./team-manager-texts";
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

interface Youngster { rating?: number; age?: number; minutes?: number[] }
/** Hráč U21 klubu `club`. Minuty jsou po zápasech, chybějící = nehrál. */
async function youngster(n: number, { rating = 30, age = 18, minutes = [] }: Youngster) {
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
/** Jména v testu mají číslo na konci, jinak trenér žádné neříká. */
const expectNoNumbers = (text: string) => expect(text.replace(/Mladýclub\d+|U21/g, "")).not.toMatch(/\d|hodnocen|klu[kc]/i);
const ask = async (topic: string) => {
  const coach = await loadStaffInRole(db, "club", "u21_coach");
  return withGender((await answerTopic(db, coach!, topic)).text, "m");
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
  for (let n = 1; n <= 16; n++) await youngster(n, { minutes: PLAYED.map(() => FULL) });
});

describe("koho trenér U21 vybere", () => {
  it("na základ má ten, kdo má hodnocení nejslabšího ze sestavy áčka a aspoň 15 let, na lavičku kdo je do osmi bodů pod ním", async () => {
    await youngster(1, { rating: 45, minutes: PLAYED.map(() => FULL) });
    await youngster(2, { rating: 41, age: 15 });
    await youngster(3, { rating: 40, age: 21, minutes: PLAYED.map(() => FULL) });
    await youngster(4, { rating: 39, minutes: PLAYED.map(() => FULL) });
    await youngster(5, { rating: 50, age: 14, minutes: PLAYED.map(() => FULL) });
    await youngster(6, { rating: 32, minutes: PLAYED.map(() => FULL) });
    await youngster(7, { rating: 31, minutes: PLAYED.map(() => FULL) });
    const report = await u21Report(db, "club", MON);
    expect(ids(report.ready)).toEqual(["y1", "y2"]);
    expect(ids(report.bench)).toEqual(["y4", "y6"]);
    expect(report.ready[0]).toEqual({
      id: "club-y1", name: "Petr Mladýclub1", age: 18, rating: 45, minutes: 540, matches: 6,
      traits: { keeper: false, strong: [], weak: "passing" }, goals: 0, form: null, skipsTraining: false,
    });
    // y2 nehrál ani minutu, ale patří mezi zralé, ne mezi ty, co mají jít na hostování.
    expect(report.sitting).toEqual([]);
  });

  it("jsou to přesně ti, u kterých to píše i záložka Rozvoj", async () => {
    for (const [n, rating] of [[1, 45], [2, 41], [3, 40], [4, 39], [5, 32], [6, 31]] as const) await youngster(n, { rating });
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
    const page = await res.json() as { latka: unknown; hraci: { id: string; pripravenyDoAcka: boolean; readyForBench: boolean }[] };
    expect(ids(page.hraci.filter((h) => h.pripravenyDoAcka))).toEqual(["y1", "y2", "y3"]);
    expect(ids(page.hraci.filter((h) => h.readyForBench))).toEqual(["y4", "y5"]);
    expect(page.latka).toMatchObject({ cil: 40, bench: 32 });
    expect(await ask("u21_ready")).toMatch(/Mladýclub1 .*Mladýclub2 .*Mladýclub3\.\n.*Mladýclub4 .*Mladýclub5 /);
    expect(await ask("u21_ready")).not.toContain("Mladýclub6");
  });

  it("sedí ten, kdo odehrál míň než čtvrtinu minut, nejlepší první a nejvýš dva", async () => {
    await youngster(6, { rating: 35 });
    await youngster(7, { rating: 38, minutes: [90, 44] });
    await youngster(8, { rating: 39, minutes: [90, 45] });
    await youngster(9, { rating: 20 });
    const report = await u21Report(db, "club", MON);
    expect(ids(report.sitting)).toEqual(["y7", "y6"]);
    expect(report.sitting[0]).toMatchObject({ minutes: 134, matches: 6 });
    // Na lavičku mají i oni, ale kdo jen sedí, tomu trenér radí hostování. V SMS je každý jednou.
    expect(ids(report.bench)).toEqual(["y8"]);
    expect(await ask("u21_sitting")).toContain("Petr Mladýclub7 hrál za poslední měsíc jen málo. Vůbec nehrají Petr Mladýclub6 a Petr Mladýclub9.");
    expect(await ask("u21_ready")).toMatch(/Mladýclub8 .*Mladýclub7 .*Mladýclub6\./);
  });

  it("na hostování neposílá zraněného, se stopkou, hosta, nabízeného ani hráče do 15 let", async () => {
    for (let n = 1; n <= 7; n++) await youngster(n, { rating: 35, age: n === 6 ? 14 : 18 });
    await db.prepare("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES ('i1', 'club-y1', 'club-u21', 'sval', 'natažený sval', 'lehke', 5, 7)").run();
    await update(2, "suspended_matches = 1");
    await update(3, "loan_from_team_id = 'rival'");
    await update(4, "next_match_return = 1, parent_club_id = 'club'");
    await db.prepare("INSERT INTO transfer_listings (id, player_id, team_id, asking_price, league_id, expires_at, deal_type) VALUES ('t1', 'club-y5', 'club', 0, 'l-Prachatice', '2027-02-01', 'loan')").run();
    expect(ids((await u21Report(db, "club", MON)).sitting)).toEqual(["y7"]);
  });

  it("host z áčka na jeden zápas není zralý, do áčka už patří", async () => {
    await youngster(1, { rating: 45 });
    await update(1, "next_match_return = 1, parent_club_id = 'club'");
    expect((await u21Report(db, "club", MON)).ready).toEqual([]);
    await update(1, "overall_rating = 35");
    expect((await u21Report(db, "club", MON)).bench).toEqual([]);
  });

  it("z méně než čtyř zápasů se nedá poznat, kdo sedí", async () => {
    await youngster(6, { rating: 35 });
    await db.prepare("UPDATE matches SET status = 'scheduled' WHERE id IN ('y-2026-12-22', 'y-2026-12-25', 'y-2026-12-29')").run();
    expect((await u21Report(db, "club", MON)).sitting).toEqual([]);
    expect(await ask("u21_sitting")).toMatch(/za pár kol/);
  });

  it("klub bez U21 nemá koho vybrat", async () => {
    await seedClub(db, { id: "lone", players: 2 });
    expect(await u21Report(db, "lone", MON)).toEqual({ ready: [], bench: [], sitting: [] });
  });
});

describe("pondělní SMS", () => {
  beforeEach(async () => {
    await youngster(1, { rating: 45, minutes: PLAYED.map(() => FULL) });
    await youngster(6, { rating: 35 });
  });

  it("přijde jedna do vlákna trenéra a vede na záložku Rozvoj", async () => {
    expect((await tick(MON)).failedSteps).toBeUndefined();
    const [sms, ...more] = await reports();
    expect(more).toEqual([]);
    expect(sms).toMatchObject({ team_id: "club", participant_id: "st-club-coach", unread_count: 1 });
    expect(JSON.parse(sms.metadata)).toEqual({ type: "u21_report", href: "/u21?tab=rozvoj", label: "Rozvoj U21" });
    expect(sms.body).toMatch(/Petr Mladýclub1 .*(základ|od začátku)/);
    expect(sms.body).toMatch(/(vůbec|ani jednou).*hostování/i);
    expect(sms.body).toContain("Petr Mladýclub6");
    expectNoNumbers(sms.body);
    expect(sms.body).not.toMatch(/[{}()–—]|undefined|null/);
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
    await youngster(6, { rating: 31, minutes: PLAYED.map(() => FULL) });
    expect(await sendU21Report(db, "club", NEXT_MON)).toBe(false);
    await youngster(3, { rating: 41, minutes: PLAYED.map(() => FULL) });
    await tick("2027-01-25");
    expect(await named()).toEqual([[1, 6], [3]]);
    await tick("2027-02-01");
    expect(await named()).toHaveLength(2);
    // První jméno je z 11. ledna, druhé z 25.
    for (const day of ["2027-02-08", "2027-02-15", "2027-02-22"]) await tick(day);
    expect(await named()).toEqual([[1, 6], [3], [1], [3]]);
  });

  it("když jich sedí víc, jmenuje každé pondělí další dva a nikoho dvakrát", async () => {
    for (const [n, rating] of [[6, 39], [7, 38], [8, 37], [9, 36], [10, 35]] as const) await youngster(n, { rating });
    await tick(MON);
    // Tentýž den znovu, i když by měl o kom psát dál.
    await tick(MON, { force: true }, db, "07");
    expect(await named()).toEqual([[1, 6, 7]]);
    for (const day of [NEXT_MON, "2027-01-25"]) await tick(day);
    expect(await named()).toEqual([[1, 6, 7], [8, 9], [10]]);
  });

  it("kdo seděl a teď má na lavičku nebo na základ, je novina pokaždé", async () => {
    await tick(MON);
    await youngster(6, { rating: 35, minutes: PLAYED.map(() => FULL) });
    await tick(NEXT_MON);
    await youngster(6, { rating: 42 });
    await tick("2027-01-25");
    expect(await named()).toEqual([[1, 6], [6], [6]]);
    expect((await reports())[1].body).toMatch(/lavič|stříd/);
    expect((await reports())[2].body).toMatch(/základ|od začátku/);
    expect((await reports())[2].body).not.toMatch(/lavič|stříd/);
  });

  it("týden uložený před rozlišením lavičky další zprávu nezastaví", async () => {
    await tick(MON);
    await db.prepare("UPDATE u21_coach_weeks SET report = json_remove(report, '$.bench')").run();
    await youngster(8, { rating: 36, minutes: PLAYED.map(() => FULL) });
    expect((await tick(NEXT_MON)).failedSteps).toBeUndefined();
    expect(await named()).toEqual([[1, 6], [8]]);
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
    await youngster(1, { minutes: PLAYED.map(() => FULL) });
    await youngster(6, { minutes: PLAYED.map(() => FULL) });
    await db.prepare("UPDATE players SET overall_rating = 60 WHERE team_id IN ('rival-u21', 'robot-u21')").run();
    await tick(MON);
    expect(await reports()).toEqual([]);
  });
});

describe("otázky v telefonu", () => {
  it("vyjmenuje všechny zralé a všechny, kdo málo hrají", async () => {
    for (const [n, rating] of [[1, 45], [2, 43], [3, 41]] as const) await youngster(n, { rating });
    for (const [n, rating] of [[6, 35], [7, 34], [8, 33]] as const) await youngster(n, { rating });
    expect(await ask("u21_ready")).toBe("Pár bych jich měl, trenére.\n"
      + "Petr Mladýclub1 umí od všeho trochu, toho bych dal rovnou do základu. Petr Mladýclub2 umí od všeho trochu, dal bych tam i jeho. Hodil by se i Petr Mladýclub3.\n"
      + "Petr Mladýclub6 umí od všeho trochu, jako střídající by vám v áčku pomohl. Petr Mladýclub7 umí od všeho trochu, ten by pomohl taky. Podobně je na tom i Petr Mladýclub8.");
    expect(await ask("u21_sitting")).toBe("Petr Mladýclub6, Petr Mladýclub7 a Petr Mladýclub8 nebyli za poslední měsíc na hřišti ani jednou. Zkuste jim najít hostování, ať hrají.");
  });

  it("kdo nemá na základ, ale na lavičku ano, je střídající, a když nemá nikdo ani na tu, řekne nejbližšího", async () => {
    await youngster(4, { rating: 38 });
    expect(await ask("u21_ready")).toBe("Jednoho bych měl, trenére. Petr Mladýclub4 umí od všeho trochu. Na lavičku áčka bych ho vzal hned. Do základu ještě ne, přihrávky mu utíkají.");
    await youngster(4, { rating: 31 });
    expect(await ask("u21_ready")).toBe("Zatím nikdo, trenére, ani na lavičku. Nejdál je Petr Mladýclub4, jenže přihrávky mu utíkají.");
  });

  it("mluví o tom, co hráč opravdu umí, kolik dal gólů a jak chodí na tréninky", async () => {
    await youngster(4, { rating: 38, minutes: PLAYED.map(() => FULL) });
    await update(4, `position = 'DEF', skills = json_set(skills, '$.stamina', 1, '$.speed', 41, '$.vision', 5), physical = '{"stamina":60,"strength":55}'`);
    await db.prepare("UPDATE match_player_stats SET goals = 1, rating = 6.5 WHERE player_id = 'club-y4' AND match_id IN ('y-2026-12-22', 'y-2027-01-05', 'y-2027-01-08')").run();
    const attend = (attended: number, total: number) => db.prepare("UPDATE teams SET training_attendance = ? WHERE id = 'club-u21'").bind(JSON.stringify({ "club-y4": { attended, total } })).run();
    await attend(17, 30);
    expect(await ask("u21_ready")).toBe("Jednoho bych měl, trenére. Petr Mladýclub4 vydrží běhat až do konce a je silný v soubojích. Za poslední měsíc dal tři góly. "
      + "Na lavičku áčka bych ho vzal hned. Do základu ještě ne, neví včas, kam s míčem. Na tréninky teď chodí málo, promluvte s ním.");
    // Dost trénuje, nebo je tréninků na úsudek zatím málo.
    for (const [attended, total] of [[20, 30], [2, 5]] as const) {
      await attend(attended, total);
      expect(await ask("u21_ready")).not.toMatch(/trénink/);
    }
  });

  it("formu bere z posledních čtyř týdnů a až od tří zápasů", async () => {
    const mark = (rating: number) => db.prepare("UPDATE match_player_stats SET rating = ? WHERE player_id = 'club-y4'").bind(rating).run();
    await youngster(4, { rating: 38, minutes: PLAYED.map(() => FULL) });
    await mark(7.4);
    expect(await ask("u21_ready")).toContain("Teď navíc hraje výborně.");
    await mark(5.2);
    expect(await ask("u21_ready")).toContain("Poslední dobou se mu ale moc nedaří.");
    await mark(6.4);
    expect(await ask("u21_ready")).not.toMatch(/výborně|nedaří/);
    await youngster(4, { rating: 38, minutes: [FULL, FULL] });
    await mark(7.4);
    expect(await ask("u21_ready")).not.toMatch(/výborně|nedaří/);
  });

  it("hráč s poškozeným zápisem vlastností odpověď neshodí", async () => {
    await youngster(4, { rating: 38 });
    await update(4, "skills = 'nejde přečíst'");
    expect(await ask("u21_ready")).toMatch(/Petr Mladýclub4 umí od všeho trochu\./);
  });

  it("na stejnou otázku podruhé odpoví jinými slovy", async () => {
    await youngster(4, { rating: 38 });
    const coach = (await loadStaffInRole(db, "club", "u21_coach"))!;
    const answers = [];
    for (let i = 0; i < 4; i++) {
      answers.push(await ask("u21_ready"));
      await sendAsStaff(db, coach, answers[i]);
    }
    expect(new Set(answers).size).toBe(4);
    for (const text of answers) {
      expect(text).toContain("Petr Mladýclub4");
      expectNoNumbers(text);
    }
  });

  it("když nemá koho poslat na hostování, netvrdí, že hrají všichni", async () => {
    const nobody = "Nevím o nikom, koho by mělo smysl posílat na hostování, trenére.";
    expect(await ask("u21_sitting")).toBe(nobody);
    // Zralý na áčko a hráč do 15 let taky sedí, na hostování ale nepatří.
    await youngster(1, { rating: 45 });
    await youngster(2, { age: 14 });
    expect(await ask("u21_sitting")).toBe(nobody);
  });

  it("prázdná U21 nevymýšlí jména", async () => {
    await db.prepare("DELETE FROM match_player_stats").run();
    await db.prepare("DELETE FROM players WHERE team_id = 'club-u21'").run();
    for (const topic of ["u21_ready", "u21_sitting"]) expect(await ask(topic)).toBe("V U21 teď nikoho nemáme, trenére.");
  });
});
