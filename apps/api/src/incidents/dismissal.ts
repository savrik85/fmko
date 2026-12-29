/**
 * Proč pachatele nejde vyhodit z klubu, nebo null. Vyhazov je propuštění, platí pro něj totéž co
 * pro propuštění z profilu hráče (routes/game.ts):
 * - hostující i prodaný hráč, který tu jen dohrává, patří jinému klubu. Vyhozením by skončil mezi
 *   volnými hráči a jeho klub by o něj přišel;
 * - hráči s doložkou by propadla procenta z příštího přestupu.
 */
export async function dismissalError(db: D1Database, playerId: string, playerName: string): Promise<string | null> {
  const { delayedDealOf } = await import("../transfers/delayed-arrival");
  const deal = await delayedDealOf(db, playerId);
  if (deal) return `${playerName} už patří klubu ${deal.buyerName} a tady jen dohrává, vyhodit ho nejde.`;
  const owner = await db.prepare(
    `SELECT club.name FROM players p JOIN teams roster ON roster.id = p.loan_from_team_id
       JOIN teams club ON club.id = COALESCE(roster.parent_team_id, roster.id) WHERE p.id = ?`,
  ).bind(playerId).first<{ name: string }>();
  if (owner) return `${playerName} je tu na hostování a patří klubu ${owner.name}, vyhodit ho nejde. Z hostování ho můžeš poslat zpátky.`;
  const { sellOnReleaseError } = await import("../transfers/installments");
  return sellOnReleaseError(db, playerId, playerName);
}
