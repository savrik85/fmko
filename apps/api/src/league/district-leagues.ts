/**
 * Seniorské soutěže jednoho okresu: kam se nový klub zařadí a jestli je okres plný.
 *
 * Okres může mít soutěže nad sebou: okresní přebor (nahoře), pod ním okresní soutěž,
 * která se hráčům ukazuje jako „III. třída <okres>“, a pod ní ručně založenou
 * „IV. třídu <okres>“ (`iv_trida`, vzniká jen přes admin, registrace ji sama nezaloží). Tahle funkce
 * je jediné místo s pravidlem pro zakládání týmu, používá ho `POST /api/teams`
 * i výpis plných okresů pro onboarding (`/api/villages/stats`).
 *
 * Pravidlo:
 *   1. Senior ligy okresu v aktivní sezóně seřazené od nejvyšší úrovně.
 *   2. Nový manažer převezme AI tým v nejvyšší lize, která ho má. Počítá se jen AI tým,
 *      který nová registrace smí přepsat: původní AI klub, nebo převzatý lidský klub,
 *      jehož bývalý vlastník je 90 dní neaktivní (ai-clubs/owner-activity.ts).
 *   3. Žádná liga ještě není → založí se okresní přebor.
 *   4. Všechny ligy plné, nižší soutěž chybí a správce ji v okrese povolil
 *      (`district_registrations.lower_league_open`, migrace 0368) → založí se III. třída z obcí
 *      okresu, které nepoužívá žádný senior tým (ani obec hráče). Velikost 14, minimum 12.
 *   5. Jinak je okres plný.
 * Liga, která se právě zakládá, nikoho nepřijímá (`setup_until`, migrace 0353): kluby v ní teprve
 * vznikají. Když jiné místo v okrese není, nováček dostane „zkus to za chvíli“.
 */

import { overwritableAiTeamSql } from "../ai-clubs/owner-activity";
import { logger } from "../lib/logger";

export type DistrictLeagueLevel = "okresni_prebor" | "okresni_soutez";
/** Soutěže pod přeborem, které se zakládají ručně s AI kluby (`lower-league-setup.ts`). */
export type LowerLeagueLevel = "okresni_soutez" | "iv_trida";

/** Pořadí úrovní shora dolů. Vyšší číslo = vyšší soutěž. */
export const LEVEL_RANK: Record<string, number> = {
  krajsky_prebor: 5,
  ia_trida: 4,
  ib_trida: 3,
  okresni_prebor: 2,
  okresni_soutez: 1,
  iv_trida: 0,
};

export const LOWER_LEAGUE_SIZE = 14;
export const LOWER_LEAGUE_MIN_SIZE = 12;

export const LEAGUE_FULL_MESSAGE =
  "Všechny soutěže v tomto okrese jsou plné. Vyber si prosím jiný okres.";
export const LOWER_LEAGUE_TOO_SMALL_MESSAGE =
  "Okresní přebor je plný a na III. třídu v okrese nezbývá dost volných obcí. Vyber si prosím jiný okres.";

/** Liga se právě zakládá (`leagues.setup_until`) a jiné volné místo v okrese není. */
export const LEAGUE_BUSY_MESSAGE =
  "V tomhle okrese se právě zakládá nová liga. Zkus to prosím znovu za minutu.";

export interface DistrictLeague {
  id: string;
  name: string;
  level: string;
  /** Liga se teprve plní kluby, nikdo další do ní zatím nesmí. */
  settingUp: boolean;
  /** AI týmy, které smí přepsat nová registrace (převzatý klub chráněný pro návrat vlastníka se nepočítá). */
  aiTeams: number;
  teams: number;
}

export type DistrictSlot =
  | { kind: "join"; league: DistrictLeague }
  | { kind: "create"; level: DistrictLeagueLevel; name: string; size: number; villageIds: string[] | null }
  | { kind: "busy"; message: string }
  | { kind: "full"; message: string };

/** Jméno ligy podle úrovně. Praha má vlastní názvosloví přeboru. */
export function districtLeagueName(district: string, level: DistrictLeagueLevel | LowerLeagueLevel): string {
  if (level === "iv_trida") return `IV. třída ${district}`;
  if (level === "okresni_soutez") return `III. třída ${district}`;
  return district === "Praha" ? "Přebor Prahy" : `Okresní přebor ${district}`;
}

/** Senior ligy okresu v dané sezóně, od nejvyšší úrovně. */
export async function listDistrictSeniorLeagues(
  db: D1Database, district: string, seasonId: string, now: Date = new Date(),
): Promise<DistrictLeague[]> {
  const overwritable = await overwritableAiTeamSql(db, "t", now);
  const rows = await db.prepare(
    `SELECT l.id, l.name, l.level, l.setup_until,
            (SELECT COUNT(*) FROM teams t WHERE t.league_id = l.id AND ${overwritable.sql}) AS ai_teams,
            (SELECT COUNT(*) FROM teams t WHERE t.league_id = l.id) AS teams
       FROM leagues l
      WHERE l.district = ? AND l.season_id = ? AND l.status = 'active'
        AND COALESCE(l.league_type, 'senior') = 'senior'`,
  ).bind(overwritable.bind, district, seasonId).all<{ id: string; name: string; level: string; setup_until: string | null; ai_teams: number; teams: number }>();

  return rows.results
    .map((r) => ({
      id: r.id, name: r.name, level: r.level, aiTeams: r.ai_teams, teams: r.teams,
      settingUp: r.setup_until !== null && Date.parse(r.setup_until) > now.getTime(),
    }))
    .sort((a, b) => (LEVEL_RANK[b.level] ?? 0) - (LEVEL_RANK[a.level] ?? 0));
}

/**
 * Obce okresu, které nepoužívá žádný senior tým zařazený do ligy.
 * `excludeVillageId` = obec hráče (jeho klub z ní už hraje).
 */
export async function freeDistrictVillages(
  db: D1Database, district: string, excludeVillageId: string | null,
): Promise<string[]> {
  const rows = await db.prepare(
    `SELECT v.id FROM villages v
      WHERE v.district = ? AND v.id <> ?
        AND NOT EXISTS (
          SELECT 1 FROM teams t
           WHERE t.village_id = v.id AND t.league_id IS NOT NULL
             AND COALESCE(t.team_type, 'senior') = 'senior'
        )`,
  ).bind(district, excludeVillageId ?? "").all<{ id: string }>();
  return rows.results.map((r) => r.id);
}

/** Povolil správce, aby registrace v okrese založila III. třídu? Když to nejde zjistit, nová liga nevznikne. */
async function mayFoundLowerLeague(db: D1Database, district: string): Promise<boolean> {
  const row = await db.prepare("SELECT lower_league_open FROM district_registrations WHERE district = ?")
    .bind(district).first<{ lower_league_open: number }>()
    .catch((e) => { logger.warn({ module: "district-leagues" }, `povolení III. třídy v okrese ${district}`, e); return null; });
  return row?.lower_league_open === 1;
}

/**
 * Kam se nový klub v okrese zařadí.
 *
 * `playerVillageId` je obec zakládaného klubu. Bez ní (výpis plných okresů) se
 * počítá s tím, že hráč zabere jednu z volných obcí, takže se okres neoznačí
 * za plný, dokud se do III. třídy aspoň teoreticky vejde.
 */
export async function resolveDistrictSlot(
  db: D1Database, district: string, seasonId: string, playerVillageId: string | null, now: Date = new Date(),
): Promise<DistrictSlot> {
  const leagues = await listDistrictSeniorLeagues(db, district, seasonId, now);

  if (leagues.length === 0) {
    return { kind: "create", level: "okresni_prebor", name: districtLeagueName(district, "okresni_prebor"), size: LOWER_LEAGUE_SIZE, villageIds: null };
  }

  const withAi = leagues.find((l) => l.aiTeams > 0 && !l.settingUp);
  if (withAi) return { kind: "join", league: withAi };
  if (leagues.some((l) => l.settingUp)) return { kind: "busy", message: LEAGUE_BUSY_MESSAGE };

  if (leagues.some((l) => l.level === "okresni_soutez")) {
    return { kind: "full", message: LEAGUE_FULL_MESSAGE };
  }
  if (!await mayFoundLowerLeague(db, district)) return { kind: "full", message: LEAGUE_FULL_MESSAGE };

  // Obec hráče se z volných vyřadí vždy. Když ji výpis nezná, hráč si ji teprve
  // vybere a klidně to může být obec, kterou už někdo používá, proto se tu nic neubírá.
  const free = await freeDistrictVillages(db, district, playerVillageId);
  const size = Math.min(LOWER_LEAGUE_SIZE, free.length + 1);
  if (size < LOWER_LEAGUE_MIN_SIZE) {
    logger.info({ module: "district-leagues" }, `${district}: na III. třídu jen ${free.length} volných obcí`);
    return { kind: "full", message: LOWER_LEAGUE_TOO_SMALL_MESSAGE };
  }
  return { kind: "create", level: "okresni_soutez", name: districtLeagueName(district, "okresni_soutez"), size, villageIds: free };
}

/**
 * Okresy, kam se nový klub už nevejde. Pro onboarding: bere okresy, které mají
 * v aktivní sezóně aspoň jednu senior ligu (okres bez ligy plný být nemůže).
 */
export async function listFullDistricts(db: D1Database): Promise<string[]> {
  const season = await db.prepare("SELECT id FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1")
    .first<{ id: string }>();
  if (!season) return [];
  const districts = await db.prepare(
    `SELECT DISTINCT district FROM leagues
      WHERE season_id = ? AND status = 'active' AND COALESCE(league_type, 'senior') = 'senior'`,
  ).bind(season.id).all<{ district: string }>();

  const full: string[] = [];
  for (const row of districts.results) {
    const slot = await resolveDistrictSlot(db, row.district, season.id, null);
    if (slot.kind === "full") full.push(row.district);
  }
  return full;
}

export interface RunningSeason {
  /** Sdílený herní den běžících lig. */
  gameDate: string;
  seasonStart: string | null;
  seasonEnd: string | null;
  /** Termín posledního kola běžící sezóny, po něm začne rollover. */
  lastMatchAt: string | null;
}

/**
 * Běží v aktivní sezóně už nějaká senior liga (má odehraný zápas)? Když ano,
 * vrátí sdílený herní čas, do kterého se nová liga zařadí bez rozpisu.
 */
export async function getRunningSeason(db: D1Database, seasonNumber: number): Promise<RunningSeason | null> {
  const league = await db.prepare(
    `SELECT sc.league_id FROM matches m
       JOIN season_calendar sc ON sc.id = m.calendar_id
       JOIN leagues l ON l.id = sc.league_id
      WHERE COALESCE(l.league_type, 'senior') = 'senior' AND sc.season_number = ? AND m.status = 'simulated'
      LIMIT 1`,
  ).bind(seasonNumber).first<{ league_id: string }>();
  if (!league) return null;

  const team = await db.prepare(
    `SELECT game_date, season_start, season_end FROM teams
      WHERE league_id = ? AND game_date IS NOT NULL
      ORDER BY game_date DESC LIMIT 1`,
  ).bind(league.league_id).first<{ game_date: string; season_start: string | null; season_end: string | null }>();

  // Novou sezónu spouští jen ligy, které se hrají (konec sezóny čeká na ně, viz end-season).
  // CROSS JOIN a „+m.status“ drží pořadí od kalendáře ligy k zápasům: bez nich databáze procházela
  // všechny odehrané zápasy pro každý termín znovu a dotaz trval stovky milisekund.
  const bounds = await db.prepare(
    `WITH started AS MATERIALIZED (
       SELECT l.id FROM leagues l
        WHERE COALESCE(l.league_type, 'senior') = 'senior' AND EXISTS (
          SELECT 1 FROM season_calendar sc CROSS JOIN matches m ON m.calendar_id = sc.id
           WHERE sc.league_id = l.id AND sc.season_number = ?1 AND +m.status = 'simulated'))
     SELECT MIN(sc.scheduled_at) AS first, MAX(sc.scheduled_at) AS last
       FROM started CROSS JOIN season_calendar sc ON sc.league_id = started.id
      WHERE sc.season_number = ?1 AND EXISTS (SELECT 1 FROM matches m WHERE m.calendar_id = sc.id)`,
  ).bind(seasonNumber).first<{ first: string | null; last: string | null }>();

  return {
    gameDate: team?.game_date ?? new Date().toISOString(),
    seasonStart: team?.season_start ?? bounds?.first ?? null,
    seasonEnd: team?.season_end ?? bounds?.last ?? null,
    lastMatchAt: bounds?.last ?? null,
  };
}

export interface LeaguePreseason {
  /** Termín posledního kola běžící sezóny (ISO). Po něm liga dostane rozpis. */
  startsAfter: string | null;
}

/**
 * Je liga v přípravném období? Tedy nemá v aktivní sezóně žádné zápasy, zatímco
 * ostatní ligy už hrají. U21 liga se ptá své seniorské ligy.
 */
export async function getLeaguePreseason(db: D1Database, leagueId: string): Promise<LeaguePreseason | null> {
  const league = await db.prepare(
    `SELECT COALESCE(l.parent_league_id, l.id) AS senior_id, s.number AS season_number
       FROM leagues l JOIN seasons s ON s.id = l.season_id
      WHERE l.id = ?`,
  ).bind(leagueId).first<{ senior_id: string; season_number: number }>();
  if (!league) return null;

  const hasMatches = await db.prepare(
    `SELECT 1 FROM season_calendar sc
      WHERE sc.league_id = ? AND sc.season_number = ?
        AND EXISTS (SELECT 1 FROM matches m WHERE m.calendar_id = sc.id)
      LIMIT 1`,
  ).bind(league.senior_id, league.season_number).first();
  if (hasMatches) return null;

  const running = await getRunningSeason(db, league.season_number);
  if (!running) return null;
  return { startsAfter: running.lastMatchAt };
}
