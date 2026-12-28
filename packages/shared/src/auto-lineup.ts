/**
 * Automatická jedenáctka: kdo nastoupí a kde, když sestavu neskládá trenér (U21 vždy,
 * áčko bez uložené sestavy).
 *
 * Dřív automat bral pevně jednu formaci a místa, na která neměl hráče, zaplnil prvním
 * volným bez ohledu na pozici (náhradní brankář v útoku). Teď zkusí všechny formace, které
 * hra nabízí, a vybere tu, ve které stojí nejvíc hráčů na vlastní pozici. Co zbyde, doplní
 * hráčem z nejbližší řady.
 *
 * U21 smí mít od trenéra pevnou formaci a pár hráčů, kteří musí hrát (apps/api services/u21-lineup.ts).
 * Ve sdíleném balíku je proto, aby web před uložením ukázal přesně to, co pak zápas postaví.
 */

export type LineupSlot = "GK" | "DEF" | "MID" | "FWD";

export interface AutoLineupPlayer {
  id: string;
  position: string;
  rating: number;
}

export interface AutoLineupPick {
  playerId: string;
  matchPosition: LineupSlot;
}

/** Co si trenér u automatické sestavy vyžádal. Prázdné = automat rozhoduje sám. */
export interface AutoLineupRules {
  /** Pevná formace, null = podle hráčů. */
  formation?: string | null;
  /** Tihle nastoupí v základu, i když jsou slabší. Kdo není k dispozici, přeskočí se. */
  mustPlay?: readonly string[];
  /** Bez volby na výsledek. */
  priority?: U21Priority;
  /** Jaký díl posledních zápasů kdo odehrál (0 až 1), podle id hráče. Bez záznamu 0. */
  recentShare?: Readonly<Record<string, number>>;
}

/** Na výsledek hrají nejlepší. Se šancí všem pustí ten, kdo hrál hodně, toho, kdo seděl. */
export type U21Priority = "result" | "chances";

/** O kolik bodů hodnocení klesne v pořadí ten, kdo odehrál všechno, když mají dostat šanci všichni. */
export const CHANCES_RATING_COST = 30;

/** Kolik hráčů U21 smí trenér určit do základu. */
export const MAX_MUST_PLAY = 5;

/** Formace, které hra nabízí v sestavovači (web: lib/tactic-info.ts). */
export const AUTO_FORMATIONS = ["4-4-2", "4-3-3", "3-5-2", "4-5-1", "5-3-2", "3-4-3"] as const;

const SLOT_ORDER: readonly LineupSlot[] = ["GK", "DEF", "MID", "FWD"];

/**
 * Jak moc hráč na cizím místě trpí: sousední řada je malý ústupek, přes dvě řady velký
 * a brankář v poli (nebo hráč z pole v bráně) až poslední možnost.
 */
const MISMATCH_COST: Record<LineupSlot, Record<LineupSlot, number>> = {
  GK: { GK: 0, DEF: 4, MID: 5, FWD: 6 },
  DEF: { GK: 4, DEF: 0, MID: 1, FWD: 2 },
  MID: { GK: 5, DEF: 1, MID: 0, FWD: 1 },
  FWD: { GK: 6, DEF: 2, MID: 1, FWD: 0 },
};

function toSlot(position: string): LineupSlot {
  return (SLOT_ORDER as readonly string[]).includes(position) ? (position as LineupSlot) : "MID";
}

function slotCounts(formation: string): Record<LineupSlot, number> | null {
  const parts = formation.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 1) || parts[0] + parts[1] + parts[2] !== 10) return null;
  return { GK: 1, DEF: parts[0], MID: parts[1], FWD: parts[2] };
}

/** `order` = podle čeho hráč dostane místo. Hodnocení, u šance pro všechny snížené o odehrané minuty. */
type RankedPlayer = AutoLineupPlayer & { order: number };

interface Candidate {
  formation: string;
  picks: AutoLineupPick[];
  cost: number;
  rating: number;
}

/** Nejbližší volná řada v poli. Do brány vybraný hráč z pole nejde, tam patří brankář. */
function nearestOpenRow(position: string, open: Record<LineupSlot, number>): LineupSlot | null {
  const from = toSlot(position);
  let best: LineupSlot | null = null;
  for (const slot of SLOT_ORDER) {
    if (slot === "GK" || open[slot] === 0) continue;
    if (!best || MISMATCH_COST[from][slot] < MISMATCH_COST[from][best]) best = slot;
  }
  return best;
}

function fillFormation(
  players: readonly RankedPlayer[], mustPlay: ReadonlySet<string>, formation: string, counts: Record<LineupSlot, number>,
): Candidate {
  const picks: AutoLineupPick[] = [];
  const used = new Set<string>();
  let cost = 0;
  let rating = 0;
  const open: Record<LineupSlot, number> = { ...counts };
  const place = (p: AutoLineupPlayer, slot: LineupSlot) => {
    picks.push({ playerId: p.id, matchPosition: slot });
    used.add(p.id);
    cost += MISMATCH_COST[toSlot(p.position)][slot];
    rating += p.rating;
    open[slot]--;
  };
  const fillOwnRows = (from: readonly AutoLineupPlayer[]) => {
    for (const slot of SLOT_ORDER) {
      for (const p of from) {
        if (open[slot] === 0) break;
        if (!used.has(p.id) && toSlot(p.position) === slot) place(p, slot);
      }
    }
  };

  // 0. Hráči, kteří musí hrát: na svém místě, a když je jich na řadu moc, v nejbližší volné.
  const wanted = players.filter((p) => mustPlay.has(p.id));
  fillOwnRows(wanted);
  for (const p of wanted) {
    const slot = used.has(p.id) ? null : nearestOpenRow(p.position, open);
    if (slot) place(p, slot);
  }

  // 1. Každou řadu obsadí nejlepší hráči, kteří tam patří.
  fillOwnRows(players);

  // 2. Zbylá místa: hráč z nejbližší řady, při shodě ten lepší. Brána se plní první,
  // bez brankáře se nehraje.
  for (const slot of SLOT_ORDER) {
    while (open[slot] > 0) {
      let best: RankedPlayer | null = null;
      for (const p of players) {
        if (used.has(p.id)) continue;
        if (!best) { best = p; continue; }
        const diff = MISMATCH_COST[toSlot(p.position)][slot] - MISMATCH_COST[toSlot(best.position)][slot];
        if (diff < 0 || (diff === 0 && p.order > best.order)) best = p;
      }
      if (!best) break;
      place(best, slot);
    }
  }
  return { formation, picks, cost, rating };
}

/**
 * Vybere formaci a jedenáctku z dostupných hráčů. `preferredFormation` (poslední formace
 * týmu) vyhraje při shodě, aby tým zbytečně neměnil rozestavení, na které je zvyklý.
 * S méně než 11 hráči vrátí tolik, kolik jich je. `rules` = přání trenéra (jen U21).
 */
export function pickAutoEleven(
  available: readonly AutoLineupPlayer[],
  preferredFormation?: string | null,
  rules: AutoLineupRules = {},
): { formation: string; picks: AutoLineupPick[] } {
  const played = (rules.priority === "chances" && rules.recentShare) || {};
  const players = available
    .map((p) => ({ ...p, order: p.rating - CHANCES_RATING_COST * (played[p.id] ?? 0) }))
    .sort((a, b) => b.order - a.order);
  const preferred = preferredFormation && slotCounts(preferredFormation) ? preferredFormation : AUTO_FORMATIONS[0];
  const fixed = rules.formation && slotCounts(rules.formation) ? rules.formation : null;
  const formations = fixed ? [fixed] : [preferred, ...AUTO_FORMATIONS.filter((f) => f !== preferred)];
  const mustPlay = new Set(rules.mustPlay ?? []);

  let best: Candidate | null = null;
  for (const formation of formations) {
    const counts = slotCounts(formation);
    if (!counts) continue;
    const candidate = fillFormation(players, mustPlay, formation, counts);
    // Pořadí formací dává přednost té oblíbené: jiná vyhraje, jen když je opravdu lepší.
    if (
      !best
      || candidate.picks.length > best.picks.length
      || (candidate.picks.length === best.picks.length && candidate.cost < best.cost)
      || (candidate.picks.length === best.picks.length && candidate.cost === best.cost && candidate.rating > best.rating)
    ) best = candidate;
  }
  return best ? { formation: best.formation, picks: best.picks } : { formation: fixed ?? preferred, picks: [] };
}

/**
 * Jedenáctka, která vyjde v zápase: hra nejdřív uloží sestavu z celého kádru a před výkopem
 * ji postaví znovu z těch, kdo dorazí. Formace z prvního kroku má ve druhém přednost.
 */
export function previewAutoEleven(
  squad: ReadonlyArray<AutoLineupPlayer & { available: boolean }>,
  preferredFormation?: string | null,
  rules: AutoLineupRules = {},
): { formation: string; picks: AutoLineupPick[] } {
  const planned = pickAutoEleven(squad, preferredFormation, rules);
  return pickAutoEleven(squad.filter((p) => p.available), planned.formation, rules);
}
