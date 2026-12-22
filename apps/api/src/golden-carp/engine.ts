/**
 * O zlatého kapra: halový zápas 4+1, 2 × 10 minut. Čistý výpočet bez databáze.
 *
 * Hraje se jako v lize: trenér všechno nastaví předem, zápas se odehraje najednou a on si pak
 * pustí záznam. Průběh dávají jen zmrazené týmy a id zápasu, takže `playMatch` vyjde pokaždé stejně.
 */

import { createRng, type Rng } from "../generators/rng";

export const HALF_MINUTES = 10;
export const MATCH_MINUTES = 2 * HALF_MINUTES;
/** Letmý brankář: od které minuty ho prohrávající tým může poslat. */
export const FLYING_KEEPER_FROM = 18;

/** Klepaná, zalezlí a brejky, nátlak u mantinelu. */
export type HallStyle = "passing" | "counter" | "press";
export const HALL_STYLES: readonly HallStyle[] = ["passing", "counter", "press"];
/** Koho styl poráží: klepaná rozebere zalezlé, zalezlí potrestají nátlak, nátlak rozbije klepanou. */
export const STYLE_BEATS: Record<HallStyle, HallStyle> = { passing: "counter", counter: "press", press: "passing" };

/** Tři čtveřice se střídají za běhu, vesnická plíce deset minut v kuse nevydrží. */
export type Fours<T> = [T[], T[], T[]];

/** Kolik procent zápasu odehraje první čtveřice. */
export const FIRST_FOUR_SHARES = [33, 45, 60] as const;
export type FirstFourShare = (typeof FIRST_FOUR_SHARES)[number];
/** Jak se podle toho podělí všechny tři. */
export const SHARE_SPLITS: Record<FirstFourShare, readonly [number, number, number]> = {
  33: [1 / 3, 1 / 3, 1 / 3], 45: [0.45, 0.35, 0.2], 60: [0.6, 0.3, 0.1],
};

export type TimeoutRule = "two_goals" | "pressure";

export type VenueKey = "sokol_hall" | "school_gym" | "bubble" | "culture_house" | "riding_hall" | "main_hall";

export interface VenueEffect {
  /** Násobek úbytku noh. */
  drain: number;
  /** Body k síle podle stylu. */
  style: Partial<Record<HallStyle, number>>;
  /** Kolik bodů síly přidá hráči každý bod fyzické síly nad průměr. */
  strength: number;
  /** Podíl šancí, které skončí kiksem. */
  slip: number;
  /** Násobek výhody rychlých hráčů při brejcích. */
  speed: number;
  injury: number;
}

export const VENUE_EFFECTS: Record<VenueKey, VenueEffect> = {
  sokol_hall: { drain: 1, style: { passing: 2 }, strength: 0, slip: 0, speed: 1, injury: 1 },
  school_gym: { drain: 1, style: { press: 1 }, strength: 0.15, slip: 0, speed: 1, injury: 1.5 },
  bubble: { drain: 1.3, style: {}, strength: 0, slip: 0, speed: 1, injury: 1 },
  culture_house: { drain: 1, style: {}, strength: 0, slip: 0.15, speed: 1, injury: 1 },
  riding_hall: { drain: 1.1, style: { counter: -1 }, strength: 0, slip: 0, speed: 0, injury: 1 },
  main_hall: { drain: 1, style: {}, strength: 0, slip: 0, speed: 1, injury: 1 },
};

export interface HallPlayer {
  id: string;
  name: string;
  /** Halové číslo; u brankáře síla v brance. */
  hall: number;
  finishing: number;
  passing: number;
  technique: number;
  speed: number;
  strength: number;
  stamina: number;
  workRate: number;
  discipline: number;
  injuryProneness: number;
  /** Zásoba sil 0 až 100 před zápasem. */
  legs: number;
}

export interface HallPlan {
  style: HallStyle;
  share: FirstFourShare;
  timeoutRule: TimeoutRule;
  flyingKeeper: boolean;
}

export interface HallTeam {
  teamId: string;
  keeper: HallPlayer;
  fours: Fours<HallPlayer>;
  /** Kdo jde za zraněného, v pořadí. */
  bench: HallPlayer[];
  plan: HallPlan;
  /** Vůdcovství kapitána: od 60 si o přestávce sám všimne, že tým hraje přesně to, co soupeři sedí. */
  captainLeadership: number;
}

export type Side = "home" | "away";

export type HallEventType =
  | "goal" | "save" | "miss" | "post" | "slip" | "timeout" | "suspension" | "injury" | "flying_keeper" | "style" | "empty_net";

export interface HallEvent {
  minute: number;
  type: HallEventType;
  side: Side;
  playerId: string | null;
  assistId?: string | null;
  /** Kdo vystřelil, když `playerId` je brankář, který zasáhl. */
  shooterId?: string;
  style?: HallStyle;
}

export interface HallSideState {
  score: number;
  style: HallStyle;
  share: FirstFourShare;
  timeoutUsed: boolean;
  flyingKeeper: boolean;
  /** Do které minuty (včetně) hraje tým o jednoho míň. */
  shortUntil: number;
  /** Góly inkasované v řadě. */
  concededInRow: number;
  fours: Fours<string>;
  bench: string[];
  legs: Record<string, number>;
  minutes: Record<string, number>;
  shots: number;
  saves: number;
}

export interface Shootout { home: number; away: number; kicks: Array<{ side: Side; playerId: string | null; goal: boolean }> }

export interface HallMatchState {
  minute: number;
  home: HallSideState;
  away: HallSideState;
  /** −100 až 100, kladné = tlačí domácí. */
  pressure: number;
  events: HallEvent[];
  shootout: Shootout | null;
}

export interface HallMatchInput {
  matchId: string;
  home: HallTeam;
  away: HallTeam;
  venue: VenueKey;
  /** Při remíze rozhodnou penalty. */
  knockout: boolean;
}

/** Kolik šancí za minutu mají dva stejně silné týmy (na jeden tým). */
const BASE_CHANCES = 0.44;
/** Podíl šancí, které končí gólem, proti průměrnému brankáři. */
const BASE_CONVERSION = 0.215;
/** O kolik bodů síly musí být tým lepší, aby měl e-násobek šancí. */
const STRENGTH_SCALE = 70;
/** Průměrná síla v brance u klubů s trenérem (produkce 22. 12. 2026). */
const KEEPER_MEAN = 75;
const STYLE_EDGE = 4;
const STYLE_FIT = 0.15;
/** Naladěno simulací na dva zápasy denně: ráno 98, 82, 74 a 70, po druhém zápase čtvrtého dne zbývá asi 36. */
const LEGS_PER_MINUTE = 2.5;
/** Dlouhé střídání bolí víc než úměrně: vesnický hráč se v krátké pauze nevydýchá. 1 = třetina času. */
const effort = (time: number) => 0.4 + 1.8 * time;

const other = (side: Side): Side => (side === "home" ? "away" : "home");
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  // Sousední minuty se liší jedním znakem; bez promíchání by začínaly podobnými čísly.
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Kolik z halového čísla zbude při daných nohách: svěží 100 %, prázdné nohy 60 %. */
export function legsFactor(legs: number): number {
  return 1 - 0.4 * Math.pow(1 - clamp(legs, 0, 100) / 100, 1.3);
}

/** Jak hráčům sedí styl, na stejné stupnici pro všechny tři. */
function styleSkill(p: HallPlayer, style: HallStyle, speedMul: number): number {
  if (style === "passing") return (p.passing + p.technique) / 2;
  if (style === "press") return (p.stamina + p.workRate) / 2;
  return (45 + (p.speed - 45) * speedMul + p.finishing) / 2;
}

/** Jak který styl hráčům v dané hale sedí, v bodech síly týmu. */
export function styleFits(players: HallPlayer[], venue: VenueKey): Record<HallStyle, number> {
  const effect = VENUE_EFFECTS[venue];
  return Object.fromEntries(HALL_STYLES.map((s) => [s, mean(players.map((p) => styleSkill(p, s, effect.speed))) * STYLE_FIT + (effect.style[s] ?? 0)])) as Record<HallStyle, number>;
}

/** Styl, který hráčům sedí nejvíc. Pro kapitána, když trenér nic neřekl, a pro AI kluby. */
export function bestStyle(players: HallPlayer[], venue: VenueKey): HallStyle {
  const fits = styleFits(players, venue);
  return [...HALL_STYLES].sort((a, b) => fits[b] - fits[a])[0];
}

type Roster = ReadonlyMap<string, HallPlayer>;

/**
 * Jakou část zápasu odehraje hráč které čtveřice. Čas neúplné čtveřice si podělí všichni,
 * nikdo ale nemůže být na palubovce víc než celý zápas.
 */
function timeByFour(side: Pick<HallSideState, "share" | "fours">): number[] {
  const split = SHARE_SPLITS[side.share];
  const covered = split.reduce((sum, part, i) => sum + (part * side.fours[i].length) / 4, 0);
  return split.map((part) => (covered > 0 ? Math.min(1, part / covered) : 0));
}

function courtStrength(side: HallSideState, roster: Roster, venue: VenueEffect): number {
  const time = timeByFour(side);
  let onCourt = 0;
  let total = 0;
  side.fours.forEach((ids, i) => {
    if (ids.length === 0) return;
    const players = ids.map((id) => roster.get(id) as HallPlayer);
    const value = mean(players.map((p) => p.hall * legsFactor(side.legs[p.id]) + (p.strength - 45) * venue.strength));
    const fits = HALL_STYLES.map((s) => mean(players.map((p) => styleSkill(p, s, venue.speed))));
    const fit = fits[HALL_STYLES.indexOf(side.style)] - mean(fits);
    onCourt += time[i] * ids.length;
    total += time[i] * ids.length * (value + fit * STYLE_FIT);
  });
  if (onCourt === 0) return 0;
  // Kdo nedá dohromady čtyři hráče na palubovku, hraje v oslabení celý zápas.
  return total / onCourt - Math.max(0, 4 - onCourt) * 6 + (venue.style[side.style] ?? 0);
}

function initialSide(team: HallTeam): HallSideState {
  const everyone = [team.keeper, ...team.fours.flat(), ...team.bench];
  return {
    score: 0, style: team.plan.style, share: team.plan.share, timeoutUsed: false, flyingKeeper: false,
    shortUntil: 0, concededInRow: 0,
    fours: team.fours.map((four) => four.map((p) => p.id)) as Fours<string>,
    bench: team.bench.map((p) => p.id),
    legs: Object.fromEntries(everyone.map((p) => [p.id, p.legs])),
    minutes: Object.fromEntries(everyone.map((p) => [p.id, 0])),
    shots: 0, saves: 0,
  };
}

function pickPlayer(rng: Rng, side: HallSideState, roster: Roster, weight: (p: HallPlayer) => number, exclude?: string): HallPlayer | null {
  // Kdo je na palubovce déle, má k míči blíž: čas čtveřice krát to, co hráč umí.
  const time = timeByFour(side);
  const pool = side.fours.flatMap((ids, i) => ids.filter((id) => id !== exclude).map((id) => ({ player: roster.get(id) as HallPlayer, time: time[i] })));
  if (pool.length === 0) return null;
  const players = pool.map((x) => x.player);
  const weights = pool.map((x) => x.time * Math.max(1, weight(x.player)));
  let r = rng.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < players.length; i++) {
    r -= weights[i];
    if (r <= 0) return players[i];
  }
  return players[players.length - 1];
}

function takeTimeout(state: HallMatchState, side: Side, minute: number): void {
  const own = state[side];
  if (own.timeoutUsed) return;
  own.timeoutUsed = true;
  own.concededInRow = 0;
  // Oddechák srazí jen tlak soupeře, vlastní nálet by si tým zabrzdil sám.
  const against = side === "home" ? state.pressure < 0 : state.pressure > 0;
  state.pressure *= against ? 0.15 : 0.7;
  state.events.push({ minute, type: "timeout", side, playerId: null });
}

function changeStyle(state: HallMatchState, side: Side, style: HallStyle, minute: number): void {
  if (state[side].style === style) return;
  state[side].style = style;
  // Než si to sednou, soupeř si vezme kousek tlaku.
  state.pressure = clamp(state.pressure + (side === "home" ? -8 : 8), -100, 100);
  state.events.push({ minute, type: "style", side, playerId: null, style });
}

/** Celý zápas, ve vyřazovací části i s penaltami. Stejný vstup dá pokaždé stejný průběh. */
export function playMatch(input: HallMatchInput): HallMatchState {
  const venue = VENUE_EFFECTS[input.venue];
  const teams: Record<Side, HallTeam> = { home: input.home, away: input.away };
  const rosters: Record<Side, Roster> = {
    home: new Map([input.home.keeper, ...input.home.fours.flat(), ...input.home.bench].map((p) => [p.id, p])),
    away: new Map([input.away.keeper, ...input.away.fours.flat(), ...input.away.bench].map((p) => [p.id, p])),
  };
  const state: HallMatchState = { minute: 0, home: initialSide(input.home), away: initialSide(input.away), pressure: 0, events: [], shootout: null };

  for (let minute = 1; minute <= MATCH_MINUTES; minute++) {
    const rng = createRng(seedOf(`${input.matchId}:${minute}`));
    state.minute = minute;

    // 1. Pokyny, které trenér nechal lavičce
    for (const side of ["home", "away"] as const) {
      const own = state[side];
      const flies = teams[side].plan.flyingKeeper && minute >= FLYING_KEEPER_FROM && own.score < state[other(side)].score;
      if (flies && !own.flyingKeeper) state.events.push({ minute, type: "flying_keeper", side, playerId: null });
      own.flyingKeeper = flies;

      const rule = teams[side].plan.timeoutRule;
      const against = side === "home" ? -state.pressure : state.pressure;
      if (!own.timeoutUsed && ((rule === "two_goals" && own.concededInRow >= 2) || (rule === "pressure" && against >= 45))) takeTimeout(state, side, minute);
    }
    // Zkušený kapitán o přestávce přehodí styl, když soupeři hraje do karet.
    if (minute === HALF_MINUTES + 1) {
      const seen = { home: state.home.style, away: state.away.style };
      for (const side of ["home", "away"] as const) {
        if (teams[side].captainLeadership < 60) continue;
        if (STYLE_BEATS[seen[other(side)]] !== seen[side]) continue;
        changeStyle(state, side, HALL_STYLES.find((s) => STYLE_BEATS[s] === seen[other(side)]) as HallStyle, minute);
      }
    }

    // 2. Síla na palubovce
    const strength: Record<Side, number> = {
      home: courtStrength(state.home, rosters.home, venue), away: courtStrength(state.away, rosters.away, venue),
    };
    for (const side of ["home", "away"] as const) {
      if (STYLE_BEATS[state[side].style] === state[other(side)].style) strength[side] += STYLE_EDGE;
      if (state[side].shortUntil >= minute) strength[side] -= 12;
    }
    const pace = (state.home.style === "press" ? 1.08 : state.home.style === "counter" ? 0.92 : 1)
      * (state.away.style === "press" ? 1.08 : state.away.style === "counter" ? 0.92 : 1);

    // 3. Šance. Pořadí stran je losem, ať domácí nestřílí vždycky první.
    const order: Side[] = rng.random() < 0.5 ? ["home", "away"] : ["away", "home"];
    for (const side of order) {
      const own = state[side];
      const opp = state[other(side)];
      const push = (side === "home" ? state.pressure : -state.pressure) / 100;
      let rate = BASE_CHANCES * pace * Math.exp((strength[side] - strength[other(side)]) / STRENGTH_SCALE + push * 0.35);
      if (own.flyingKeeper) rate *= 1.7;
      if (opp.flyingKeeper) rate *= 1.25;
      const chances = Math.floor(rate) + (rng.random() < rate % 1 ? 1 : 0) + (rng.random() < rate * 0.2 ? 1 : 0);
      for (let c = 0; c < chances; c++) {
        const shooter = pickPlayer(rng, own, rosters[side], (p) => p.finishing);
        if (!shooter) continue;
        own.shots++;
        const emptyNet = opp.flyingKeeper;
        if (!emptyNet && rng.random() < venue.slip) {
          state.events.push({ minute, type: "slip", side, playerId: shooter.id });
          continue;
        }
        const keeper = teams[other(side)].keeper;
        const conversion = emptyNet ? 0.6 : clamp(
          BASE_CONVERSION * Math.exp((shooter.finishing * legsFactor(own.legs[shooter.id]) - 45) / 130 - (keeper.hall - KEEPER_MEAN) / 110), 0.08, 0.7,
        );
        const roll = rng.random();
        if (roll < conversion) {
          const passer = rng.random() < 0.72 ? pickPlayer(rng, own, rosters[side], (p) => p.passing, shooter.id) : null;
          own.score++;
          own.concededInRow = 0;
          opp.concededInRow++;
          // Gól v přesilovce trest ukončí.
          if (opp.shortUntil >= minute) opp.shortUntil = minute - 1;
          state.pressure = clamp(state.pressure + (side === "home" ? 14 : -14), -100, 100);
          state.events.push({ minute, type: emptyNet ? "empty_net" : "goal", side, playerId: shooter.id, assistId: passer?.id ?? null });
        } else if (roll < conversion + 0.05) {
          state.events.push({ minute, type: "post", side, playerId: shooter.id });
        } else if (!emptyNet && roll < conversion + 0.4) {
          opp.saves++;
          state.events.push({ minute, type: "save", side: other(side), playerId: keeper.id, shooterId: shooter.id });
        } else {
          state.events.push({ minute, type: "miss", side, playerId: shooter.id });
        }
      }
    }

    // 4. Fauly a zranění
    for (const side of ["home", "away"] as const) {
      const own = state[side];
      if (own.shortUntil < minute && rng.random() < (own.style === "press" ? 0.03 : 0.018)) {
        const sinner = pickPlayer(rng, own, rosters[side], (p) => 110 - p.discipline);
        if (sinner) {
          own.shortUntil = minute + 2;
          state.events.push({ minute, type: "suspension", side, playerId: sinner.id });
        }
      }
      if (rng.random() < 0.0022 * venue.injury) {
        const hurt = pickPlayer(rng, own, rosters[side], (p) => p.injuryProneness + (100 - own.legs[p.id]));
        if (hurt) {
          const four = own.fours.findIndex((ids) => ids.includes(hurt.id));
          const sub = own.bench.shift();
          own.fours[four] = own.fours[four].flatMap((id) => (id === hurt.id ? (sub ? [sub] : []) : [id]));
          state.events.push({ minute, type: "injury", side, playerId: hurt.id });
        }
      }
    }

    // 5. Nohy a tlak
    for (const side of ["home", "away"] as const) {
      const own = state[side];
      const styleDrain = own.style === "press" ? 1.2 : own.style === "counter" ? 0.9 : 1;
      const times = timeByFour(own);
      own.fours.forEach((ids, i) => {
        const time = times[i];
        for (const id of ids) {
          const p = rosters[side].get(id) as HallPlayer;
          own.minutes[id] += time;
          own.legs[id] = Math.max(0, own.legs[id] - time * effort(time) * LEGS_PER_MINUTE * (1.4 - p.stamina / 110) * styleDrain * venue.drain);
        }
      });
      own.minutes[teams[side].keeper.id] += 1;
    }
    state.pressure = clamp(state.pressure * 0.82 + (strength.home - strength.away) * 0.35 + (rng.random() * 2 - 1) * 26, -100, 100);
    if (minute === HALF_MINUTES) state.pressure *= 0.3;
  }

  if (input.knockout && state.home.score === state.away.score) state.shootout = penalties(input, state, rosters);
  return state;
}

/** Penalty: tři série, pak po jedné. Kopou nejlepší zakončovatelé, kteří jsou v zápase. */
function penalties(input: HallMatchInput, state: HallMatchState, rosters: Record<Side, Roster>): Shootout {
  const rng = createRng(seedOf(`${input.matchId}:penalties`));
  const takers = (side: Side) => state[side].fours.flat().map((id) => rosters[side].get(id) as HallPlayer).sort((a, b) => b.finishing - a.finishing);
  const list = { home: takers("home"), away: takers("away") };
  const kick = (side: Side, round: number) => {
    const keeper = (side === "home" ? input.away : input.home).keeper;
    const taker = list[side][round % Math.max(1, list[side].length)];
    const goal = rng.random() < clamp(0.68 + ((taker?.finishing ?? 30) - 45) / 250 - (keeper.hall - KEEPER_MEAN) / 250, 0.4, 0.9);
    score.kicks.push({ side, playerId: taker?.id ?? null, goal });
    if (goal) score[side]++;
  };
  const score: Shootout = { home: 0, away: 0, kicks: [] };
  for (let round = 0; ; round++) {
    kick("home", round);
    kick("away", round);
    if (round >= 2 && score.home !== score.away) return score;
    // Pojistka proti nekonečné sérii; za dvacet kol se rozhodne prakticky vždy.
    if (round >= 30) return rng.random() < 0.5 ? { ...score, home: score.home + 1 } : { ...score, away: score.away + 1 };
  }
}

export function winnerOf(state: HallMatchState): Side | null {
  if (state.home.score !== state.away.score) return state.home.score > state.away.score ? "home" : "away";
  if (state.shootout) return state.shootout.home > state.shootout.away ? "home" : "away";
  return null;
}

/** Odpoledne mezi dvěma zápasy vrátí necelou třetinu toho co noc. */
export const AFTERNOON_REST = 0.3;

/** Nohy po noci: chybějící síly se doplní zčásti, vytrvalejším víc. */
export function legsAfterNight(legs: number, stamina: number, nightMul = 1): number {
  return clamp(legs + (100 - legs) * clamp((0.35 + stamina * 0.003) * nightMul, 0, 1), 0, 100);
}
