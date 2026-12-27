/**
 * Přeřazení rozhodčího na U21 na skutečné D1 (Miniflare, všechny migrace).
 *
 * Schválená pravidla: dospělé nepíská, na U21 má zápas každé kolo, po čtyřech zápasech
 * s průměrem do 2,50 se vrací, nejpozději po osmi kolech. Důvěra −25, při dřívějším návratu +10.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { delegateRefereesForCalendar } from "../referees/delegation";
import { trustOf } from "../referees/trust";
import { countUsable } from "./referee-bans";
import { freeForRound, usableForWeek, type OpenRound } from "./referee-roster";
import {
  activeU21Terms, moveToU21, movedInDistrict, movedToU21, settleU21Terms, u21Window, type MoveOpts,
} from "./referee-u21";

let mf: Miniflare;
let db: D1Database;

const TOP = "L-top", LOWER = "L-lower", U_TOP = "U-top", U_LOWER = "U-lower";
const DAY = "2026-10-01T16:00:00.000Z";
// Miniflare na vytíženém počítači nestíhá výchozích pět sekund.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const at = (days: number) => new Date(Date.parse("2026-10-01T17:00:00.000Z") + days * 86_400_000).toISOString();
/** Kolo n: III. třída den před přeborem, U21 den po svém áčku, jako v Prachaticích. */
const OFFSET: Record<string, number> = { [LOWER]: 0, [TOP]: 1, [U_LOWER]: 1, [U_TOP]: 2 };
const dayOf = (league: string, week: number) => at(week * 4 + OFFSET[league]);
const cal = (league: string, week: number) => `${league}-${week}`;
const WEEKS = 12;

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await mf.getD1Database("DB") as unknown as D1Database;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  const clubs = [TOP, LOWER, U_TOP, U_LOWER].flatMap((l) => ["a", "b", "c", "d"].map((n) => [`${l}-${n}`, l] as const));
  await db.batch([
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-boss', 'boss@example.test', 'x')"),
    db.prepare("INSERT INTO villages (id, name, district, region, population, size, lat, lng) VALUES ('v1', 'Lhota', 'Prachatice', 'Jihočeský', 300, 'village', 49, 14)"),
    db.prepare("INSERT OR IGNORE INTO seasons (id, number) VALUES ('s1', 1)"),
    db.prepare(`INSERT INTO leagues (id, season_id, district, name, level, league_type)
      SELECT j.value ->> 0, (SELECT id FROM seasons WHERE number = 1), j.value ->> 1, j.value ->> 0, j.value ->> 2, j.value ->> 3 FROM json_each(?) j`)
      .bind(JSON.stringify([
        [TOP, "Prachatice", "okresni_prebor", "senior"], [LOWER, "Prachatice", "okresni_soutez", "senior"],
        [U_TOP, "Prachatice U21", "okresni_prebor", "u21"], [U_LOWER, "Prachatice U21", "okresni_soutez", "u21"],
      ])),
    ...clubs.map(([id, league]) => db.prepare(
      "INSERT INTO teams (id, user_id, village_id, name, league_id, game_date) VALUES (?, ?, 'v1', ?, ?, ?)",
    ).bind(id, id === `${TOP}-a` ? "u-boss" : "ai", id, league, DAY)),
  ]);
}, 60_000);
afterAll(async () => { await mf.dispose(); });

beforeEach(async () => {
  await db.batch([
    ...["matches", "season_calendar", "competition_referee_u21_terms", "competition_referee_bans", "competition_referee_suspensions",
      "referee_commissioner_trust", "notifications", "referees"].map((t) => db.prepare(`DELETE FROM ${t}`)),
    // 24 sudích, ať se listina sama nedoplňuje: r0–r7 licence C, r8–r15 B, r16–r23 A.
    ...Array.from({ length: 24 }, (_, i) => db.prepare(
      `INSERT INTO referees (id, district, first_name, last_name, age, occupation, archetype, experience, avatar, licence)
       VALUES (?, 'Prachatice', 'Jan', ?, 40, 'zedník', 'pohodar', ?, '{}', ?)`,
    ).bind(`r${i}`, `Sudí${i}`, 20 + 3 * i, i < 8 ? "C" : i < 16 ? "B" : "A")),
  ]);
  const rounds = Object.keys(OFFSET).flatMap((l) => Array.from({ length: WEEKS }, (_, i) => [l, i + 1] as const));
  await db.batch(rounds.map(([l, w]) => db.prepare(
    "INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at) VALUES (?, ?, 1, ?, 'thursday', ?)",
  ).bind(cal(l, w), l, w, dayOf(l, w))));
  await db.batch(rounds.flatMap(([l, w]) => [["a", "b"], ["c", "d"]].map(([h, a]) => db.prepare(
    "INSERT INTO matches (id, league_id, calendar_id, home_team_id, away_team_id, status) VALUES (?, ?, ?, ?, ?, 'scheduled')",
  ).bind(`${l}-${w}-${h}`, l, cal(l, w), `${l}-${h}`, `${l}-${a}`))));
});

const move = (over: Partial<MoveOpts> = {}) => moveToU21(db, {
  leagueId: TOP, seasonNumber: 1, district: "Prachatice", refereeId: "r20", reason: "Potřebuje se rozpískat.",
  teamId: `${TOP}-a`, userId: "u-boss", gameDate: DAY, ...over,
});
const refereesOf = async (league: string, week: number) => (await db.prepare("SELECT referee_id FROM matches WHERE calendar_id = ?")
  .bind(cal(league, week)).all<{ referee_id: string | null }>()).results.map((r) => r.referee_id);
const draw = async (week: number) => {
  for (const league of [LOWER, TOP, U_LOWER, U_TOP]) await delegateRefereesForCalendar(db, cal(league, week));
};
/** Odehraje kolo a dá všem jeho zápasům stejnou známku. */
const play = async (league: string, week: number, grade = 2) => {
  await db.batch([
    db.prepare("UPDATE matches SET status = 'simulated', referee_grade = ? WHERE calendar_id = ?").bind(grade, cal(league, week)),
    db.prepare("UPDATE season_calendar SET status = 'simulated' WHERE id = ?").bind(cal(league, week)),
  ]);
  return settleU21Terms(db, cal(league, week));
};
const status = async (id = "r20") => (await db.prepare("SELECT status FROM competition_referee_u21_terms WHERE referee_id = ? ORDER BY rowid DESC")
  .bind(id).first<{ status: string }>())?.status;
const trust = async (id = "r20") => (await trustOf(db, "u-boss")).get(id)?.trust ?? 0;
const notes = async () => (await db.prepare("SELECT title, body FROM notifications").all<{ title: string; body: string }>()).results;

describe("jak dlouho trest běží", () => {
  it("osm kol od prvního, které los ještě neobsadil", async () => {
    await draw(1);
    expect(await u21Window(db, TOP, 1)).toEqual({ fromWeek: 2, untilWeek: 9, untilAt: dayOf(TOP, 9), rounds: 8 });
  });

  it("na konci sezóny jen kola, která zbývají, a potom už nejde dát", async () => {
    await db.prepare("UPDATE season_calendar SET status = 'simulated' WHERE game_week <= 9").run();
    expect(await u21Window(db, LOWER, 1)).toEqual({ fromWeek: 10, untilWeek: 12, untilAt: dayOf(TOP, 12), rounds: 3 });
    await db.prepare("UPDATE season_calendar SET status = 'simulated'").run();
    expect(await u21Window(db, TOP, 1)).toBeNull();
    expect(await move()).toMatchObject({ ok: false });
  });
});

describe("los", () => {
  it("dospělé nepíská v žádné soutěži okresu a na U21 má každé kolo právě jeden zápas", async () => {
    expect(await move()).toMatchObject({ ok: true, fromWeek: 1, untilWeek: 8 });
    for (let week = 1; week <= 6; week++) {
      await draw(week);
      const seniors = [...await refereesOf(TOP, week), ...await refereesOf(LOWER, week)];
      const youth = [...await refereesOf(U_TOP, week), ...await refereesOf(U_LOWER, week)];
      expect(seniors).not.toContain("r20");
      expect(youth.filter((r) => r === "r20"), `kolo ${week}`).toHaveLength(1);
      expect([...seniors, ...youth]).not.toContain(null);
    }
  });

  it("jeden zápas za kolo má, i když se čísla kol obou soutěží U21 rozejdou", async () => {
    await db.prepare("UPDATE season_calendar SET game_week = game_week + 4 WHERE league_id = ?").bind(U_LOWER).run();
    await move();
    for (let week = 1; week <= 4; week++) {
      await draw(week);
      const youth = [...await refereesOf(U_TOP, week), ...await refereesOf(U_LOWER, week)];
      expect(youth.filter((r) => r === "r20"), `kolo ${week}`).toHaveLength(1);
    }
  });

  it("po posledním kole trestu ho los bere zase i k dospělým", async () => {
    await move();
    expect(await movedToU21(db, TOP, 1, dayOf(TOP, 8))).toEqual(new Set(["r20"]));
    expect(await movedToU21(db, LOWER, 1, dayOf(LOWER, 8))).toEqual(new Set(["r20"]));
    expect(await movedToU21(db, TOP, 1, dayOf(TOP, 9))).toEqual(new Set());
  });

  it("nejde ho poslat ani jako náhradu na rozlosované kolo", async () => {
    await draw(1);
    const round: OpenRound = { calendarId: cal(TOP, 1), leagueId: TOP, gameWeek: 1, seasonNumber: 1, scheduledAt: dayOf(TOP, 1), matches: 2 };
    const free = await freeForRound(db, TOP, 1, "Prachatice", round);
    const target = [...free][0];
    expect(await move({ refereeId: target })).toMatchObject({ ok: true });
    expect(await freeForRound(db, TOP, 1, "Prachatice", round)).toEqual(new Set([...free].filter((id) => id !== target)));
  });

  it("zápas, který už mu los dal, dopíská", async () => {
    await draw(1);
    const drawn = (await refereesOf(TOP, 1))[0]!;
    await move({ refereeId: drawn });
    await draw(1);
    expect(await refereesOf(TOP, 1)).toContain(drawn);
  });

  it("okres bez trestu losuje pořád stejně", async () => {
    await draw(1);
    const before = await refereesOf(U_TOP, 1);
    await db.prepare("UPDATE matches SET referee_id = NULL").run();
    await draw(1);
    expect(await refereesOf(U_TOP, 1)).toEqual(before);
  });
});

describe("návrat", () => {
  const youthRounds = async (grades: number[]) => {
    await move();
    const settled: number[] = [];
    for (const [i, grade] of grades.entries()) {
      await draw(i + 1);
      settled.push(await play(U_LOWER, i + 1, grade) + await play(U_TOP, i + 1, grade));
    }
    return settled;
  };

  it("po čtyřech zápasech s průměrem 2,50 se vrací, důvěra je −15 a komisař dostane zprávu", async () => {
    expect(await youthRounds([3, 2, 3, 2])).toEqual([0, 0, 0, 1]);
    expect(await status()).toBe("returned");
    expect(await trust()).toBe(-15);
    expect(await movedToU21(db, TOP, 1)).toEqual(new Set());
    expect(await notes()).toEqual([{ title: "Rozhodčí se vrací k dospělým", body: "Jan Sudí20: poslední 4 zápasy na U21 s průměrem 2,50." }]);
  });

  it("tři zápasy nestačí, ani výborné", async () => {
    expect(await youthRounds([1, 1, 1])).toEqual([0, 0, 0]);
    expect(await status()).toBe("active");
    expect(await activeU21Terms(db, TOP, 1)).toMatchObject([{ refereeId: "r20", played: 3, average: 1, untilWeek: 8, reason: "Potřebuje se rozpískat." }]);
  });

  it("horší průměr ho nechá na U21 a rozhodují vždy poslední čtyři zápasy", async () => {
    expect(await youthRounds([4, 3, 3, 3, 2, 2])).toEqual([0, 0, 0, 0, 0, 1]);
    expect(await trust()).toBe(-15);
  });

  it("zápasy odpískané před trestem se nepočítají", async () => {
    for (let week = 1; week <= 3; week++) {
      await db.prepare("UPDATE matches SET referee_id = 'r20' WHERE id = ?").bind(`${U_TOP}-${week}-a`).run();
      await play(U_TOP, week, 1);
    }
    await db.prepare("UPDATE season_calendar SET status = 'simulated' WHERE game_week <= 3").run();
    await move({ gameDate: at(3 * 4 + 3) });
    await draw(4);
    expect(await play(U_LOWER, 4, 1) + await play(U_TOP, 4, 1)).toBe(0);
    expect(await activeU21Terms(db, TOP, 1)).toMatchObject([{ played: 1 }]);
  });

  it("koho mezitím vyškrtli, tomu trest skončí potichu a k dospělým se nehlásí", async () => {
    await move();
    await db.prepare(
      "INSERT INTO competition_referee_bans (id, league_id, referee_id, season_number, until_season, reason) VALUES ('b20', ?, 'r20', 1, 1, 'zkouška')",
    ).bind(TOP).run();
    await draw(1);
    expect(await play(U_LOWER, 1, 1) + await play(U_TOP, 1, 1)).toBe(0);
    expect(await status()).toBe("expired");
    expect(await notes()).toEqual([]);
    expect(await trust()).toBe(-25);
  });

  it("nejpozději po osmém kole řídící soutěže, důvěra se nevrací", async () => {
    await move();
    await play(LOWER, 8);
    await play(TOP, 7);
    expect(await status()).toBe("active");
    expect(await play(TOP, 8)).toBe(1);
    expect(await status()).toBe("expired");
    expect(await trust()).toBe(-25);
    expect(await notes()).toEqual([{ title: "Rozhodčí se vrací k dospělým", body: "Jan Sudí20: trest na U21 doběhl." }]);
    expect(await play(TOP, 8)).toBe(0);
  });
});

describe("meze", () => {
  it("dvakrát za sezónu", async () => {
    expect(await move()).toMatchObject({ ok: true, remaining: 1 });
    expect(await move({ refereeId: "r21" })).toMatchObject({ ok: true, remaining: 0 });
    expect(await move({ refereeId: "r22" })).toEqual({ ok: false, reason: "Na U21 jde za sezónu přeřadit nejvýš dva rozhodčí a oba už jsi využil." });
  });

  it("na listině pro dospělé musí zbýt osmnáct", async () => {
    await db.prepare("UPDATE referees SET status = 'retired' WHERE id IN ('r0','r1','r2','r3','r4')").run();
    expect(await usableForWeek(db, TOP, 1, "Prachatice", 1)).toBe(19);
    expect(await move()).toMatchObject({ ok: true });
    expect(await usableForWeek(db, TOP, 1, "Prachatice", 1)).toBe(18);
    expect(await countUsable(db, TOP, 1, "Prachatice")).toBe(18);
    expect((await move({ refereeId: "r21" }) as { reason: string }).reason).toContain("zbylo jen 17");
  });

  it("nejde na vyškrtnutého, na sudího se stopkou, s licencí C ani podruhé naráz", async () => {
    await db.batch([
      db.prepare("INSERT INTO competition_referee_bans (id, league_id, referee_id, season_number, until_season, reason, source) VALUES ('b', ?, 'r16', 1, 1, 'x', 'komise')").bind(TOP),
      db.prepare("INSERT INTO competition_referee_suspensions (id, league_id, referee_id, season_number, from_week, until_week, reason, game_date) VALUES ('p', ?, 'r17', 1, 2, 4, 'x', ?)").bind(TOP, DAY),
    ]);
    await move();
    const reasons = [];
    for (const refereeId of ["r16", "r17", "r1", "r20", "nobody"]) reasons.push((await move({ refereeId }) as { reason?: string }).reason);
    expect(reasons).toEqual([
      "Z listiny je vyškrtnutý, ligu dospělých letos už nepíská.",
      "Nejdřív mu musí doběhnout stopka, má ji do 4. kola.",
      "S licencí C má pískat jen U21, trest by nic nezměnil.",
      "Na U21 už je.",
      "Takový rozhodčí na listině není.",
    ]);
    expect(await trust("r16")).toBe(0);
  });

  it("dvojklik zapíše jeden trest a důvěru strhne jednou", async () => {
    const both = await Promise.all([move(), move()]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await trust()).toBe(-25);
  });
});

describe("pohár a turnaje v okrese", () => {
  it("přeskočí ho, dokud trest běží, a loňský trest už ne", async () => {
    await move();
    expect(await movedInDistrict(db, "Prachatice")).toEqual(new Set(["r20"]));
    expect(await movedInDistrict(db, "Strakonice")).toEqual(new Set());
    await db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at) VALUES ('new', ?, 2, 1, 'thursday', ?)").bind(TOP, at(1)).run();
    expect(await movedInDistrict(db, "Prachatice")).toEqual(new Set());
  });
});
