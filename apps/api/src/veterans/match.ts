/**
 * Zápas dvou výběrů: běžný zápasový engine na neutrální půdě s hráči z různých klubů. Výsledek i všechno, co zápas
 * udělá s hráči a co za ně dostanou kluby (peníze, přízeň obce, SMS), se zapíše v jedné dávce, takže utnutý ani
 * opakovaný běh nic nezdvojí ani nevynechá. Karty, forma a statistiky zůstávají jen tady, do ligy se nic nepočítá.
 */

import { pickAutoEleven } from "@okresni-masina/shared";
import { buildCupLineupData, cupTieWeather } from "../cup/cup";
import { generateMatchCommentary } from "../engine/commentary";
import { simulateMatch } from "../engine/simulation";
import type { MatchPlayer, TeamSetup } from "../engine/types";
import { doneSteps, runOnce } from "../events/event-steps";
import { createRng } from "../generators/rng";
import { seedOf } from "../golden-carp/store";
import { injuryDaysFromMatch } from "../injuries/injury-generator";
import { typZraneniZPopisu, zavaznostZeDnu } from "../injuries/injury-types";
import { logger } from "../lib/logger";
import { buildMatchPlayers } from "../multiplayer/match-runner";
import { postMatchPlayers, postMatchPlayerStatements } from "../multiplayer/post-match-players";
import { experienceGainChance } from "../skills/training";
import { calculatePlayerRatings, playedRoster } from "../stats/update-stats";
import { readLineup } from "./lineup";
import { clubReport } from "./match-message";
import { clubMessageStmts, notifyClub } from "./notify";
import { APPEARANCE_FEE, FAVOR_PER_START } from "./rules";
import { CUP_TITLE, HUMAN_CLUB, M, SELECT_SQUAD, type SquadRow, type VeteranEnv, type VeteranMatchRow } from "./store";
import { loadSquadState } from "./travel";

const MIN_PLAYERS = 7;
/** Engine podle návštěvy počítá atmosféru. Na neutrální půdě je stejná pro oba výběry a nikde se neukazuje. */
const CROWD = 150;

interface PlayerRow extends Record<string, unknown> {
  id: string; first_name: string; last_name: string; age: number; position: string; overall_rating: number;
  team_id: string; club: string; village_id: string; human: number;
}
const nameOf = (p: PlayerRow) => `${p.first_name} ${p.last_name}`;

interface Side {
  squadId: string;
  name: string;
  players: Map<string, PlayerRow>;
  idMap: Map<number, string>;
  setup: TeamSetup;
}

async function buildSide(db: D1Database, squad: SquadRow | null, engineTeamId: 1 | 2, day: string): Promise<Side> {
  const ids = squad ? (await loadSquadState(db, squad, day)).going : [];
  // Ligová stopka za karty tady neplatí.
  const rows = !ids.length ? [] : (await db.prepare(
    `SELECT p.*, 0 AS suspended_matches, t.name AS club, t.village_id, (${HUMAN_CLUB}) AS human
       FROM players p JOIN teams t ON t.id = p.team_id JOIN leagues l ON l.id = t.league_id WHERE p.id IN (${ids.map(() => "?").join(",")}) ORDER BY p.overall_rating DESC, p.id`,
  ).bind(...ids).all<PlayerRow>()).results;
  const saved = readLineup(squad?.lineup ?? null);
  const eleven = saved
    ? { formation: saved.formation, picks: saved.starters }
    : pickAutoEleven(rows.map((r) => ({ id: r.id, position: r.position, rating: r.overall_rating })));
  const build = await buildMatchPlayers(db, squad?.id ?? "", JSON.stringify(eleven.picks), engineTeamId === 1 ? 0 : 100, undefined, { results: rows });
  const lineup = build.players;
  const subs = lineup.splice(11);
  return {
    squadId: squad?.id ?? "", name: squad?.name ?? "", players: new Map(rows.map((r) => [r.id, r])), idMap: build.idMap,
    setup: {
      teamId: engineTeamId, teamName: squad?.name ?? "", lineup, subs,
      formation: eleven.formation, tactic: saved?.tactic ?? "balanced", hardness: saved?.hardness ?? "normal",
    },
  };
}

/** Sestava do detailu zápasu. U každého hráče je i klub, za který hraje ligu. */
function lineupData(side: Side, lineup: MatchPlayer[], bench: MatchPlayer[]) {
  const data = buildCupLineupData(lineup, bench, side.idMap, side.setup.formation ?? "", side.setup.tactic, side.setup.hardness ?? "normal");
  const withClub = (p: { id: string }) => ({ ...p, clubId: side.players.get(p.id)?.team_id ?? null, club: side.players.get(p.id)?.club ?? "" });
  return { ...data, starters: data.starters.map(withClub), subs: data.subs.map(withClub) };
}

/** Obec si klubu cení víc za každý start jeho hráče a do kroniky přibude, kdo hrál. */
function favorStatements(db: D1Database, starters: readonly PlayerRow[], squad: string, day: string, at: string): D1PreparedStatement[] {
  const { team_id: teamId, village_id: villageId } = starters[0];
  const names = starters.map(nameOf);
  return [
    db.prepare("INSERT OR IGNORE INTO village_team_favor (id, village_id, team_id, official_id, favor, trust, updated_at) VALUES (?, ?, ?, NULL, 50, 50, ?)")
      .bind(crypto.randomUUID(), villageId, teamId, at),
    db.prepare("UPDATE village_team_favor SET favor = MIN(100, favor + ?), last_interaction_at = ?, updated_at = ? WHERE team_id = ? AND official_id IS NULL")
      .bind(FAVOR_PER_START * starters.length, at, at, teamId),
    db.prepare(
      `INSERT INTO village_history (id, village_id, team_id, official_id, event_type, description, impact, game_date, created_at)
       VALUES (?, ?, ?, NULL, 'veterans', ?, NULL, ?, ?)`,
    ).bind(crypto.randomUUID(), villageId, teamId, `${names.join(" a ")} ${names.length > 1 ? "hráli" : "hrál"} za výběr ${squad}. Obec je na to hrdá.`, day, at),
  ];
}

/** Odehraje zápas a zapíše následky. false = už byl odehraný, nebo se soutěž mezitím zrušila. */
export async function playVeteranMatch(env: VeteranEnv, matchId: string, now: Date): Promise<boolean> {
  const db = env.DB;
  const m = await db.prepare("SELECT m.* FROM veteran_matches m JOIN veteran_cups c ON c.id = m.cup_id AND c.status = 'playing' WHERE m.id = ?")
    .bind(matchId).first<VeteranMatchRow>();
  const step = `match:${matchId}`;
  if (!m || m.status === "simulated" || (await doneSteps(db, m.cup_id)).has(step)) return false;

  const squadRow = (id: string) => db.prepare(`${SELECT_SQUAD} WHERE s.id = ?`).bind(id).first<SquadRow>();
  const [homeSquad, awaySquad] = await Promise.all([squadRow(m.home_squad_id), squadRow(m.away_squad_id)]);
  const day = m.kickoff_at.slice(0, 10);
  const [home, away] = await Promise.all([buildSide(db, homeSquad, 1, day), buildSide(db, awaySquad, 2, day)]);
  const weather = await cupTieWeather(db, m.kickoff_at, m.id);
  const save = (columns: Record<string, string | number | null>) => db.prepare(
    `UPDATE veteran_matches SET status = 'simulated', simulated_at = ?, weather = ?, ${Object.keys(columns).map((c) => `${c} = ?`).join(", ")} WHERE id = ?`,
  ).bind(now.toISOString(), weather, ...Object.values(columns), m.id);

  // Kdo nedá dohromady ani sedm hráčů, prohrává kontumačně 0:3.
  const enough = (side: Side) => side.setup.lineup.length >= MIN_PLAYERS;
  if (!enough(home) || !enough(away)) {
    logger.warn({ module: M }, `zápas ${m.id}: málo hráčů (${home.setup.lineup.length} a ${away.setup.lineup.length}), kontumace`);
    return runOnce(db, m.cup_id, step, [save({ home_score: enough(home) ? 3 : 0, away_score: enough(away) ? 3 : 0 })]);
  }

  // Engine z lavičky vyndává ty, kdo šli na hřiště, sestavy si proto schováme předem.
  const homeLineup = lineupData(home, home.setup.lineup.map((p) => ({ ...p })), home.setup.subs.map((p) => ({ ...p })));
  const awayLineup = lineupData(away, away.setup.lineup.map((p) => ({ ...p })), away.setup.subs.map((p) => ({ ...p })));
  const bench = [...home.setup.subs, ...away.setup.subs];
  const rng = createRng(seedOf(m.id));
  const result = simulateMatch(rng, { home: home.setup, away: away.setup, weather, isHomeAdvantage: false, attendance: CROWD });

  const idMap = new Map([...home.idMap, ...away.idMap]);
  const roster = playedRoster(result, bench, 1, 2);
  const ratings = calculatePlayerRatings(result.events, idMap, 1, result.homeScore, result.awayScore, roster.positions, roster.teams, result.playerMinutes);
  const playerOf = (id: string) => (home.players.get(id) ?? away.players.get(id))!;
  const goalsOf = (id: string) => result.events.filter((e) => e.type === "goal" && idMap.get(e.playerId) === id).length;

  const played = postMatchPlayers(result, { teamId: home.squadId, idMap: home.idMap }, { teamId: away.squadId, idMap: away.idMap });
  const injuries = result.events.filter((e) => e.type === "injury").flatMap((event) => {
    const id = idMap.get(event.playerId);
    return id ? [{ player: playerOf(id), description: event.detail ?? "zranění", days: injuryDaysFromMatch(rng, event, result) }] : [];
  });
  const minutesOf = new Map(Object.entries(result.playerMinutes).map(([engineId, m]) => [idMap.get(Number(engineId)) ?? "", Math.round((m.left ?? 90) - m.entered)]));
  // Zkušenost se sbírá jako v poháru.
  const wiser = played.filter((p) => (rng.random() < experienceGainChance(minutesOf.get(p.dbId) ?? 0, "cup", playerOf(p.dbId).age)));
  const clubs = [home, away].flatMap((side) => {
    const own = played.filter((p) => p.teamId === side.squadId).map((p) => playerOf(p.dbId));
    return [...new Set(own.map((p) => p.team_id))].map((teamId) => ({
      teamId, side, players: own.filter((p) => p.team_id === teamId), hurt: injuries.filter((i) => i.player.team_id === teamId),
    }));
  });
  const humans = clubs.filter((c) => c.players[0].human);
  const report = ({ teamId, side, players, hurt }: (typeof clubs)[number]) => {
    const isHome = side === home;
    return clubMessageStmts(db, m.cup_id, teamId, clubReport({
      squad: side.name, opponent: isHome ? away.name : home.name,
      ours: isHome ? result.homeScore : result.awayScore, theirs: isHome ? result.awayScore : result.homeScore,
      players: players.map((p) => ({ name: nameOf(p), minutes: minutesOf.get(p.id) ?? 0, goals: goalsOf(p.id), injury: hurt.find((i) => i.player.id === p.id) ?? null })),
      fee: APPEARANCE_FEE * players.length, seed: m.round,
    }), { type: "guide", href: `/zapas/${m.id}`, label: "Otevřít zápas" });
  };

  const fresh = await runOnce(db, m.cup_id, step, [
    save({
      home_score: result.homeScore, away_score: result.awayScore,
      // Engine čísluje hráče po svém, `dbId` říká, kdo to ve hře opravdu je.
      events: JSON.stringify(result.events.map((e) => ({ ...e, dbId: idMap.get(e.playerId) ?? null }))),
      commentary: JSON.stringify(generateMatchCommentary(rng, result.events, home.name, away.name)), player_ratings: JSON.stringify(ratings),
      home_lineup_data: JSON.stringify(homeLineup), away_lineup_data: JSON.stringify(awayLineup), possession_home: result.possessionHome,
    }),
    ...postMatchPlayerStatements(db, played.map((p) => ({ ...p, teamId: playerOf(p.dbId).team_id })),
      { source: "match", description: `${CUP_TITLE} (${result.homeScore}:${result.awayScore})` }),
    ...injuries.map((i) => db.prepare(
      // Bez `match_id`: cizí klíč míří na ligové zápasy, tenhle tam není.
      "INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), i.player.id, i.player.team_id, typZraneniZPopisu(i.description), i.description, zavaznostZeDnu(i.days), i.days, i.days)),
    ...played.flatMap((p) => {
      const player = playerOf(p.dbId);
      return [
        // Kdo se do výběru dostal až dnes, ještě řádek nemá.
        db.prepare(
          `INSERT INTO veteran_players (squad_id, player_id, team_id, position, apps, goals) VALUES (?, ?, ?, ?, 1, ?)
           ON CONFLICT (squad_id, player_id) DO UPDATE SET apps = apps + 1, goals = goals + excluded.goals`,
        ).bind(p.teamId, p.dbId, player.team_id, player.position, goalsOf(p.dbId)),
        db.prepare(
          `INSERT INTO transactions (id, team_id, type, amount, balance_after, description, reference_id, game_date)
           SELECT ?, id, 'veteran_fee', ?, budget + ?, ?, ?, ? FROM teams WHERE id = ?`,
        ).bind(`${m.id}:${p.dbId}`, APPEARANCE_FEE, APPEARANCE_FEE, `${CUP_TITLE}: ${nameOf(player)} hrál za výběr ligy`, m.id, day, player.team_id),
        db.prepare("UPDATE teams SET budget = budget + ? WHERE id = ?").bind(APPEARANCE_FEE, player.team_id),
      ];
    }),
    ...wiser.map((p) => db.prepare("UPDATE players SET skills = json_set(skills, '$.experience', MIN(100, COALESCE(json_extract(skills, '$.experience'), 0) + 1)) WHERE id = ?").bind(p.dbId)),
    ...clubs.flatMap((c) => favorStatements(db, c.players, c.side.name, day, now.toISOString())),
    ...humans.flatMap(report),
  ]);
  if (!fresh) return false;
  logger.info({ module: M }, `${home.name} ${result.homeScore}:${result.awayScore} ${away.name}, zranění ${injuries.length}`);

  // Upozornění jen kvůli zranění, výsledek počká, až manažer otevře Telefon.
  for (const c of humans.filter((x) => x.hurt.length)) {
    await notifyClub(env, m.cup_id, c.teamId, { title: "🚑 Zranění ve výběru veteránů", body: c.hurt.map((i) => `${nameOf(i.player)}, ${i.description}.`).join(" ") });
  }
  return true;
}
