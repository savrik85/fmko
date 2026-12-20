/**
 * Ligové údaje hlavičky (místo v lize, příští zápas) v CACHE_KV. Čte a plní je /auth/me,
 * po odehraném zápase je maže zpracování kola, ať lišta neukazuje jiné místo než tabulka.
 */
import type { Bindings } from "../index";
import { logger } from "./logger";

/** Jak dlouho /auth/me údaje drží, když je nic nesmaže dřív. */
export const ME_LEAGUE_CACHE_TTL_S = 300;

/** Klíč obsahuje herní den: „za kolik dní je zápas" se po půlnoci nesmí vrátit ze včerejška. */
export function meLeagueCacheKey(teamId: string, gameDate: string | null): string {
  return `auth-me-league:v1:${teamId}:${(gameDate ?? "").slice(0, 10)}`;
}

/** Smaže údaje všech klubů ligy. Chyba nesmí shodit kolo: uložené údaje samy vyprší do pěti minut. */
export async function clearMeLeagueCache(env: Pick<Bindings, "DB" | "CACHE_KV">, leagueId: string): Promise<void> {
  const kv = env.CACHE_KV;
  if (!kv) return;
  try {
    const teams = await env.DB.prepare("SELECT id, game_date FROM teams WHERE league_id = ? AND user_id != 'ai'")
      .bind(leagueId).all<{ id: string; game_date: string | null }>();
    await Promise.all(teams.results.map((t) => kv.delete(meLeagueCacheKey(t.id, t.game_date))));
  } catch (e) {
    logger.warn({ module: "me-league-cache" }, `smazání ligových údajů hlavičky, liga ${leagueId}`, e);
  }
}
