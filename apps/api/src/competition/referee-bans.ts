/**
 * Vyškrtávání rozhodčích z listiny soutěže.
 *
 * Ban je PER GRÉMIUM, ne per okres: pool patří okresu a sdílí ho i U21, která
 * o vyškrtnutí nehlasovala. Řádek v `referees` se proto nikdy nemaže ani nemění —
 * filtruje se až při delegaci. Grémium je ale společné pro přebor i III. třídu
 * (rules.ts), takže sudí vyškrtnutý za zápas přeboru nepíská ani III. třídu.
 * Každá funkce si proto řídící soutěž dohledá sama, ať jí kdo předá kteroukoli.
 *
 * Listina se po vyškrtnutí NEDOPLŇUJE. Kdo v kole píská druhý zápas, jde do něj
 * unavený. Kluby si vyhozením kartového cvoka koupí utahané sudí — a to je celý
 * smysl té brzdy.
 */

import { logger } from "../lib/logger";
import { changeTrustOfTeam, TRUST } from "../referees/trust";
import { recordCompetitionEntry } from "./ledger";
import { districtLeagueIds, governingLeagueId, sqlPlaceholders } from "./rules";

const M = "competition-referee-bans";

/**
 * Pod tenhle počet použitelných sudích se listina nesmí dostat.
 *
 * Je to JEDINÁ brzda vyškrtávání a má mechanický důvod: sedm ligových zápasů plus
 * U21 v týž den potřebuje dost sudích. Pod osmnáct se delegace propadne do nouzového
 * ventilu, jakmile k vyškrtnutým přibudou i sudí se stopkou od komisaře — čtrnáct
 * zápasů denně, tři možné stopky a jeden náhradník. Kolik jich soutěž vyhodí, dokud
 * se do limitu vejde, je její věc.
 */
export const MIN_ACTIVE_REFEREES = 18;
/** Průměrná známka, od které se sudí objeví na programu sám. */
export const AUTO_PROPOSAL_GRADE = 4.0;
/** Kolik zápasů musí mít odpískaných, než se ta známka bere vážně. */
export const AUTO_PROPOSAL_MATCHES = 8;

export interface BanCheck { ok: boolean; reason?: string; usable?: number }

/**
 * Smí soutěž vyškrtnout dalšího sudího?
 *
 * Jediná podmínka je velikost listiny — viz MIN_ACTIVE_REFEREES. Žádný sezónní
 * strop: když se soutěž shodne, že jí čtyři sudí nesedí, je to její rozhodnutí
 * a zaplatí za něj unavenými rozhodčími.
 */
export async function canBanReferee(
  db: D1Database, leagueId: string, seasonNumber: number, district: string,
): Promise<BanCheck> {
  const usable = await countUsable(db, leagueId, seasonNumber, district);

  if (usable - 1 < MIN_ACTIVE_REFEREES) {
    return {
      ok: false, usable,
      reason: `Na listině by zbylo jen ${usable - 1} rozhodčích. Minimum je ${MIN_ACTIVE_REFEREES}, jinak by jeden pískal dva zápasy denně.`,
    };
  }
  return { ok: true, usable };
}

/** Kolik sudích může soutěž reálně nasadit: okresní pool minus její vlastní bany a přeřazení na U21. */
export async function countUsable(
  db: D1Database, leagueId: string, seasonNumber: number, district: string,
): Promise<number> {
  const { normalizeDistrict } = await import("../referees/referee-generator");
  const base = normalizeDistrict(district);
  leagueId = await governingLeagueId(db, leagueId);
  const { movedToU21 } = await import("./referee-u21");
  const moved = await movedToU21(db, leagueId, seasonNumber);
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM referees r
      WHERE r.district = ? AND r.status = 'active'
        AND r.id NOT IN (SELECT value FROM json_each(?))
        AND r.id NOT IN (
          SELECT referee_id FROM competition_referee_bans
           WHERE league_id = ? AND ? BETWEEN season_number AND COALESCE(until_season, season_number))`
  ).bind(base, JSON.stringify([...moved]), leagueId, seasonNumber).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "počet použitelných sudích", e); return null; });
  return row?.n ?? 0;
}

/** Sudí, které soutěž právě teď nesmí nasadit. */
export async function bannedIds(
  db: D1Database, leagueId: string, seasonNumber: number,
): Promise<Set<string>> {
  return new Set((await activeBans(db, leagueId, seasonNumber)).keys());
}

/** Důvod vyškrtnutí; `voted` = rozhodlo hlasování, ne komisař sám. */
export interface RefereeBan { reason: string; voted: boolean }

async function activeBans(db: D1Database, leagueId: string, seasonNumber: number): Promise<Map<string, RefereeBan>> {
  const governingId = await governingLeagueId(db, leagueId);
  const rows = await db.prepare(
    `SELECT referee_id, reason, source FROM competition_referee_bans
      WHERE league_id = ? AND ? BETWEEN season_number AND COALESCE(until_season, season_number)`
  ).bind(governingId, seasonNumber).all<{ referee_id: string; reason: string | null; source: string }>()
    .catch((e) => { logger.warn({ module: M }, "seznam banů", e); return { results: [] }; });
  return new Map(rows.results.map((r) => [r.referee_id, { reason: r.reason ?? "", voted: r.source === "snem" }]));
}

export interface ApplyBanOpts {
  leagueId: string;
  seasonNumber: number;
  refereeId: string;
  reason: string;
  source: "komise" | "snem" | "auto";
  proposalId: string | null;
  /** Klub komisaře, který škrtl sám. U hlasovaného vyškrtnutí chybí. */
  bannedByTeamId?: string;
  gameDate: string;
}

/**
 * Vyškrtne sudího a rozdá následky.
 *
 * Po hlasování se sudí vrátí naštvaný na kluby, které zvedly ruku, a kolegové
 * z okresu se za něj postaví u navrhovatele. Když škrtl komisař sám, zaplatí to
 * důvěrou sudích k sobě, ne vztahem ke svému klubu.
 */
export async function applyRefereeBan(db: D1Database, opts: ApplyBanOpts): Promise<boolean> {
  opts = { ...opts, leagueId: await governingLeagueId(db, opts.leagueId) };
  const res = await db.prepare(
    `INSERT OR IGNORE INTO competition_referee_bans
      (id, league_id, referee_id, season_number, until_season, reason, source)
     VALUES (?,?,?,?,?,?,?)`
  ).bind(
    crypto.randomUUID(), opts.leagueId, opts.refereeId, opts.seasonNumber,
    opts.seasonNumber, opts.reason, opts.source,
  ).run().catch((e) => { logger.error({ module: M }, "zápis banu", e); return null; });

  if (!res || (res.meta?.changes ?? 0) === 0) return false;

  await punishVoters(db, opts);
  await colleaguesReact(db, opts);
  await punishCommissioner(db, opts);

  logger.info({ module: M }, `soutěž ${opts.leagueId}: vyškrtnut rozhodčí ${opts.refereeId} (${opts.source})`);
  return true;
}

/** Vyškrtnutý si pamatuje, kdo zvedl ruku. Vrátí se s tím do příští sezóny. */
async function punishVoters(db: D1Database, opts: ApplyBanOpts): Promise<void> {
  if (!opts.proposalId) return;

  const voters = await db.prepare(
    "SELECT team_id FROM competition_ballots WHERE proposal_id = ? AND answer = 'pro'"
  ).bind(opts.proposalId).all<{ team_id: string }>()
    .catch((e) => { logger.warn({ module: M }, "hlasující pro ban", e); return { results: [] }; });

  for (const v of voters.results) {
    await db.prepare(
      `INSERT INTO referee_team_relations (id, referee_id, team_id, sentiment, duvod)
       VALUES (?,?,?,?,?)
       ON CONFLICT(referee_id, team_id) DO UPDATE SET
         sentiment = MAX(-100, referee_team_relations.sentiment - 40),
         duvod = excluded.duvod`
    ).bind(crypto.randomUUID(), opts.refereeId, v.team_id, -40, "Vyškrtli mě z listiny.")
      .run().catch((e) => logger.warn({ module: M }, `paměť sudího vůči ${v.team_id}`, e));
  }
}

async function punishCommissioner(db: D1Database, opts: ApplyBanOpts): Promise<void> {
  if (!opts.bannedByTeamId) return;
  const teamId = opts.bannedByTeamId;
  await changeTrustOfTeam(db, { refereeId: opts.refereeId, teamId, delta: TRUST.ban, reason: "Tohle vyškrtnutí ti nezapomenu." });
  for (const refereeId of await solidaryColleagues(db, opts.refereeId)) {
    await changeTrustOfTeam(db, { refereeId, teamId, delta: TRUST.colleagueBanned, reason: "Kvůli tobě je nás na listině o jednoho míň." });
  }
}

/** Kdo z okresu drží s vyškrtnutým: všichni bafuňáři z listiny. */
async function solidaryColleagues(db: D1Database, bannedRefereeId: string): Promise<string[]> {
  const rows = await db.prepare(
    `SELECT id FROM referees WHERE district = (SELECT district FROM referees WHERE id = ?1)
        AND archetype = 'bafunar' AND status = 'active' AND id != ?1`
  ).bind(bannedRefereeId).all<{ id: string }>()
    .catch((e) => { logger.warn({ module: M }, "kolegové z komise", e); return null; });
  return (rows?.results ?? []).map((r) => r.id);
}

/**
 * Kolegiální solidarita. Bafuňáři v okresní komisi drží při sobě — navrhovatele
 * si zapamatují všichni sudí archetypu `bafunar`.
 */
async function colleaguesReact(db: D1Database, opts: ApplyBanOpts): Promise<void> {
  if (!opts.proposalId) return;

  const proposer = await db.prepare(
    "SELECT proposed_by_team_id FROM competition_proposals WHERE id = ?"
  ).bind(opts.proposalId).first<{ proposed_by_team_id: string }>()
    .catch((e) => { logger.warn({ module: M }, "navrhovatel banu", e); return null; });
  if (!proposer) return;

  for (const refereeId of await solidaryColleagues(db, opts.refereeId)) {
    await db.prepare(
      `INSERT INTO referee_team_relations (id, referee_id, team_id, sentiment, duvod)
       VALUES (?,?,?,?,?)
       ON CONFLICT(referee_id, team_id) DO UPDATE SET
         sentiment = MAX(-100, referee_team_relations.sentiment - 15),
         duvod = excluded.duvod`
    ).bind(crypto.randomUUID(), refereeId, proposer.proposed_by_team_id, -15, "Vyhodili nám kolegu z listiny.")
      .run().catch((e) => logger.warn({ module: M }, "reakce kolegů", e));
  }
}

export interface RefereeStanding {
  refereeId: string;
  name: string;
  archetype: string;
  matches: number;
  avgGrade: number | null;
  banned: boolean;
  /** Splňuje podmínky pro automatický návrh na vyškrtnutí. */
  flagged: boolean;
}

/**
 * Listina soutěže se známkami. Slouží komisi k rozhodování a zároveň z ní
 * vzniká automatický návrh — sudí, kterému se v okrese soustavně nedaří,
 * se na program dostane sám, ne z něčí libovůle.
 */
export async function refereeStandings(
  db: D1Database, leagueId: string, seasonNumber: number, district: string,
): Promise<RefereeStanding[]> {
  const { normalizeDistrict, refereeFullName } = await import("../referees/referee-generator");
  const base = normalizeDistrict(district);

  // Známky ze všech soutěží grémia: sudí, který zpackal III. třídu, je pro
  // grémium okresu stejný problém jako ten z přeboru.
  const ids = await districtLeagueIds(db, leagueId);
  const rows = await db.prepare(
    `SELECT r.id, r.first_name, r.last_name, r.nickname, r.archetype,
            COALESCE(s.matches, 0) AS matches,
            CASE WHEN COALESCE(s.matches,0) > 0 THEN s.grade_sum / s.matches ELSE NULL END AS avg_grade
       FROM referees r
       LEFT JOIN (SELECT referee_id, SUM(matches) AS matches, SUM(grade_sum) AS grade_sum
                    FROM referee_stats
                   WHERE season_number = ? AND league_id IN (${sqlPlaceholders(ids)})
                   GROUP BY referee_id) s
              ON s.referee_id = r.id
      WHERE r.district = ? AND r.status = 'active'
      ORDER BY avg_grade DESC NULLS LAST, r.last_name`
  ).bind(seasonNumber, ...ids, base).all<{
    id: string; first_name: string; last_name: string; nickname: string | null;
    archetype: string; matches: number; avg_grade: number | null;
  }>().catch((e) => { logger.warn({ module: M }, "listina se známkami", e); return { results: [] }; });

  const bans = await activeBans(db, leagueId, seasonNumber);

  return rows.results.map((r) => ({
    refereeId: r.id,
    name: refereeFullName({ first_name: r.first_name, last_name: r.last_name, nickname: r.nickname } as never),
    archetype: r.archetype,
    matches: r.matches,
    avgGrade: r.avg_grade,
    banned: bans.has(r.id),
    ban: bans.get(r.id) ?? null,
    flagged: r.matches >= AUTO_PROPOSAL_MATCHES
      && r.avg_grade !== null && r.avg_grade > AUTO_PROPOSAL_GRADE
      && !bans.has(r.id),
  }));
}

/** Bany končí se sezónou — sudí se vrací automaticky. */
export async function expiredBans(
  db: D1Database, leagueId: string, seasonNumber: number,
): Promise<number> {
  const governingId = await governingLeagueId(db, leagueId);
  const row = await db.prepare(
    "SELECT COUNT(*) AS n FROM competition_referee_bans WHERE league_id = ? AND COALESCE(until_season, season_number) < ?"
  ).bind(governingId, seasonNumber).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "počet propadlých banů", e); return null; });
  return row?.n ?? 0;
}

export { recordCompetitionEntry };
