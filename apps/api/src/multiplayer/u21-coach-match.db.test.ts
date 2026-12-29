/**
 * Zápas U21 s trenérem U21 nad skutečnou databází: taktika, kapitán a pomoc týmu. Kluci ze `seedU21Team`
 * jsou všichni záložníci, takže se tu zároveň hraje bez brankáře.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TACTIC_MODS } from "../engine/tactics";
import { createTeam } from "../engine/test-helpers/lineup";
import { applyManagerMatchBonus } from "../season/manager-match-bonus";
import { clearDistrictDb, createDistrictDb, seedClub, seedMatch, seedU21Coach, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { playRoundMatches } from "./match-runner";
import { applyU21Coach } from "./u21-coach-match";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const LEAGUE = "l-Prachatice-u21";
const DAY = "2027-01-12";

let ctx: DistrictTestDb;
let db: D1Database;

interface SavedLineup { formation: string; tactic: string; hardness: string; captain_id: string | null }
interface MatchLineup { starters: { id: string }[]; subs: { id: string }[]; tactic: string; hardness: string; captainId: string | null }

const savedLineup = (matchId: string, teamId: string) => db.prepare("SELECT formation, tactic, hardness, captain_id FROM lineups WHERE calendar_id = ? AND team_id = ?")
  .bind(`cal-${matchId}`, teamId).first<SavedLineup>().then((r) => r!);
const matchLineups = async (matchId: string): Promise<{ status: string; home: MatchLineup; away: MatchLineup }> => {
  const row = (await db.prepare("SELECT status, home_lineup_data, away_lineup_data FROM matches WHERE id = ?").bind(matchId)
    .first<{ status: string; home_lineup_data: string; away_lineup_data: string }>())!;
  return { status: row.status, home: JSON.parse(row.home_lineup_data), away: JSON.parse(row.away_lineup_data) };
};
/** Kdo z jedenáctky zápasu má největší autoritu. */
const strongestVoice = async (lineup: MatchLineup) => {
  const ids = lineup.starters.map((p) => p.id);
  return (await db.prepare(`SELECT id FROM players WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY json_extract(personality, '$.leadership') DESC, age DESC LIMIT 1`)
    .bind(...ids).first<{ id: string }>())!.id;
};

/** Kolo je zamčené a zápas čeká na odehrání, stejně jako když ho vezme fronta. */
const kickOff = async (id: string, runDb = db) => {
  await db.batch([
    db.prepare("UPDATE season_calendar SET status = 'lineup_locked' WHERE id = ?").bind(`cal-${id}`),
    db.prepare("UPDATE matches SET status = 'lineups_open' WHERE id = ?").bind(id),
  ]);
  await playRoundMatches(runDb, `cal-${id}`);
  return matchLineups(id);
};
const play = async (id: string, home: string, away: string) => {
  await seedMatch(db, { id, day: DAY, home, away, leagueId: LEAGUE });
  return kickOff(id);
};

/** Jak silný je trenér U21 klubu `club`. */
const setSkill = (skill: number) => db.prepare("UPDATE staff_members SET coaching = ?, judgement = ? WHERE id = 'club-coach'").bind(skill, skill).run();

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 180_000);
beforeEach(async () => {
  await clearDistrictDb(db);
  for (const id of ["club", "rival", "small"]) await seedClub(db, { id, players: 2 });
  await seedClub(db, { id: "robot", userId: "ai", players: 2 });
  for (const id of ["club", "rival", "robot"]) await seedU21Team(db, id, { players: 15 });
  await seedU21Team(db, "small", { players: 6 });
  // Autorita roste s číslem kluka, hodnocení klesá: ten s největší autoritou sedí na lavičce.
  await db.prepare(
    `UPDATE players SET overall_rating = 60 - CAST(substr(id, instr(id, '-y') + 2) AS INTEGER),
       personality = json_set(personality, '$.leadership', 40 + CAST(substr(id, instr(id, '-y') + 2) AS INTEGER)) WHERE id LIKE '%-y%'`,
  ).run();
  for (const id of ["club", "robot", "small"]) await seedU21Coach(db, id);
}, 60_000);
afterAll(async () => { await ctx?.dispose(); });

describe("trenér U21 v zápase", () => {
  it.each([
    ["doma u lidského klubu", "m-home", "club-u21", "rival-u21", "home"],
    ["venku u lidského klubu", "m-away", "rival-u21", "club-u21", "away"],
    ["u AI klubu", "m-ai", "robot-u21", "rival-u21", "home"],
  ] as const)("vybere taktiku a kapitána %s, soupeř bez trenéra hraje jako dřív", async (_, id, home, away, side) => {
    const match = await play(id, home, away);
    expect(match.status).toBe("simulated");
    const other = side === "home" ? "away" : "home";
    const coached = await savedLineup(id, side === "home" ? home : away);

    // Nejsilnější trenér u vyrovnaných jedenáctek vybírá držení míče, nic jiného nepřinese víc.
    expect(coached).toMatchObject({ tactic: "possession", hardness: "normal", captain_id: await strongestVoice(match[side]) });
    expect(match[side]).toMatchObject({ tactic: "possession", hardness: "normal", captainId: coached.captain_id });
    expect(match[side].starters).toHaveLength(11);

    expect(await savedLineup(id, side === "home" ? away : home)).toMatchObject({ tactic: "balanced", hardness: "normal", captain_id: null });
    expect(match[other]).toMatchObject({ tactic: "balanced", captainId: null });
  });

  it("zápas přerušený těsně před uložením se dohraje se stejnou taktikou i kapitánem", async () => {
    await seedMatch(db, { id: "m-cut", day: DAY, home: "club-u21", away: "rival-u21", leagueId: LEAGUE });
    let beforeCut: Promise<SavedLineup> | undefined;
    const cutOnce = new Proxy(db, {
      get(target, key) {
        if (key !== "prepare") return typeof target[key as keyof D1Database] === "function" ? (target[key as keyof D1Database] as () => unknown).bind(target) : undefined;
        return (sql: string) => {
          if (beforeCut || !/UPDATE matches\s+SET status/.test(sql)) return target.prepare(sql);
          beforeCut = savedLineup("m-cut", "club-u21");
          throw new Error("běh utnutý před uložením výsledku");
        };
      },
    });
    const match = await kickOff("m-cut", cutOnce);
    expect(match.status).toBe("simulated");
    const saved = await savedLineup("m-cut", "club-u21");
    expect(saved).toEqual(await beforeCut);
    expect(match.home).toMatchObject({ tactic: saved.tactic, captainId: saved.captain_id });
  });

  it("slabý trenér volí v každém zápase jinak, ale v tom samém pokaždé stejně", async () => {
    await setSkill(0);
    const { lineup } = createTeam(1, "Doma U21", 35);
    const choose = (calendarId: string) => applyU21Coach(db, { teamId: "club-u21", calendarId, lineup, formation: "4-4-2", diff: 0, idMap: new Map() });
    const repeated = await Promise.all(Array.from({ length: 6 }, () => choose("cal-same")));
    expect(new Set(repeated.map((c) => c?.tactic)).size).toBe(1);
    const various = await Promise.all(Array.from({ length: 12 }, (_, i) => choose(`cal-${i}`)));
    expect(new Set(various.map((c) => c?.tactic)).size).toBeGreaterThan(1);
    await setSkill(20);
  });

  it("s míň než jedenácti kluky zápas proběhne a kapitán je jeden z nich", async () => {
    const match = await play("m-small", "small-u21", "rival-u21");
    expect(match.status).toBe("simulated");
    expect(match.home.starters.length).toBeLessThan(11);
    expect(Object.keys(TACTIC_MODS)).toContain(match.home.tactic);
    expect(match.home.starters.map((p) => p.id)).toContain(match.home.captainId);
  });
});

describe("pomoc trenéra U21 týmu", () => {
  const helped = async (teamId: string) => {
    const player = { passing: 40, defense: 40, morale: 50 };
    await applyManagerMatchBonus(db, teamId, [[player]]);
    return player;
  };
  it("nejsilnější zvedá tým jako trenér áčka se 70, nejslabší nic nezhorší", async () => {
    await setSkill(20);
    const best = await helped("club-u21");
    await db.prepare("UPDATE managers SET tactics = 70, motivation = 70 WHERE team_id = 'rival'").run();
    expect(best).toEqual(await helped("rival"));
    expect(best).toEqual({ passing: 42, defense: 42, morale: 54 });

    await setSkill(0);
    expect(await helped("club-u21")).toEqual({ passing: 40, defense: 40, morale: 50 });
    await setSkill(20);
  });

  it("bez trenéra U21 se nemění nic a áčku pomáhá dál jen trenér klubu", async () => {
    expect(await helped("rival-u21")).toEqual({ passing: 40, defense: 40, morale: 50 });
    await db.prepare("UPDATE managers SET tactics = 40, motivation = 40 WHERE team_id = 'club'").run();
    expect(await helped("club")).toEqual({ passing: 40, defense: 40, morale: 51 });
  });
});

describe("reputace U21 po zápase", () => {
  it("pátá výhra v řadě zvedne vítěze a srazí poraženého hned po dohrání", async () => {
    for (const id of ["strong", "weak"]) {
      await seedClub(db, { id, players: 0 });
      await seedU21Team(db, id, { players: 14 });
    }
    await db.prepare(
      `UPDATE players SET overall_rating = 95, physical = '{"stamina":95,"strength":95}',
         skills = '{"speed":95,"technique":95,"shooting":95,"passing":95,"heading":95,"defense":95,"goalkeeping":95,"vision":95,"creativity":95,"setPieces":95}' WHERE team_id = 'strong-u21'`,
    ).run();
    for (let i = 1; i <= 4; i++) {
      await seedMatch(db, { id: `won-${i}`, day: `2027-01-0${i}`, home: "strong-u21", away: "weak-u21", leagueId: LEAGUE, status: "simulated" });
      await db.prepare("UPDATE matches SET home_score = 1, away_score = 0, simulated_at = ? WHERE id = ?").bind(`2020-01-0${i}T17:00:00.000Z`, `won-${i}`).run();
    }
    await play("fifth", "strong-u21", "weak-u21");
    const score = await db.prepare("SELECT home_score - away_score AS lead FROM matches WHERE id = 'fifth'").first<{ lead: number }>();
    expect(score!.lead).toBeGreaterThan(0);
    expect((await db.prepare("SELECT team_id, delta, source FROM reputation_log WHERE team_id IN ('strong-u21', 'weak-u21', 'strong', 'weak') ORDER BY team_id").all()).results)
      .toEqual([{ team_id: "strong-u21", delta: 2, source: "streak_win" }, { team_id: "weak-u21", delta: -2, source: "streak_loss" }]);
  });
});
