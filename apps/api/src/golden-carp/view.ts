/** O zlatého kapra: data pro stránku turnaje a pro záznam zápasu. */

import { createRng } from "../generators/rng";
import { scoutEffectiveness } from "../scouting/scout-work";
import { loadMatchLook, playerLook } from "../lib/match-look";
import { addDays, finalDay, GROUP_NAMES, pragueDay, VENUES } from "./calendar";
import { crowdLine, describeEvent } from "./commentary";
import { MATCH_MINUTES, playMatch, type HallPlayer, type HallSideState, type HallStyle, type Side, type VenueKey } from "./engine";
import { AWARDS, type AwardKey } from "./finish";
import { TEAMS, type CarpStage } from "./format";
import { PLACES, PRIZES, prizeMoney, SCALE_PRIZE, SPONSOR } from "./prizes";
import { INCIDENTS, openIncident } from "./incidents";
import { groupTables, isPlayingNow, loadCarpMatches, loadSquad, resolveRoster, splitField, type StoredSetup } from "./play";
import { hallNumber, keeperNumber } from "./roster";
import { countLines, type EventLine } from "./stats";
import { isAiClub, latestCarp, loadEntrants, type CarpMatchRow, type CarpRow, type EntrantRow } from "./store";

export interface Crest { pattern: string | null; primary: string | null; secondary: string | null; initials: string | null; symbol: string | null }
export interface ClubView { teamId: string; name: string; isAi: boolean; crest: Crest }

const CREST_SQL = `json_object('pattern', t.badge_pattern, 'primary', COALESCE(t.badge_primary_color, t.primary_color),
  'secondary', COALESCE(t.badge_secondary_color, t.secondary_color), 'initials', t.badge_initials, 'symbol', t.badge_symbol)`;

async function loadClubs(db: D1Database, carpId: string): Promise<Map<string, ClubView>> {
  const rows = await db.prepare(
    `SELECT t.id, t.name, t.user_id, ${CREST_SQL} AS crest FROM golden_carp_entries e JOIN teams t ON t.id = e.team_id WHERE e.carp_id = ? AND e.status = 'registered'`,
  ).bind(carpId).all<{ id: string; name: string; user_id: string | null; crest: string }>();
  return new Map(rows.results.map((r) => [r.id, { teamId: r.id, name: r.name, isAi: isAiClub(r), crest: JSON.parse(r.crest) as Crest }]));
}

export interface MatchView {
  id: string; bracket: string; stage: CarpStage; group: string | null; day: string; kickoffAt: string; venueKey: VenueKey; venue: string; quirk: string;
  home: ClubView; away: ClubView; status: "scheduled" | "done";
  homeScore: number | null; awayScore: number | null; homePens: number | null; awayPens: number | null; winnerTeamId: string | null;
}

function matchView(m: CarpMatchRow, clubs: Map<string, ClubView>): MatchView {
  const club = (id: string): ClubView => clubs.get(id) ?? { teamId: id, name: "Klub", isAi: false, crest: { pattern: null, primary: null, secondary: null, initials: null, symbol: null } };
  return {
    id: m.id, bracket: m.bracket, stage: m.stage, group: m.group_code, day: m.play_day, kickoffAt: m.kickoff_at, venueKey: m.venue, venue: VENUES[m.venue].name, quirk: VENUES[m.venue].quirk,
    home: club(m.home_team_id), away: club(m.away_team_id), status: m.status === "done" ? "done" : "scheduled",
    homeScore: m.home_score, awayScore: m.away_score, homePens: m.home_pens, awayPens: m.away_pens, winnerTeamId: m.winner_team_id,
  };
}

/** Zápasy jednoho klubu do Rozpisu, dokud se turnaj hraje. Potom zůstávají na stránce turnaje. */
export async function teamCarpMatches(db: D1Database, teamId: string): Promise<MatchView[]> {
  const carp = await latestCarp(db);
  if (!carp || carp.status === "registration" || carp.status === "finished") return [];
  const rows = await db.prepare("SELECT * FROM golden_carp_matches WHERE carp_id = ? AND (home_team_id = ? OR away_team_id = ?) ORDER BY kickoff_at")
    .bind(carp.id, teamId, teamId).all<CarpMatchRow>();
  if (rows.results.length === 0) return [];
  const clubs = await loadClubs(db, carp.id);
  return rows.results.map((m) => matchView(m, clubs));
}

/** Jak dobrý skaut je, slovy (stejné hranice jako jeho jistota u rozboru soupeře). */
function scoutLevel(eff: number): string {
  return eff >= 15 ? "má oko" : eff >= 10 ? "spolehlivý" : "občas se splete";
}

async function squadView(db: D1Database, carp: CarpRow, entry: EntrantRow) {
  const [squad, stats] = await Promise.all([
    loadSquad(db, carp.id, entry.team_id),
    db.prepare("SELECT player_id, matches, goals, assists, saves FROM golden_carp_players WHERE carp_id = ? AND team_id = ?").bind(carp.id, entry.team_id)
      .all<{ player_id: string; matches: number; goals: number; assists: number; saves: number }>(),
  ]);
  const byPlayer = new Map(stats.results.map((s) => [s.player_id, s]));
  return {
    roster: resolveRoster(entry, squad),
    /** Vlastní sestava na večerní zápas; null = stejná jako v poledne. */
    eveningRoster: entry.evening_roster ? resolveRoster(entry, squad, 2) : null,
    players: squad.map((p) => ({
      id: p.id, name: p.name, age: p.age, position: p.position, hall: hallNumber(p), keeper: keeperNumber(p), rating: p.overallRating, legs: Math.round(p.legs),
      matches: byPlayer.get(p.id)?.matches ?? 0, goals: byPlayer.get(p.id)?.goals ?? 0, assists: byPlayer.get(p.id)?.assists ?? 0,
    })).sort((a, b) => b.hall - a.hall),
  };
}

export async function carpOverview(db: D1Database, teamId: string, now: Date) {
  const carp = await latestCarp(db);
  if (!carp || carp.status === "planned") return { carp: null };
  const [entrants, clubs, matches, myEntry, scouts] = await Promise.all([
    loadEntrants(db, carp.id),
    loadClubs(db, carp.id),
    loadCarpMatches(db, carp.id),
    db.prepare(
      `SELECT e.*, t.name, t.user_id, COALESCE(t.reputation, 50) AS reputation, t.village_id, t.captain_id, NULL AS district
         FROM golden_carp_entries e JOIN teams t ON t.id = e.team_id WHERE e.carp_id = ? AND e.team_id = ?`,
    ).bind(carp.id, teamId).first<EntrantRow>(),
    db.prepare(
      `SELECT m.id, m.first_name, m.last_name, m.judgement, m.communication, s.task, COALESCE(s.days_worked, 0) AS days_worked
         FROM staff_members m LEFT JOIN golden_carp_scouts s ON s.staff_id = m.id AND s.carp_id = ? WHERE m.team_id = ? AND m.role = 'skaut' ORDER BY m.hired_at, m.id`,
    ).bind(carp.id, teamId).all<{ id: string; first_name: string; last_name: string; judgement: number; communication: number; task: string | null; days_worked: number }>(),
  ]);
  const drawn = carp.status === "groups" || carp.status === "knockout" || carp.status === "finished";
  const humans = entrants.filter((e) => !isAiClub(e));
  const inField = !!myEntry?.group_code;
  const views = matches.map((m) => matchView(m, clubs));
  const mine = views.filter((m) => m.home.teamId === teamId || m.away.teamId === teamId);
  const field = drawn ? entrants.filter((e) => e.group_code) : entrants;
  // Před prvním výsledkem by tabulka řadila podle pověsti klubu, postup se proto ještě neznačí.
  const toCarp = new Set(drawn && matches.some((m) => m.stage === "group" && m.status === "done") ? splitField(field, matches).carp.flat() : []);
  const alive = mine.some((m) => m.status !== "done") || carp.status === "groups";
  const purse = prizeMoney(carp.entry_fee);

  const [squad, playing, incident, awards, scorers] = await Promise.all([
    myEntry && myEntry.status === "registered" && carp.status !== "finished" && (!drawn || (inField && alive)) ? squadView(db, carp, myEntry) : null,
    inField ? isPlayingNow(db, carp.id, teamId, now) : false,
    inField ? openIncident(db, carp.id, teamId, now) : null,
    db.prepare("SELECT award, player_id, team_id, player_name, team_name, value FROM golden_carp_awards WHERE carp_id = ?").bind(carp.id)
      .all<{ award: AwardKey; player_id: string; team_id: string; player_name: string; team_name: string; value: number }>(),
    db.prepare(
      `SELECT g.player_id, p.first_name || ' ' || p.last_name AS name, g.team_id, t.name AS team, g.goals, g.assists, g.matches
         FROM golden_carp_players g JOIN players p ON p.id = g.player_id JOIN teams t ON t.id = g.team_id
        WHERE g.carp_id = ? AND g.goals > 0 ORDER BY g.goals DESC, g.assists DESC, g.matches, name LIMIT 15`,
    ).bind(carp.id).all<{ player_id: string; name: string; team_id: string; team: string; goals: number; assists: number; matches: number }>(),
  ]);

  return {
    now: now.toISOString(),
    carp: {
      id: carp.id, year: carp.year, status: carp.status, deadlineAt: carp.deadline_at, firstDay: carp.first_day, restDay: addDays(finalDay(carp.first_day), -1),
      finalDay: finalDay(carp.first_day), entryFee: carp.entry_fee, teamCount: TEAMS,
      prizes: { sponsor: SPONSOR, fromSponsor: purse.sponsor, total: purse.total, scale: SCALE_PRIZE, places: PLACES.map((p) => ({ ...p, prize: PRIZES[p.place].prize })) },
      winner: carp.winner_team_id ? clubs.get(carp.winner_team_id) ?? null : null,
      saladWinner: carp.salad_winner_team_id ? clubs.get(carp.salad_winner_team_id) ?? null : null,
      fate: carp.carp_fate, mascotName: carp.mascot_name,
    },
    me: myEntry && {
      status: myEntry.status, inField, alive: inField && alive && carp.status !== "finished", convId: myEntry.conv_id,
      substitute: myEntry.status === "registered" && !drawn ? Math.max(0, humans.findIndex((e) => e.team_id === teamId) + 1 - TEAMS) : 0,
      group: myEntry.group_code, finalPlace: myEntry.final_place,
      /** Dnešní zápasy se zrovna odehrávají, nastavení je na tu chvíli zamčené. */
      playing,
      plan: { style: myEntry.style, share: myEntry.first_share, secondStyle: myEntry.second_style, secondShare: myEntry.second_share, timeoutRule: myEntry.timeout_rule, flyingKeeper: myEntry.flying_keeper === 1, evening: myEntry.after_match },
      ownRoster: myEntry.keeper_id != null,
    },
    squad,
    scouts: scouts.results.map((s) => ({ id: s.id, name: `${s.first_name} ${s.last_name}`, level: scoutLevel(scoutEffectiveness(s)), task: s.task === "players" || s.task === "opponent" ? s.task : null, daysWorked: s.days_worked })),
    incident: incident && { text: INCIDENTS[incident.kind].text(incident.data ? JSON.parse(incident.data) : {}), until: incident.answer_until },
    entrants: field.map((e) => clubs.get(e.team_id)).filter((c) => c !== undefined),
    groups: drawn ? groupTables(field, matches).map((g) => {
      const index = g.code.charCodeAt(0) - 65;
      const home = matches.find((m) => m.group_code === g.code);
      return {
        code: g.code, name: GROUP_NAMES[index] ?? g.code, venue: home ? VENUES[home.venue].name : "", quirk: home ? VENUES[home.venue].quirk : "",
        rows: g.rows.map((r, i) => ({ ...clubs.get(r.teamId), teamId: r.teamId, position: i + 1, played: r.played, goalsFor: r.goalsFor, goalsAgainst: r.goalsAgainst, points: r.points, toCarp: toCarp.has(r.teamId) })),
      };
    }) : [],
    matches: views,
    awards: awards.results.map((a) => ({ key: a.award, name: AWARDS[a.award].name, what: AWARDS[a.award].what, playerId: a.player_id, playerName: a.player_name, teamName: a.team_name, value: a.value })),
    scorers: scorers.results,
    today: pragueDay(now),
  };
}

// ─── Zápas ──────────────────────────────────────────────────────────────────

const average = (ids: string[], legs: Record<string, number>) => Math.round(ids.reduce((sum, id) => sum + (legs[id] ?? 0), 0) / Math.max(1, ids.length));

/** Čísla hráčů, kteří se dostali na palubovku. První je brankář, za ním ti, kdo hráli nejvíc. */
function playerLines(state: HallSideState, keeperId: string, conceded: number, names: Map<string, string>, lines: Map<string, EventLine>) {
  return Object.entries(state.minutes).filter(([, minutes]) => minutes > 0).map(([id, minutes]) => ({
    id, name: names.get(id) ?? "Hráč", keeper: id === keeperId, minutes: Math.round(minutes),
    goals: lines.get(id)?.goals ?? 0, assists: lines.get(id)?.assists ?? 0, shots: lines.get(id)?.shots ?? 0, suspensions: lines.get(id)?.suspensions ?? 0,
    saves: lines.get(id)?.saves ?? 0, conceded: id === keeperId ? conceded : 0,
  })).sort((a, b) => Number(b.keeper) - Number(a.keeper) || b.minutes - a.minutes || a.name.localeCompare(b.name, "cs"));
}

function sideView(state: HallSideState, names: Map<string, string>, own: boolean, players: ReturnType<typeof playerLines>) {
  return {
    score: state.score, style: state.style, shots: state.shots, saves: state.saves, players,
    fours: state.fours.map((ids) => ({ legs: average(ids, state.legs), players: ids.map((id) => ({ id, name: names.get(id) ?? "Hráč", legs: own ? Math.round(state.legs[id] ?? 0) : null })) })),
  };
}

/** Zápas a jeho celý záznam. Před odehráním a po kontumaci je `state` i `show` null. */
export async function matchDetail(db: D1Database, matchId: string, teamId: string) {
  const row = await db.prepare("SELECT * FROM golden_carp_matches WHERE id = ?").bind(matchId).first<CarpMatchRow>();
  if (!row) return null;
  const match = matchView(row, await loadClubs(db, row.carp_id));
  const side: Side | null = row.home_team_id === teamId ? "home" : row.away_team_id === teamId ? "away" : null;
  const setup = row.status === "done" && row.setup ? JSON.parse(row.setup) as StoredSetup : null;
  const base = { match, side, unseen: false, forfeit: setup?.forfeit ?? null, events: [], state: null, show: null };
  if (!setup || setup.forfeit) return base;
  const state = playMatch(setup);
  const names = new Map((["home", "away"] as const).flatMap((s) => [setup[s].keeper, ...setup[s].fours.flat(), ...setup[s].bench].map((p) => [p.id, p.name] as const)));
  const nameOf = (id: string | null | undefined) => (id ? names.get(id) ?? null : null);
  const lines = countLines(state.events);
  return {
    ...base,
    unseen: side !== null && (side === "home" ? row.home_seen_at : row.away_seen_at) === null,
    state: {
      home: sideView(state.home, names, side === "home", playerLines(state.home, setup.home.keeper.id, state.away.score, names, lines)),
      away: sideView(state.away, names, side === "away", playerLines(state.away, setup.away.keeper.id, state.home.score, names, lines)),
      shootout: state.shootout,
    },
    events: state.events.map((e, i) => ({
      minute: e.minute, type: e.type, side: e.side, playerId: e.playerId, assistId: e.assistId ?? null, shooterId: e.shooterId ?? null, style: e.style ?? null,
      ...describeEvent(row.id, state.events.slice(0, i).filter((x) => x.type === e.type).length, e, { player: nameOf(e.playerId), helper: nameOf(e.assistId ?? e.shooterId), club: match[e.side].name }, row.venue),
    })),
    show: await matchShow(db, row, setup),
  };
}

interface LookRow { id: string; age: number; avatar: string | null; physical: string | null }

/** Podoba hráče pro halu: postava, vlasy, vousy a brýle. Plešatý má vlasy null; komu se podoba neuložila, tomu si ji domyslí stránka. */
export function hallLook(row: LookRow) {
  const { skinColor: skin, hairColor: hair, height, avatar } = playerLook(row);
  const face = (avatar ?? {}) as Partial<Record<"hair" | "facialHair" | "glasses", { id?: string }>>;
  const worn = (id: string | undefined) => (id && id !== "none" ? id : undefined);
  const { weight, bodyType: build } = (row.physical ? JSON.parse(row.physical) : {}) as { weight?: number; bodyType?: string };
  return { skin, hair, hairStyle: face.hair?.id, beard: worn(face.facialHair?.id), glasses: worn(face.glasses?.id) !== undefined, height, weight, build, age: row.age };
}

/** Kdo v zápase hraje a jak vypadá, dresy a co je slyšet z tribuny. */
async function matchShow(db: D1Database, row: CarpMatchRow, setup: StoredSetup) {
  const everyone = (side: Side) => [setup[side].keeper, ...setup[side].fours.flat(), ...setup[side].bench];
  const ids = [...everyone("home"), ...everyone("away")].map((p) => p.id);
  const [kits, looks] = await Promise.all([
    loadMatchLook(db, { teamId: row.home_team_id }, { teamId: row.away_team_id }, null, null, null),
    db.prepare(`SELECT id, age, avatar, physical FROM players WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<LookRow>(),
  ]);
  const lookById = new Map(looks.results.map((r) => [r.id, hallLook(r)]));
  const player = (p: HallPlayer) => ({ id: p.id, name: p.name, ...lookById.get(p.id) });
  const squad = (side: Side): { style: HallStyle; keeper: ReturnType<typeof player>; fours: Array<ReturnType<typeof player>[]>; bench: ReturnType<typeof player>[] } =>
    ({ style: setup[side].plan.style, keeper: player(setup[side].keeper), fours: setup[side].fours.map((four) => four.map(player)), bench: setup[side].bench.map(player) });
  return {
    kits: { home: kits.home_kit, away: kits.away_kit }, home: squad("home"), away: squad("away"),
    crowd: Array.from({ length: MATCH_MINUTES + 1 }, (_, minute) => crowdLine(row.id, minute, row.venue)),
  };
}
