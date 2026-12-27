/**
 * Ve kterých ligách se na Přestupech hledají hráči: v mojí, ve všech, nebo ve vybraných.
 * Moje a všechny se neukládají jako seznam id, aby „všechny“ platilo i po otevření další ligy.
 */
import { plural } from "./plural";

export type LeagueScope = "mine" | "all" | string[];

export interface SearchLeague { id: string; name: string }

/** Id lig, jejichž hráče je potřeba načíst. Prázdné id = server vezme ligu klubu. */
export function leaguesInScope(scope: LeagueScope, leagues: SearchLeague[], myLeagueId: string | null): string[] {
  const mine = [myLeagueId ?? ""];
  if (scope === "mine") return mine;
  if (scope === "all") return leagues.length > 0 ? leagues.map((l) => l.id) : mine;
  if (leagues.length === 0) return scope;
  const known = leagues.filter((l) => scope.includes(l.id)).map((l) => l.id);
  return known.length > 0 ? known : mine;
}

/** Přidá nebo ubere ligu. Prázdný výběr není k ničemu, vrátí se na moji ligu. */
export function toggleLeague(scope: LeagueScope, id: string, leagues: SearchLeague[], myLeagueId: string | null): LeagueScope {
  const current = leaguesInScope(scope, leagues, myLeagueId);
  const next = leagues.map((l) => l.id).filter((l) => (l === id ? !current.includes(l) : current.includes(l)));
  if (next.length === 0 || (next.length === 1 && next[0] === myLeagueId)) return "mine";
  return next.length === leagues.length ? "all" : next;
}

/** Popisek třetí volby vedle „Moje“ a „Všechny“. */
export function scopeLabel(scope: LeagueScope, leagues: SearchLeague[]): string {
  if (!Array.isArray(scope)) return "Vybrat";
  if (scope.length === 1) return leagues.find((l) => l.id === scope[0])?.name ?? "1 liga";
  return `${scope.length} ${plural(scope.length, "liga", "ligy", "lig")}`;
}

/** Výběr uložený v prohlížeči, cokoli neplatného je moje liga. */
export function parseLeagueScope(value: unknown): LeagueScope {
  if (value === "all") return "all";
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string") ? value : "mine";
}
