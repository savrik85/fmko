/**
 * Data pro záložku Rozbor na stránce U21. Jedenáctka a koho doplnit jsou z vlastního kádru
 * a trenér je vidí vždycky. Srovnání s ligou dělá asistent trenéra ze stejné jedenáctky,
 * bez asistenta nebo s méně než jedenácti zdravými ho rozbor vynechá.
 *
 * Z áčka nabízí jen hráče, které hra do U21 pustí a kteří nejsou ani v jeho nejsilnější
 * jedenáctce, ani v základu, který trenér naposledy uložil: opory by do dorostu nikdo neposlal.
 */

import type { LineupSlot } from "@okresni-masina/shared";
import { pickedPlayerIds } from "../betting/team-inputs";
import { mostFamiliarFormation, readFamiliarity } from "../engine/chemistry";
import { lineupRulesForMatch } from "../services/u21-lineup";
import { loadSquadAnalysis, type SquadAnalysisResult } from "./squad-analysis-data";
import { squadNeeds, strongestEleven, type SquadNeed, type StrongestEleven, type U21Player } from "./u21-needs";

export interface U21Analysis {
  eleven: StrongestEleven;
  needs: SquadNeed[];
  analysis: SquadAnalysisResult;
}

interface Row {
  id: string; team_id: string; first_name: string; last_name: string; position: string; overall_rating: number | null;
  injured: number;
  /** Smí do U21: stejné podmínky jako přesun (services/u21-moves.ts). */
  movable: number;
}

const toPlayer = (r: Row): U21Player => ({
  id: r.id, firstName: r.first_name, lastName: r.last_name, position: r.position, rating: r.overall_rating ?? 0, injured: r.injured === 1,
});

/** null = klub U21 nemá. */
export async function loadU21Analysis(db: D1Database, clubId: string): Promise<U21Analysis | null> {
  const team = await db.prepare("SELECT id FROM teams WHERE parent_team_id = ? AND team_type = 'u21'").bind(clubId).first<{ id: string }>();
  if (!team) return null;

  const [players, rules, familiarity, seniorFamiliarity, saved] = await Promise.all([
    db.prepare(
      `SELECT p.id, p.team_id, p.first_name, p.last_name, p.position, p.overall_rating,
              (p.age <= 21 AND COALESCE(p.suspended_matches, 0) = 0 AND COALESCE(p.next_match_return, 0) = 0) AS movable,
              EXISTS (SELECT 1 FROM injuries i WHERE i.player_id = p.id AND i.days_remaining > 0 AND COALESCE(i.osobni_volno, 0) = 0) AS injured
         FROM players p
        WHERE p.team_id IN (?, ?) AND (p.status IS NULL OR p.status = 'active')
        ORDER BY p.overall_rating DESC, p.id`,
    ).bind(team.id, clubId).all<Row>(),
    lineupRulesForMatch(db, team.id),
    readFamiliarity(db, team.id),
    readFamiliarity(db, clubId),
    db.prepare("SELECT players_data FROM lineups WHERE team_id = ? AND is_auto = 0 ORDER BY submitted_at DESC, id ASC LIMIT 1")
      .bind(clubId).first<{ players_data: string | null }>(),
  ]);
  const squad = players.results.filter((r) => r.team_id === team.id).map(toPlayer);
  const seniorRows = players.results.filter((r) => r.team_id === clubId);
  const firstTeam = strongestEleven(seniorRows.map(toPlayer), { formation: null, usual: mostFamiliarFormation(seniorFamiliarity.formation) });
  const needed = new Set([...firstTeam.spots.map((s) => s.player?.id), ...(pickedPlayerIds(saved?.players_data) ?? [])]);
  const seniors = seniorRows.filter((r) => r.movable === 1 && !needed.has(r.id)).map(toPlayer).filter((p) => !p.injured);

  const eleven = strongestEleven(squad, { formation: rules.formation ?? null, usual: mostFamiliarFormation(familiarity.formation) });
  const slots = new Map<string, LineupSlot>(eleven.spots.flatMap((s) => (s.player ? [[s.player.id, s.slot] as const] : [])));
  const analysis = await loadSquadAnalysis(db, team.id, { formation: eleven.formation, slots });
  if (!analysis) return null;
  return { eleven, needs: squadNeeds(squad, eleven, seniors, analysis.status === "ready" ? analysis.reinforcements : []), analysis };
}
