/**
 * Co ze Zpravodaje smí na veřejné stránky bez přihlášení: jen rubriky o vymyšlených hráčích
 * a klubech, a z nich jen texty, ve kterých není jméno skutečného trenéra.
 */

// Ročenka (season_yearbook) sem nepatří: uvádí přestupy mezi kluby s částkami a incidenty, patří jen na klubový web.
export const SAFE_NEWS_TYPES = ["ai_report", "player_interview", "ultras_report", "season_wrap", "celebrity_arrival", "legend_farewell"];

const MIN_NAME_LENGTH = 4;
const VOWEL_END = /[aáeéěiíoóuúůyý]$/;
/** Pohyblivé e: Nosek → Noska, Pavel → Pavla, Němec → Němce. */
const FLEETING_E = /[eě]([klc])$/;

/** Kmeny ze jmen trenérů, podle kterých se text vyřadí i ve skloňování (Kobera → Koberovi). */
export function managerNameTokens(names: Array<string | null>): string[] {
  const tokens = new Set<string>();
  for (const name of names) {
    for (const raw of (name ?? "").split(/[^\p{L}]+/u)) {
      if (raw.length < MIN_NAME_LENGTH) continue;
      const word = raw.toLocaleLowerCase("cs");
      tokens.add(word.length > MIN_NAME_LENGTH ? word.replace(VOWEL_END, "") : word);
      if (word.length > MIN_NAME_LENGTH && FLEETING_E.test(word)) tokens.add(word.replace(FLEETING_E, "$1"));
    }
  }
  return [...tokens];
}

export function mentionsManager(text: string, tokens: string[]): boolean {
  const words = text.toLocaleLowerCase("cs").split(/[^\p{L}]+/u);
  return tokens.some((t) => words.some((w) => w.startsWith(t)));
}

/** Trenér má přezdívku v účtu a jméno ve hře; v novinách se objevuje obojí. */
export async function loadManagerTokens(db: D1Database): Promise<string[]> {
  const rows = await db.prepare(`SELECT display_name AS name FROM users WHERE display_name IS NOT NULL
      UNION SELECT m.name FROM managers m JOIN teams t ON t.id = m.team_id WHERE t.user_id <> 'ai' AND m.name IS NOT NULL`)
    .all<{ name: string }>();
  return managerNameTokens(rows.results.map((r) => r.name));
}
