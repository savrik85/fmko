/**
 * Jak si klub vede teď, jedním číslem.
 *
 * Vzniklo kvůli konkrétní chybě: vliv trenéra na fanoušky počítal jen
 * z kariéry a povahy, takže nováček vedoucí ligu byl pro tribunu „odepsaný"
 * a vyhořelý matador na posledním místě „uznávaný". Aby se to dalo spravit,
 * musí mít všichni tři volající (pozápasová spokojenost, denní drift loajality
 * a stránka fanoušků) stejné číslo ze stejného zdroje.
 */

import { formaSkore } from "@okresni-masina/shared";
import { calculateStandings } from "../stats/standings";
import { leaguePositions, toRankedMatch, type RankedMatch } from "../stats/standings-order";
import { logger } from "./logger";

const M = "forma-klubu";

export interface FormaKlubu {
  vyher: number;
  remiz: number;
  proher: number;
  pozice: number | null;
  tymu: number | null;
  /** 0–100 pro `managerInfluence`. */
  skore: number;
}

/** Neutrál, když se nedá nic spočítat. Ne nula: nula by znamenala „je to zlé". */
export const NEUTRALNI_FORMA: FormaKlubu = {
  vyher: 0, remiz: 0, proher: 0, pozice: null, tymu: null, skore: 50,
};

/**
 * Posledních pět ligových zápasů a postavení v tabulce.
 */
export async function nactiFormuKlubu(db: D1Database, teamId: string): Promise<FormaKlubu> {
  const zapasy = await db
    .prepare(
      `SELECT home_team_id, home_score, away_score FROM matches
       WHERE (home_team_id = ? OR away_team_id = ?) AND home_score IS NOT NULL
       ORDER BY COALESCE(simulated_at, created_at) DESC LIMIT 5`,
    )
    .bind(teamId, teamId)
    .all<{ home_team_id: string; home_score: number; away_score: number }>()
    .catch((e) => { logger.warn({ module: M }, `forma týmu ${teamId}`, e); return null; });
  if (!zapasy) return { ...NEUTRALNI_FORMA };

  let vyher = 0, remiz = 0, proher = 0;
  for (const m of zapasy.results) {
    const doma = m.home_team_id === teamId;
    const gf = doma ? m.home_score : m.away_score;
    const ga = doma ? m.away_score : m.home_score;
    if (gf > ga) vyher++;
    else if (gf < ga) proher++;
    else remiz++;
  }

  const { pozice, tymu } = await nactiPozici(db, teamId);
  return { vyher, remiz, proher, pozice, tymu, skore: formaSkore({ vyher, remiz, proher, pozice, tymu }) };
}

/** Místo v lize podle stejné tabulky, jakou hráč vidí na stránce Liga. Před prvním zápasem sezóny žádné není. */
async function nactiPozici(db: D1Database, teamId: string): Promise<{ pozice: number | null; tymu: number | null }> {
  const liga = await db
    .prepare("SELECT league_id FROM teams WHERE id = ?")
    .bind(teamId).first<{ league_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "liga týmu", e); return null; });
  if (!liga?.league_id) return { pozice: null, tymu: null };

  const standings = await calculateStandings(db, liga.league_id)
    .catch((e) => { logger.warn({ module: M }, "pořadí v lize", e); return null; });
  const entry = standings?.find((s) => s.teamId === teamId);
  if (!standings || !entry || entry.played === 0) return { pozice: null, tymu: null };
  return { pozice: entry.pos, tymu: standings.length };
}

/** Místa všech klubů ve všech ligách, jen z aktuální sezóny každé ligy. Klub bez odehraného zápasu chybí. */
async function loadAllPositions(db: D1Database): Promise<Map<string, { pozice: number; tymu: number }>> {
  const out = new Map<string, { pozice: number; tymu: number }>();
  const [teams, matches] = await Promise.all([
    db.prepare("SELECT id, league_id FROM teams WHERE league_id IS NOT NULL").all<{ id: string; league_id: string }>(),
    db.prepare(
      `SELECT m.league_id, m.home_team_id, m.away_team_id, m.home_score, m.away_score
         FROM matches m
         JOIN season_calendar sc ON sc.id = m.calendar_id
         JOIN (SELECT league_id, MAX(season_number) AS season_number FROM season_calendar GROUP BY league_id) cur
           ON cur.league_id = sc.league_id AND cur.season_number = sc.season_number
        WHERE m.status = 'simulated'`,
    ).all<{ league_id: string; home_team_id: string; away_team_id: string; home_score: number; away_score: number }>(),
  ]).catch((e) => { logger.warn({ module: M }, "tabulky všech lig", e); return [null, null] as const; });
  if (!teams || !matches) return out;

  const teamsByLeague = new Map<string, string[]>();
  for (const t of teams.results) teamsByLeague.set(t.league_id, [...(teamsByLeague.get(t.league_id) ?? []), t.id]);
  const matchesByLeague = new Map<string, RankedMatch[]>();
  const played = new Set<string>();
  for (const m of matches.results) {
    const list = matchesByLeague.get(m.league_id) ?? [];
    list.push(toRankedMatch(m));
    matchesByLeague.set(m.league_id, list);
    played.add(m.home_team_id).add(m.away_team_id);
  }
  for (const [leagueId, teamIds] of teamsByLeague) {
    for (const [teamId, position] of leaguePositions(teamIds, matchesByLeague.get(leagueId) ?? [])) {
      if (played.has(teamId)) out.set(teamId, { pozice: position, tymu: teamIds.length });
    }
  }
  return out;
}

/**
 * Formy všech klubů najednou.
 *
 * Denní tick projíždí každý klub v lize; jeden dotaz na tým by znamenal stovky
 * čtení. Tohle načte body všech a poslední zápasy jedním dotazem.
 */
export async function nactiFormyVsech(db: D1Database): Promise<Map<string, FormaKlubu>> {
  const out = new Map<string, FormaKlubu>();

  const vysledky = await db
    .prepare(
      `SELECT home_team_id, away_team_id, home_score, away_score,
              COALESCE(simulated_at, created_at) AS kdy
       FROM matches WHERE home_score IS NOT NULL
       ORDER BY kdy DESC LIMIT 2000`,
    )
    .all<{ home_team_id: string; away_team_id: string; home_score: number; away_score: number }>()
    .catch((e) => { logger.warn({ module: M }, "formy všech", e); return null; });
  if (!vysledky) return out;

  // Posledních pět na tým, v pořadí od nejnovějšího.
  const podleTymu = new Map<string, Array<{ gf: number; ga: number }>>();
  for (const m of vysledky.results) {
    for (const [tid, gf, ga] of [
      [m.home_team_id, m.home_score, m.away_score],
      [m.away_team_id, m.away_score, m.home_score],
    ] as const) {
      const list = podleTymu.get(tid) ?? [];
      if (list.length < 5) { list.push({ gf, ga }); podleTymu.set(tid, list); }
    }
  }

  const pozice = await loadAllPositions(db);

  for (const [tid, zapasy] of podleTymu) {
    let vyher = 0, remiz = 0, proher = 0;
    for (const z of zapasy) {
      if (z.gf > z.ga) vyher++;
      else if (z.gf < z.ga) proher++;
      else remiz++;
    }
    const p = pozice.get(tid);
    out.set(tid, {
      vyher, remiz, proher,
      pozice: p?.pozice ?? null, tymu: p?.tymu ?? null,
      skore: formaSkore({ vyher, remiz, proher, pozice: p?.pozice ?? null, tymu: p?.tymu ?? null }),
    });
  }
  return out;
}
