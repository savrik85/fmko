/**
 * O co se v sezóně v U21 hraje (`seasons.u21_stakes`). S příznakem U21 postupuje a sestupuje podle vlastní
 * tabulky a za umístění v ní se platí. Bez něj jde s áčkem a peníze za ni nikdo nedostane. Příznak dostane
 * každá nově založená sezóna, ta rozehraná doběhne po starém (migrace 0367).
 */
import type { CompetitionRules } from "../competition/defaults";

export async function u21StakesOn(db: D1Database, seasonNumber: number): Promise<boolean> {
  const row = await db.prepare("SELECT u21_stakes FROM seasons WHERE number = ?").bind(seasonNumber).first<{ u21_stakes: number }>();
  return row?.u21_stakes === 1;
}

/** Sazby, podle kterých se v sezóně opravdu platí. Odhlasovaný sazebník se tím nemění, platí dál od příští sezóny. */
export function payableRules(rules: CompetitionRules, stakes: boolean): CompetitionRules {
  return stakes ? rules : { ...rules, u21_reward_pct: 0, u21_minutes_pot: 0 };
}
