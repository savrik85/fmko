/**
 * Liga veteránů: pevná pravidla bez databáze.
 *
 * Každá hrající liga postaví jeden výběr hráčů od 33 let. Ligy se podle síly rozdělí do skupin,
 * ať se hrají vyrovnané zápasy. Vedoucí výběru nominuje, klub hráče pustí nebo ne a za odmítnutého
 * jde další náhradník. Návrh: docs/superpowers/specs/2026-12-31-veterans-league-design.md
 */

import type { PlayerPosition } from "@okresni-masina/shared";
import { createRng } from "../generators/rng";
import { generateSchedule } from "../league/schedule";

export const VETERAN_MIN_AGE = 33;
export const SQUAD_SIZE = 16;
/** Ať žádný klub nepřijde o půl sestavy. */
export const MAX_PER_CLUB = 2;
export const MIN_KEEPERS = 2;
export const MAX_RESERVES = 8;
/** Kolik klub dostane za každý zápas, do kterého jeho hráč nastoupí. */
export const APPEARANCE_FEE = 1000;
/** Kolik přízně obce klubu přidá každý start jeho hráče. */
export const FAVOR_PER_START = 2;
/** O kolik procent víc se hráči do 21 let naučí na tréninku za každý start veterána z jejich klubu. */
const YOUTH_PCT_PER_START = 2;
export const YOUTH_PCT_MAX = 20;
/** Reputace za vyhranou skupinu: klubům, které poslaly hráče, a trenérovi výběru. */
export const WINNER_REPUTATION = { club: 2, coach: 3 } as const;

const MIN_GROUP = 3;
const TARGET_GROUP = 4;
/** Od kolika výběrů ve skupině se hraje jen jednou, ať soutěž neběží půl sezóny. */
const SINGLE_ROUND_FROM = 5;
/** Kolik brankářů musí být po ruce; když tolik starších není, berou se nejstarší mladší. */
const KEEPER_POOL = MIN_KEEPERS + 1;
/** Kolik hráčů na místo si vezme automatická nominace; na zbylé místo jde nejlepší z pole. */
const LINE_QUOTA: Record<Exclude<PlayerPosition, "GK">, number> = { DEF: 5, MID: 5, FWD: 3 };
const BEST_ELEVEN: Record<PlayerPosition, number> = { GK: 1, DEF: 4, MID: 4, FWD: 2 };
const WINNER_PRIZES = [100_000, 70_000, 50_000];

export interface VeteranCandidate {
  playerId: string;
  clubId: string;
  position: PlayerPosition;
  age: number;
  rating: number;
  /** Zdravý a klub ho neodmítl pustit. */
  available: boolean;
}

export interface GroupPair { home: string; away: string }

/** Odměna pro ligu podle čísla skupiny (1 = nejsilnější). Mezi kluby ji dělí `splitPrize`. */
export function groupPrizes(group: number): { winner: number; runnerUp: number } {
  const winner = WINNER_PRIZES[Math.min(group, WINNER_PRIZES.length) - 1];
  return { winner, runnerUp: winner / 2 };
}

/** Podíl klubů na odměně podle startů jejich hráčů, po stovkách. Kdo nikoho nepustil, nedostane nic. */
export function splitPrize(prize: number, starts: ReadonlyMap<string, number>): Map<string, number> {
  const total = [...starts.values()].reduce((sum, n) => sum + n, 0);
  return new Map([...starts].flatMap(([clubId, n]) => {
    const share = total > 0 ? Math.floor((prize * n) / total / 100) * 100 : 0;
    return share > 0 ? [[clubId, share] as const] : [];
  }));
}

/** O kolik procent rychleji se učí mladí v klubu, jehož hráči mají za výběr tolik startů. */
export function youthTrainingPct(starts: number): number {
  return Math.min(YOUTH_PCT_MAX, Math.max(0, starts) * YOUTH_PCT_PER_START);
}

/** Velikosti skupin: po čtyřech, nejmíň tři a nejvýš pět výběrů. Pod tři ligy se nehraje. */
export function groupSizes(leagueCount: number): number[] {
  if (leagueCount < MIN_GROUP) return [];
  const groups = Math.max(1, Math.round(leagueCount / TARGET_GROUP));
  const base = Math.floor(leagueCount / groups);
  const extra = leagueCount % groups;
  return Array.from({ length: groups }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Rozdělí ligy do skupin od nejsilnější; při shodě síly rozhodne id, ať je los opakovatelný. */
export function splitIntoGroups(leagues: ReadonlyArray<{ id: string; strength: number }>): string[][] {
  const ordered = [...leagues].sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id)).map((l) => l.id);
  let from = 0;
  return groupSizes(ordered.length).map((size) => ordered.slice(from, (from += size)));
}

/** Rozpis skupiny po kolech: každý s každým doma i venku, v pětičlenné skupině jen jednou. */
export function groupSchedule(teamIds: readonly string[]): GroupPair[][] {
  const all = generateSchedule(createRng(1), teamIds.length);
  const roundCount = Math.max(...all.map((m) => m.round));
  const rounds = teamIds.length >= SINGLE_ROUND_FROM ? roundCount / 2 : roundCount;
  return Array.from({ length: rounds }, (_, i) => all
    .filter((m) => m.round === i + 1)
    .map((m) => ({ home: teamIds[m.homeTeamIndex], away: teamIds[m.awayTeamIndex] })));
}

const byRating = (a: VeteranCandidate, b: VeteranCandidate) => b.rating - a.rating || a.playerId.localeCompare(b.playerId);
const byAge = (a: VeteranCandidate, b: VeteranCandidate) => b.age - a.age || byRating(a, b);
const isVeteran = (c: VeteranCandidate) => c.age >= VETERAN_MIN_AGE;
/** Od 33 let podle hodnocení, za nimi mladší brankáři od nejstaršího. */
const veteransFirst = (a: VeteranCandidate, b: VeteranCandidate) =>
  Number(isVeteran(b)) - Number(isVeteran(a)) || (isVeteran(a) ? byRating(a, b) : byAge(a, b));

/** Kdo smí do výběru: hráči od 33 let, a když chybí brankáři, tak nejstarší z mladších. */
export function eligibleIds(pool: readonly VeteranCandidate[]): Set<string> {
  const ids = new Set(pool.filter(isVeteran).map((c) => c.playerId));
  const keepers = pool.filter((c) => c.position === "GK" && c.available);
  const missing = KEEPER_POOL - keepers.filter((c) => ids.has(c.playerId)).length;
  keepers.filter((c) => !ids.has(c.playerId)).sort(byAge).slice(0, Math.max(0, missing)).forEach((c) => ids.add(c.playerId));
  return ids;
}

function clubCount(list: readonly VeteranCandidate[], clubId: string): number {
  return list.filter((c) => c.clubId === clubId).length;
}

/** Nejlepší nominace a pořadí náhradníků podle hodnocení, vždycky v mezích pravidel. */
export function suggestSquad(pool: readonly VeteranCandidate[]): { squad: string[]; reserves: string[] } {
  const eligible = eligibleIds(pool);
  const free = pool.filter((c) => c.available && eligible.has(c.playerId)).sort(byRating);
  const chosen: VeteranCandidate[] = [];
  const take = (c: VeteranCandidate) => {
    if (chosen.includes(c) || clubCount(chosen, c.clubId) >= MAX_PER_CLUB) return false;
    chosen.push(c);
    return true;
  };

  const keepers = free.filter((c) => c.position === "GK").sort(veteransFirst);
  for (const c of keepers) if (chosen.length < MIN_KEEPERS) take(c);
  const outfield = free.filter((c) => c.position !== "GK");
  const taken: Record<string, number> = {};
  for (const c of outfield) {
    if (chosen.length >= SQUAD_SIZE) break;
    if ((taken[c.position] ?? 0) >= LINE_QUOTA[c.position as keyof typeof LINE_QUOTA]) continue;
    if (take(c)) taken[c.position] = (taken[c.position] ?? 0) + 1;
  }
  for (const c of [...outfield, ...keepers]) if (chosen.length < SQUAD_SIZE) take(c);
  const squad = chosen.map((c) => c.playerId);

  // Mezi náhradníky má být někdo na každé místo, jinak by za obránce šel útočník.
  keepers.find((c) => take(c));
  for (const position of Object.keys(LINE_QUOTA)) outfield.find((c) => c.position === position && take(c));
  for (const c of outfield) if (chosen.length < squad.length + MAX_RESERVES) take(c);
  const reserves = chosen.slice(squad.length)
    .sort((a, b) => Number(a.position === "GK") - Number(b.position === "GK") || byRating(a, b));
  return { squad, reserves: reserves.map((c) => c.playerId) };
}

/**
 * Co je na nominaci vedoucího špatně, nebo null. Prvních 16 je výběr, za nimi náhradníci. Text čte rovnou člověk.
 * Kdo v nominaci už je (`current`), smí zůstat: mladší brankář jel třeba za zraněné a ti se mezitím uzdravili.
 */
export function nominationProblem(ids: readonly string[], pool: readonly VeteranCandidate[], current: ReadonlySet<string> = new Set()): string | null {
  const unique = [...new Set(ids)];
  if (unique.length < SQUAD_SIZE) return `Vyber ${SQUAD_SIZE} hráčů, chybí ještě ${SQUAD_SIZE - unique.length}.`;
  if (unique.length > SQUAD_SIZE + MAX_RESERVES) return `Náhradníků může být nejvýš ${MAX_RESERVES}.`;
  const chosen = unique.map((id) => pool.find((c) => c.playerId === id));
  if (chosen.some((c) => !c)) return "Některý hráč už v lize není. Vyber jiného.";
  const nominated = chosen as VeteranCandidate[];
  const eligible = eligibleIds(pool);
  if (nominated.some((c) => !eligible.has(c.playerId) && !current.has(c.playerId))) return `Do výběru můžou hráči od ${VETERAN_MIN_AGE} let.`;
  if (nominated.some((c) => clubCount(nominated, c.clubId) > MAX_PER_CLUB)) return "Z jednoho klubu můžou být nejvýš dva hráči, i s náhradníky.";
  if (nominated.slice(0, SQUAD_SIZE).filter((c) => c.position === "GK").length < MIN_KEEPERS) return "Ve výběru musí být aspoň dva brankáři.";
  return null;
}

/**
 * Kdo na zápas opravdu jede. `order` je nominovaná šestnáctka a za ní náhradníci v pořadí vedoucího.
 * Za každého, kdo nemůže, jde první náhradník na stejném místě, pak nejlepší volný hráč ligy na stejném
 * místě, nakonec kdokoli z pole. Mladší brankář jede, jen když starší žádný nemůže. Kdo se vrátí, má místo zpátky,
 * počítá se to pro každý zápas znovu.
 */
export function travellingSquad(order: readonly string[], pool: readonly VeteranCandidate[]): string[] {
  const nominated = order.map((id) => pool.find((c) => c.playerId === id)).filter((c): c is VeteranCandidate => !!c);
  const spare = [
    ...nominated.slice(SQUAD_SIZE),
    ...pool.filter((c) => (isVeteran(c) || c.position === "GK") && !nominated.includes(c)).sort(veteransFirst),
  ];
  const travelling: VeteranCandidate[] = [];
  const fits = (c: VeteranCandidate) => c.available && !travelling.includes(c) && clubCount(travelling, c.clubId) < MAX_PER_CLUB;

  const vacated: PlayerPosition[] = [];
  for (const c of nominated.slice(0, SQUAD_SIZE)) {
    if (fits(c)) travelling.push(c);
    else vacated.push(c.position);
  }
  // Místo po brankáři napřed: hráč z pole by jinak mohl vzít místo jedinému klubu, který brankáře má.
  vacated.sort((a, b) => Number(b === "GK") - Number(a === "GK"));
  for (const position of vacated) {
    const next = spare.find((c) => c.position === position && fits(c)) ?? spare.find((c) => c.position !== "GK" && fits(c));
    if (next) travelling.push(next);
  }
  return travelling.map((c) => c.playerId);
}

/** Síla ligy pro rozdělení do skupin: průměr nejlepší jedenáctky z automatické nominace. */
export function squadStrength(pool: readonly VeteranCandidate[]): number {
  const ids = new Set(suggestSquad(pool).squad);
  const squad = pool.filter((c) => ids.has(c.playerId)).sort(byRating);
  const eleven = (Object.keys(BEST_ELEVEN) as PlayerPosition[])
    .flatMap((position) => squad.filter((c) => c.position === position).slice(0, BEST_ELEVEN[position]));
  return eleven.length === 0 ? 0 : eleven.reduce((sum, c) => sum + c.rating, 0) / eleven.length;
}
