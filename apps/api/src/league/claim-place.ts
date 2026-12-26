/**
 * Zabrání místa v okrese pro nový klub.
 *
 * Kam se klub zařadí, rozhoduje `resolveDistrictSlot`. Mezi tím a zápisem ale může totéž místo
 * vzít někdo jiný, proto je každé zabrání podmíněný zápis (AI klub jen dokud ho vede AI, liga jen
 * dokud v okrese není) a kdo prohraje, zkusí další volné místo. Teprve když žádné není, je plno.
 */

import { pickOverwritableAiTeam } from "../ai-clubs/overwrite";
import { logger } from "../lib/logger";
import { LEAGUE_BUSY_MESSAGE, resolveDistrictSlot, type DistrictLeague, type DistrictSlot } from "./district-leagues";

const M = "claim-place";

/** Každé kolo se jedno místo zabere někomu jinému. Liga jich má 14, víc pokusů nemá smysl. */
const MAX_ATTEMPTS = 20;
/** Jak dlouho nejvýš drží zakládaná liga zavřené dveře. Hotové zakládání je otevře samo. */
const SETUP_LIMIT_MS = 10 * 60_000;

type CreateSlot = Extract<DistrictSlot, { kind: "create" }>;

export type ClaimedPlace =
  | { kind: "joined"; league: DistrictLeague; club: { id: string; name: string } }
  | { kind: "founded"; leagueId: string; slot: CreateSlot }
  | { kind: "refused"; reason: "full" | "busy"; message: string };

export interface PlaceRequest {
  district: string;
  seasonId: string;
  villageId: string;
}

/**
 * `takeOver` přepíše AI klub na nového majitele podmíněným zápisem a vrátí, jestli se povedl.
 * Nová liga vznikne jen jako řádek se zavřenými dveřmi, kluby do ní vloží volající a pak
 * zavolá `openLeague`.
 */
export async function claimPlace(
  db: D1Database, request: PlaceRequest, takeOver: (clubId: string) => Promise<boolean>, now: () => Date = () => new Date(),
): Promise<ClaimedPlace> {
  const { district, seasonId, villageId } = request;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const slot = await resolveDistrictSlot(db, district, seasonId, villageId, now());
    if (slot.kind === "full" || slot.kind === "busy") return { kind: "refused", reason: slot.kind, message: slot.message };

    if (slot.kind === "create") {
      const leagueId = crypto.randomUUID();
      const inserted = await db.prepare(
        `INSERT INTO leagues (id, season_id, district, name, level, status, setup_until) VALUES (?, ?, ?, ?, ?, 'active', ?)
         ON CONFLICT DO NOTHING`,
      ).bind(leagueId, seasonId, district, slot.name, slot.level, new Date(now().getTime() + SETUP_LIMIT_MS).toISOString()).run();
      if ((inserted.meta.changes ?? 0) > 0) return { kind: "founded", leagueId, slot };
      logger.info({ module: M }, `${district}: ligu mezitím založil někdo jiný`);
      continue;
    }

    const clubId = await pickOverwritableAiTeam(db, slot.league.id, now());
    if (!clubId) continue;
    const club = await db.prepare("SELECT id, name FROM teams WHERE id = ?").bind(clubId).first<{ id: string; name: string }>();
    if (club && await takeOver(club.id)) return { kind: "joined", league: slot.league, club };
    logger.info({ module: M }, `${district}: AI klub ${clubId} mezitím převzal někdo jiný, zkouší se další`);
  }
  logger.warn({ module: M }, `${district}: ani po ${MAX_ATTEMPTS} pokusech se nepodařilo zabrat místo`);
  return { kind: "refused", reason: "busy", message: LEAGUE_BUSY_MESSAGE };
}

/** Liga má kluby, hráče i rozpis: další nováčci do ní můžou. */
export async function openLeague(db: D1Database, leagueId: string): Promise<void> {
  await db.prepare("UPDATE leagues SET setup_until = NULL WHERE id = ?").bind(leagueId).run()
    .catch((e) => logger.error({ module: M }, `otevření založené ligy ${leagueId}`, e));
}
