/**
 * Rozvoj trenérů po ligovém zápase. Vytažené z match-runneru, aby ho uměla zopakovat
 * i oprava zápasu, jehož běh spadl uprostřed (match-aftermath-repair.ts).
 */

import { logger } from "../lib/logger";

export async function applyManagerMatchDevelopment(
  db: D1Database,
  match: { matchId: string; homeTeamId: string; awayTeamId: string; homeScore: number; awayScore: number },
): Promise<void> {
  const { matchId, homeTeamId, awayTeamId, homeScore, awayScore } = match;
  // Manager development po každém zápase — OBOUSMĚRNĚ podle výsledku.
  // HERNÍ datum (game_clock posouvá herní čas o desítky dní) — audit se čte
  // a filtruje v herním čase stejně jako u klubové reputace.
  const mgrGameDate = (await db.prepare("SELECT game_date FROM teams WHERE id = ?")
    .bind(homeTeamId).first<{ game_date: string | null }>()
    .catch((e) => { logger.warn({module: "manager-development"}, "load game date for manager dev", e); return null; })
  )?.game_date ?? new Date().toISOString();

  for (const tid of [homeTeamId, awayTeamId]) {
    try {
      const isHome = tid === homeTeamId;
      const gf = isHome ? homeScore : awayScore; // vstřelené
      const ga = isHome ? awayScore : homeScore; // obdržené
      const margin = gf - ga;
      const won = margin > 0, lost = margin < 0;
      const bigWin = margin >= 3, blowoutLoss = margin <= -3;

      // Deterministický RNG ze zápasu a týmu — Math.random() dělal z každého
      // přesimulování jiný výsledek. Spolu s reference_id v auditu to znamená,
      // že opakované zpracování zápasu nepřipíše nic podruhé.
      const { seedFromString } = await import("../lib/seed");
      const { createRng } = await import("../generators/rng");
      const mgrRng = createRng(seedFromString(`${matchId}:${tid}:mgrdev`));
      const { applyManagerAttrDelta } = await import("../lib/manager-attrs");
      const resultWord = won ? "výhra" : lost ? "prohra" : "remíza";
      const src = won ? "match_win" as const : lost ? "match_loss" as const : "match_draw" as const;

      // Zkušenost (koučink/taktika) roste — víc při výhře.
      if (mgrRng.random() < (won ? 0.16 : 0.10)) {
        const upAttr = mgrRng.random() < 0.5 ? "coaching" : "tactics";
        await applyManagerAttrDelta(db, tid, upAttr, 1, src,
          `Zkušenost z odehraného zápasu (${resultWord})`,
          {referenceId: `mgr-${matchId}-${tid}-up`, gameDate: mgrGameDate});
      }
      // Prohra erozuje motivaci/disciplínu (blamáž víc).
      if (lost && mgrRng.random() < (blowoutLoss ? 0.25 : 0.12)) {
        const downAttr = mgrRng.random() < 0.5 ? "motivation" : "discipline";
        await applyManagerAttrDelta(db, tid, downAttr, -1, "match_loss",
          blowoutLoss ? "Debakl vzal vítr z plachet" : "Prohra sebrala chuť",
          {referenceId: `mgr-${matchId}-${tid}-down`, gameDate: mgrGameDate});
      }
      // Mládežnický rozvoj — pomalu roste.
      if (mgrRng.random() < 0.05) {
        await applyManagerAttrDelta(db, tid, "youth_development", 1, src,
          "Práce s mladými se posunula",
          {referenceId: `mgr-${matchId}-${tid}-youth`, gameDate: mgrGameDate});
      }
      // Reputace: OBOUSMĚRNĚ dle výsledku.
      let repDelta = 0;
      if (won) repDelta = bigWin ? 2 : 1;
      else if (lost) repDelta = blowoutLoss ? -2 : -1;
      if (repDelta !== 0 && mgrRng.random() < 0.35) {
        const desc = bigWin ? `Výhra o ${margin} góly`
          : won ? "Výhra v zápase"
          : blowoutLoss ? `Debakl o ${Math.abs(margin)} góly`
          : "Prohra v zápase";
        await applyManagerAttrDelta(db, tid, "reputation", repDelta, src, desc,
          {referenceId: `mgr-${matchId}-${tid}-rep`, gameDate: mgrGameDate});
      }
    } catch (e) {
      logger.warn({module: "manager-development"}, "manager xp update", e);
    }
  }
}
