/** Hráči, kteří letos hráli za výběr ligy, učí v klubu mladé: tréninky dávají hráčům do 21 let víc, v áčku i v U21. */

import { youthTrainingPct } from "./rules";

export interface VeteranTeachers {
  /** O kolik procent víc pokusů o zlepšení mají mladí na tréninku. */
  pct: number;
  names: string[];
}

/** Počítají se dnešní hráči klubu a soutěž běžící sezóny: po přestupu učí veterán jinde a s novou sezónou se začíná znovu. */
export async function loadVeteranTeachers(db: D1Database, clubId: string): Promise<VeteranTeachers> {
  const rows = (await db.prepare(
    `SELECT p.first_name || ' ' || p.last_name AS name, SUM(vp.apps) AS apps FROM players p
       JOIN veteran_players vp ON vp.player_id = p.id AND vp.apps > 0
       JOIN veteran_squads s ON s.id = vp.squad_id
       JOIN veteran_cups c ON c.id = s.cup_id AND c.season_number = (SELECT MAX(number) FROM seasons WHERE status = 'active')
      WHERE p.team_id = ? GROUP BY p.id ORDER BY SUM(vp.apps) DESC, p.id`,
  ).bind(clubId).all<{ name: string; apps: number }>()).results;
  return { pct: youthTrainingPct(rows.reduce((sum, r) => sum + r.apps, 0)), names: rows.map((r) => r.name) };
}
