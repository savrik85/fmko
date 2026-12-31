/** Základní sestava, kterou výběru nastaví jeho vedoucí. Kdo ji nenastaví, hraje v nejlepší jedenáctce. */

import { AUTO_FORMATIONS, type AutoLineupPick } from "@okresni-masina/shared";
import { HARDNESS_KEYS, type Hardness } from "../engine/hardness";
import type { Tactic } from "../engine/types";
import { logger } from "../lib/logger";
import type { Outcome } from "./election";
import { squadOfCoach } from "./nomination";
import { M, type CupRow } from "./store";

const TACTICS: readonly Tactic[] = ["offensive", "balanced", "defensive", "long_ball", "possession", "pressing"];

export interface SquadLineup { formation: string; tactic: Tactic; hardness: Hardness; starters: AutoLineupPick[] }

export function readLineup(raw: string | null): SquadLineup | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SquadLineup;
  } catch (e) {
    logger.warn({ module: M }, "uložená sestava výběru se nedá přečíst", e);
    return null;
  }
}

/** Co je na sestavě špatně, nebo null. */
export function lineupProblem(lineup: SquadLineup, nominated: ReadonlySet<string>): string | null {
  const counts = (AUTO_FORMATIONS as readonly string[]).includes(lineup.formation) ? lineup.formation.split("-").map(Number) : null;
  if (!counts || !TACTICS.includes(lineup.tactic) || !HARDNESS_KEYS.includes(lineup.hardness)) return "Tohle rozestavení nebo taktiku hra nezná.";
  const ids = new Set(lineup.starters.map((p) => p.playerId));
  if (ids.size !== 11 || lineup.starters.length !== 11) return "V základní sestavě musí být 11 různých hráčů.";
  if (lineup.starters.some((p) => !nominated.has(p.playerId))) return "Do sestavy můžou jen nominovaní hráči.";
  const inRow = (row: string) => lineup.starters.filter((p) => p.matchPosition === row).length;
  if (inRow("GK") !== 1 || inRow("DEF") !== counts[0] || inRow("MID") !== counts[1] || inRow("FWD") !== counts[2]) return "Obsazená místa nesedí s rozestavením.";
  return null;
}

/** Uloží sestavu na další zápasy. `null` vrátí výběr k nejlepší jedenáctce. */
export async function saveLineup(db: D1Database, cup: CupRow, teamId: string, lineup: SquadLineup | null): Promise<Outcome> {
  if (cup.status !== "nomination" && cup.status !== "playing") return { ok: false, error: "Sestavu teď nastavit nejde." };
  const squad = await squadOfCoach(db, cup.id, teamId);
  if (!squad) return { ok: false, error: "Výběr nevedeš." };
  if (lineup) {
    const nominated = (await db.prepare("SELECT player_id FROM veteran_players WHERE squad_id = ? AND place IS NOT NULL").bind(squad.id).all<{ player_id: string }>()).results;
    const problem = lineupProblem(lineup, new Set(nominated.map((r) => r.player_id)));
    if (problem) return { ok: false, error: problem };
  }
  await db.prepare("UPDATE veteran_squads SET lineup = ? WHERE id = ?").bind(lineup ? JSON.stringify(lineup) : null, squad.id).run();
  return { ok: true };
}
