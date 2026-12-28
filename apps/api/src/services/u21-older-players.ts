/**
 * Výjimka pro starší hráče: klub, kterému na příští zápas U21 chybí hráči do jedenácti, si do ní
 * vyžádá hráče nad 21 let z áčka. Rozhoduje Ředitel U21 (competition/cases.ts), bez odpovědi žádost platí.
 *
 * Povolený hráč je v U21 hostem stejně jako ten, koho trenér pošle na jeden zápas (`next_match_return`),
 * jen s kolem návratu (`u21_return_week`). Domů ho pošle season/u21-return.ts, nebo ho trenér stáhne dřív.
 */

import { latestCase, openCase, type CaseRule, type CompetitionCase, type GrantResult } from "../competition/cases";
import { loadGovernance, loadLeagueMeta } from "../competition/rules";
import type { ServiceError } from "./lineup";
import { joinNames, u21NextMatch } from "./u21-lineup";

export const OLDER_PLAYERS_MAX = 3;
/** Na kolik ligových kol U21 výjimka platí. */
export const OLDER_PLAYERS_ROUNDS = 5;
export const FULL_ELEVEN = 11;
/** Kolik hráčů musí zůstat v áčku. */
export const MIN_FIRST_TEAM = 11;

const KIND = "u21_older_players";
const PAGE = "/u21";
const NOBODY_COULD_GO = "Nikdo z vybraných hráčů už do U21 jít nemohl.";
const NO_MATCH_LEFT = "U21 už letos žádný zápas nečeká.";

const ACTIVE_SQL = "(p.status IS NULL OR p.status = 'active')";
/** Kdo smí teď odejít do U21 a nastoupit: hraje, nemá stopku a nikam se nevrací. */
const FREE_SQL = `${ACTIVE_SQL} AND COALESCE(p.next_match_return, 0) = 0 AND COALESCE(p.suspended_matches, 0) = 0
  AND NOT EXISTS (SELECT 1 FROM injuries i WHERE i.player_id = p.id AND i.days_remaining > 0)`;
/** Starší hráč: do 21 let smí do U21 bez ptaní a hostující patří jinému klubu. */
const OLDER_SQL = `${FREE_SQL} AND p.age > 21 AND p.loan_from_team_id IS NULL`;

interface PlayerRef { id: string; name: string }
interface OlderPlayer extends PlayerRef { age: number; position: string; rating: number }

/** Podklady případu. `moved` a `untilWeek` přibudou povolením. */
interface OlderPlayersCase {
  /** Kolik hráčů měla U21 na příští zápas, když klub žádal. */
  available: number;
  /** Kolik hráčů do 21 let mohl klub do U21 poslat i bez výjimky. */
  youngInFirstTeam: number;
  players: OlderPlayer[];
  moved?: PlayerRef[];
  untilWeek?: number;
}

export interface OlderPlayersView {
  /** Kolik hráčů U21 může v příštím zápase nastoupit. */
  available: number;
  /** Kolik jich chybí do jedenácti. Bez zápasu nechybí nikdo. */
  missing: number;
  /** Kolik starších jde nejvýš vybrat: podle chybějících, stropu výjimky a toho, kolik jich musí zůstat v áčku. */
  maxPlayers: number;
  /** Hodnocení nejlepšího hráče U21, nikdo lepší jít nesmí. Hosté z áčka se nepočítají. */
  limitRating: number | null;
  candidates: OlderPlayer[];
  /** Hráči áčka do 21 let, které jde poslat hned a bez žádosti. */
  youngInFirstTeam: number;
  /** waiting = čeká na rozhodnutí, running = hráči jsou v U21, used = letos už proběhla. */
  state: "none" | "waiting" | "running" | "used";
  decideBy: string | null;
  untilWeek: number | null;
  /** Vybraní hráči, dokud žádost čeká; potom ti, kdo v U21 ještě jsou. */
  players: PlayerRef[];
  /** Důvod, proč poslední žádost neprošla. Klub smí požádat znovu. */
  rejectedReason: string | null;
}

/** Klub, soutěž, jejíž vedení o výjimce rozhoduje, a sezóna. null = okres bez vedení soutěže. */
async function governedClub(db: D1Database, clubId: string): Promise<{ leagueId: string; season: number; gameDate: string } | null> {
  const club = await db.prepare("SELECT league_id, game_date FROM teams WHERE id = ?")
    .bind(clubId).first<{ league_id: string | null; game_date: string | null }>();
  const governance = club?.league_id ? await loadGovernance(db, club.league_id) : null;
  if (!club || !governance?.enabled) return null;
  const league = await loadLeagueMeta(db, governance.league_id);
  return league && { leagueId: league.id, season: league.season_number, gameDate: club.game_date ?? new Date().toISOString() };
}

type NextMatch = NonNullable<Awaited<ReturnType<typeof u21NextMatch>>>;

async function buildView(db: D1Database, clubId: string, season: number, next: NextMatch): Promise<OlderPlayersView> {
  const [best, firstTeam, guests, last] = await Promise.all([
    db.prepare(`SELECT MAX(p.overall_rating) AS rating FROM players p WHERE p.team_id = ? AND p.next_match_return = 0 AND ${ACTIVE_SQL}`)
      .bind(next.team.id).first<{ rating: number | null }>(),
    db.prepare(`SELECT COUNT(*) AS size, COALESCE(SUM(p.age <= 21 AND ${FREE_SQL}), 0) AS young FROM players p WHERE p.team_id = ? AND ${ACTIVE_SQL}`)
      .bind(clubId).first<{ size: number; young: number }>(),
    db.prepare(
      `SELECT p.id, p.first_name || ' ' || p.last_name AS name, p.u21_return_week AS untilWeek FROM players p
        WHERE p.team_id = ? AND p.next_match_return = 1 AND p.u21_return_week IS NOT NULL ORDER BY p.id`,
    ).bind(next.team.id).all<PlayerRef & { untilWeek: number }>(),
    latestCase(db, { kind: KIND, teamId: clubId, seasonNumber: season }),
  ]);
  const limitRating = best?.rating ?? null;
  const candidates = (await db.prepare(
    `SELECT p.id, p.first_name || ' ' || p.last_name AS name, p.age, p.position, p.overall_rating AS rating FROM players p
      WHERE p.team_id = ? AND p.overall_rating <= ? AND ${OLDER_SQL} ORDER BY p.overall_rating DESC, p.id`,
  ).bind(clubId, limitRating).all<OlderPlayer>()).results;

  const available = next.squad.filter((p) => !p.absence).length;
  const missing = next.match ? Math.max(0, FULL_ELEVEN - available) : 0;
  const waiting = last?.status === "open";
  const running = last?.status === "granted" && guests.results.length > 0;
  const refs = (players: PlayerRef[]) => players.map(({ id, name }) => ({ id, name }));
  return {
    available, missing, limitRating, candidates,
    maxPlayers: Math.max(0, Math.min(missing, OLDER_PLAYERS_MAX, (firstTeam?.size ?? 0) - MIN_FIRST_TEAM)),
    youngInFirstTeam: firstTeam?.young ?? 0,
    state: waiting ? "waiting" : running ? "running" : last?.status === "granted" ? "used" : "none",
    decideBy: waiting ? last.decideBy : null,
    untilWeek: running ? Math.max(...guests.results.map((p) => p.untilWeek)) : null,
    players: waiting ? refs(detailsOf(last).players) : running ? refs(guests.results) : [],
    rejectedReason: last?.status === "rejected" ? last.reason : null,
  };
}

/** Všechno, co karta s výjimkou potřebuje. null = okres bez vedení soutěže nebo klub bez U21. */
export async function olderPlayersView(db: D1Database, clubId: string): Promise<OlderPlayersView | null> {
  const [next, club] = await Promise.all([u21NextMatch(db, clubId), governedClub(db, clubId)]);
  return next && club ? buildView(db, clubId, club.season, next) : null;
}

/** Podá žádost. Hráči zůstávají v áčku, dokud ji někdo nepovolí nebo nevyprší lhůta. */
export async function requestOlderPlayers(db: D1Database, clubId: string, body: unknown): Promise<{ ok: true; decideBy: string } | ServiceError> {
  const refuse = (status: ServiceError["status"], error: string): ServiceError => ({ ok: false, status, error });
  const [next, club] = await Promise.all([u21NextMatch(db, clubId), governedClub(db, clubId)]);
  if (!next) return refuse(404, "Klub nemá U21.");
  if (!club) return refuse(409, "Tvůj okres nemá vedení soutěže, které by výjimku povolilo.");

  const view = await buildView(db, clubId, club.season, next);
  const alreadyWaiting = refuse(409, "Žádost už čeká na rozhodnutí.");
  if (view.state === "waiting") return alreadyWaiting;
  if (view.state !== "none") return refuse(409, "Výjimku už klub letos měl.");
  if (!next.match) return refuse(409, NO_MATCH_LEFT);
  if (view.missing === 0) return refuse(409, "Na příští zápas máš hráčů dost.");
  if (view.maxPlayers === 0) return refuse(409, `V áčku musí zůstat aspoň ${MIN_FIRST_TEAM} hráčů.`);

  const { playerIds, message } = (body ?? {}) as { playerIds?: unknown; message?: unknown };
  if (!Array.isArray(playerIds) || !playerIds.length || playerIds.some((id) => typeof id !== "string") || new Set(playerIds).size !== playerIds.length) {
    return refuse(400, "Vyber hráče, které chceš poslat.");
  }
  if (playerIds.length > view.maxPlayers) return refuse(400, `Poslat můžeš nejvýš ${view.maxPlayers} hráče.`);
  const players = playerIds.flatMap((id) => view.candidates.find((p) => p.id === id) ?? []);
  if (players.length !== playerIds.length) return refuse(400, "Někdo z vybraných do U21 jít nemůže. Obnov stránku a vyber znovu.");

  const payload: OlderPlayersCase = { available: view.available, youngInFirstTeam: view.youngInFirstTeam, players };
  const opened = await openCase(db, {
    leagueId: club.leagueId, seasonNumber: club.season, kind: KIND, sourceKey: `${club.season}-${clubId}`, teamId: clubId,
    payload: { ...payload }, clubComment: typeof message === "string" ? message : undefined, gameDate: club.gameDate,
  });
  return opened ? { ok: true, decideBy: opened.decideBy } : alreadyWaiting;
}

const detailsOf = (c: Pick<CompetitionCase, "payload">) => c.payload as unknown as OlderPlayersCase;

/**
 * Přesune povolené hráče. Od žádosti uběhly až tři dny: kdo mezitím odešel, zranil se nebo dostal stopku,
 * zůstane, a v áčku musí i tak zbýt jedenáct hráčů. Hodnocení se znovu neposuzuje, to schválil ředitel.
 */
async function sendOlderPlayers(db: D1Database, c: CompetitionCase): Promise<GrantResult> {
  const u21 = await db.prepare("SELECT id, league_id FROM teams WHERE parent_team_id = ? AND team_type = 'u21'")
    .bind(c.teamId).first<{ id: string; league_id: string | null }>();
  // Žádost z minulé sezóny propadá: její hráči by v U21 zůstali podle kol, která se už nehrají.
  const rounds = await db.prepare(
    `SELECT sc.game_week FROM season_calendar sc
       JOIN leagues l ON l.id = sc.league_id
       JOIN seasons s ON s.id = l.season_id AND s.number = sc.season_number
      WHERE sc.league_id = ? AND sc.season_number = ? AND sc.status = 'scheduled'
      ORDER BY julianday(sc.scheduled_at) LIMIT ?`,
  ).bind(u21?.league_id ?? null, c.seasonNumber, OLDER_PLAYERS_ROUNDS).all<{ game_week: number }>();
  if (!u21 || !rounds.results.length) return { ok: false, note: NO_MATCH_LEFT };
  const untilWeek = Math.max(...rounds.results.map((r) => r.game_week));

  const { players } = detailsOf(c);
  const [firstTeam, free] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS size FROM players p WHERE p.team_id = ? AND ${ACTIVE_SQL}`).bind(c.teamId).first<{ size: number }>(),
    db.prepare(`SELECT p.id FROM players p WHERE p.team_id = ? AND p.id IN (SELECT value FROM json_each(?)) AND ${OLDER_SQL}`)
      .bind(c.teamId, JSON.stringify(players.map((p) => p.id))).all<{ id: string }>(),
  ]);
  const canGo = new Set(free.results.map((r) => r.id));
  const going = players.filter((p) => canGo.has(p.id)).slice(0, Math.max(0, (firstTeam?.size ?? 0) - MIN_FIRST_TEAM));
  if (!going.length) return { ok: false, note: NOBODY_COULD_GO };
  const results = await db.batch(going.map((p) => db.prepare(
    "UPDATE players SET team_id = ?, parent_club_id = ?, next_match_return = 1, u21_return_week = ? WHERE id = ? AND team_id = ?",
  ).bind(u21.id, c.teamId, untilWeek, p.id, c.teamId)));
  const moved = going.filter((_, i) => results[i].meta.changes > 0).map(({ id, name }) => ({ id, name }));
  return moved.length ? { ok: true, details: { moved, untilWeek } } : { ok: false, note: NOBODY_COULD_GO };
}

function noticeOf(c: CompetitionCase): { title: string; body: string; url: string } {
  if (c.status === "rejected") return { title: "Výjimka pro U21 zamítnuta", body: `Důvod: ${c.reason}`, url: PAGE };
  if (c.status === "closed") {
    return { title: "Žádost o výjimku propadla", body: c.reason === NOBODY_COULD_GO ? `${c.reason} Můžeš požádat znovu.` : c.reason ?? "", url: PAGE };
  }
  const { players, moved = [], untilWeek } = detailsOf(c);
  const stayed = players.filter((p) => !moved.some((m) => m.id === p.id));
  const names = (list: PlayerRef[]) => joinNames(list.map((p) => p.name));
  return {
    title: "Výjimka pro U21 platí",
    body: [
      `Za U21 teď ${moved.length === 1 ? "hraje" : "hrají"} ${names(moved)}. Do áčka se vrátí po ${untilWeek}. kole.`,
      stayed.length ? `Jít ${stayed.length === 1 ? "nemohl" : "nemohli"}: ${names(stayed)}.` : null,
    ].filter(Boolean).join(" "),
    url: PAGE,
  };
}

function newsLine(c: CompetitionCase, clubName: string): string {
  if (c.status === "rejected") return `Za U21 klubu ${clubName} starší hráči z áčka hrát nesmí.`;
  const { moved = [], untilWeek } = detailsOf(c);
  const who = moved.length === 1 ? "jeden starší hráč" : `${moved.length === 2 ? "dva" : "tři"} starší hráči`;
  return `Za U21 klubu ${clubName} smí do ${untilWeek}. kola hrát ${who} z áčka.`;
}

export const OLDER_PLAYERS_RULE: CaseRule = {
  onTimeout: "granted",
  grant: sendOlderPlayers,
  notice: noticeOf,
  line: newsLine,
  // Hodnocení cizích hráčů hra veřejně neukazuje.
  publicDetails: (details) => {
    const { players, moved, untilWeek } = details as unknown as OlderPlayersCase;
    return { players: (moved ?? players).map(({ id, name }) => ({ id, name })), untilWeek: untilWeek ?? null };
  },
};
