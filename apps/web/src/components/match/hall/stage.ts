/**
 * Halový zápas ve 2D: kdo kde je. Pohled je do tělocvičny zepředu, nahoře zeď a pod ní palubovka, takže menší `y`
 * znamená dál od diváka. Jednotky jsou jednotky obrázku (VIEW), výška `h` se od `y` odečítá.
 *
 * Scéna se skládá z beatů: každý beat dá každé figuře místo, kam do té doby doběhne, a míči říká, u koho je nebo kam
 * letí. Kreslení (draw.ts) z klipu jen čte stav v daném čase.
 */

import { paceOf } from "./body";
import { touchesAround } from "./footwork";
import { runnerAt } from "./motion";
import { clamp, DEPTH, distance, lerp, type Point } from "./math";
import type { Party } from "./party";
import type { Save } from "./saves";
import type { HallPerson } from "./types";

export { DEPTH };

export { clamp, distance, lerp, type Point } from "./math";
export type { HallPerson } from "./types";

export const VIEW = { width: 160, height: 100 } as const;
export const COURT = { left: 16, right: 144, top: 46, bottom: 91, midX: 80, midY: 68.5 } as const;
export const GOAL = { half: 8.5, height: 10, depth: 5 } as const;
/** Kolik z metru do hloubky haly zbude na obrázku a jak velký je hráč podle toho, jak daleko od diváka stojí. */
export const sizeAt = (y: number) => 0.94 + ((y - COURT.top) / (COURT.bottom - COURT.top)) * 0.27;
/** Kde končí podlaha a začíná zadní zeď. */
export const WALL_Y = 35;
/** Střídačky dole u diváka: domácí vlevo, hosté vpravo. */
export const BENCH = { y: 96, home: 50, away: 110 } as const;

export type Side = "home" | "away";
export const SIDES = ["home", "away"] as const;
export const other = (side: Side): Side => (side === "home" ? "away" : "home");
/** Domácí hrají po celý zápas zleva doprava, stejně jako v ligovém záznamu. */
export const direction = (side: Side) => (side === "home" ? 1 : -1);
/** Branka, na kterou tým útočí. */
export const goalX = (attacker: Side) => (attacker === "home" ? COURT.right : COURT.left);

export type HallStyle = "passing" | "counter" | "press";

export interface Spot extends Point { h: number }
/** `run` = ví, kam běží a kdy tam má být; `drift` = přesouvá se do postavení; `still` = drží místo. */
export type Mode = "run" | "drift" | "still";
export interface Key extends Point { t: number; mode: Mode }
export type Pose = "cheer" | "dive" | "down" | "slip" | "listen" | "limp" | "sad" | "shake" | "train";
export interface PoseSpan { figure: number; from: number; to: number; pose: Pose }
/** Kdo je od času `from` za figurou schovaný; null = figura na hřišti není. */
interface Stint { from: number; person: HallPerson | null }
export type BallPhase =
  | { from: number; to: number; kind: "hold"; figure: number }
  | { from: number; to: number; kind: "pass"; start: number; end: number; /** Kdo míč měl, ten právě odešel; letí z místa, kde ho nechal. */ left?: boolean }
  | { from: number; to: number; kind: "fly"; start: number | Spot; end: number | Spot; arc: number };

export type CueKind =
  | "kickoff" | "chance" | "goal" | "save" | "miss" | "post" | "slip" | "timeout" | "suspension" | "injury" | "flying_keeper" | "style" | "scored" | "missed";
/** Co se zrovna stalo: nápis přes obraz. `event` je pořadí události v zápase, `kick` pořadí kopu v rozstřelu. */
export interface Cue { at: number; until: number; kind: CueKind; side: Side; figure: number | null; event: number | null; kick: number | null; spot: Spot | null }
/** Bublina s hláškou. `crowd` mluví od zdi, trenéři od střídačky. */
export interface Shout { at: number; until: number; from: "crowd" | Side; text: string }

export interface Clip {
  seconds: number;
  /** Klip se opakuje dokola (rozcvička, děti o přestávce, oslava na konci). */
  loop: boolean;
  tracks: Key[][];
  stints: Stint[][];
  poses: PoseSpan[];
  /** Zákroky brankářů; každý má i svoji pózu `dive`. */
  saves: Save[];
  /** Společné oslavy gólu. */
  parties: Party[];
  ball: BallPhase[];
  /** Druhý míč při rozcvičce, kdy se střílí na obě branky. */
  secondBall: BallPhase[] | null;
  cues: Cue[];
  shouts: Shout[];
  /** Na hřišti jsou děti, ne týmy. */
  kids: boolean;
  /** Oslava po zápase: konfety a jásající tribuna. */
  party: boolean;
}

export type Slot = 0 | 1 | 2 | 3 | 4;
export const FIELD_SLOTS = [1, 2, 3, 4] as const;
/** Figura = strana a místo: 0 brankář, 1 vzadu, 2 a 3 na křídlech, 4 vpředu. */
export const figureOf = (side: Side, slot: Slot) => (side === "home" ? 0 : 5) + slot;
export const sideOfFigure = (figure: number): Side => (figure < 5 ? "home" : "away");
export const slotOfFigure = (figure: number) => (figure % 5) as Slot;
export const FIGURES = 10;

export function seededRandom(seed: string): () => number {
  let a = 0;
  for (let i = 0; i < seed.length; i++) a = (Math.imul(a, 31) + seed.charCodeAt(i)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Klus do postavení (krát tempo hráče) a sprint toho, o koho jde (jednotky za vteřinu). */
const JOG = 18;
const SPRINT = 30;
/** Blíž k sobě si dva hráči nestoupnou. */
const ELBOW_ROOM = 5;

/** Jak hluboko tým brání: nátlak je u míče, zalezlí u vlastní branky. */
const DEFENCE_GAP: Record<HallStyle, number> = { press: 5, passing: 10, counter: 17 };

/** Kam patří hráč na místě `slot`, když je míč v bodě `ball` a má ho strana `holder`. */
export function formation(side: Side, slot: Slot, ball: Point, holder: Side, style: HallStyle, flying: boolean): Point {
  const d = direction(side), own = goalX(other(side));
  const inCourt = (x: number, y: number): Point => ({ x: clamp(x, COURT.left + 7, COURT.right - 7), y: clamp(y, COURT.top + 3, COURT.bottom - 2) });
  if (slot === 0) {
    if (flying) return inCourt(side === holder ? ball.x - d * 14 : COURT.midX - d * 18, COURT.midY + 9);
    return { x: own + d * 4, y: COURT.midY + clamp((ball.y - COURT.midY) * 0.3, -5, 5) };
  }
  if (side === holder) {
    if (slot === 1) return inCourt(ball.x - d * 22, lerp(ball.y, COURT.midY, 0.6));
    if (slot === 2) return inCourt(ball.x + d * 9, 53);
    if (slot === 3) return inCourt(ball.x + d * 4, 84);
    const far = goalX(side) - d * 13;
    const x = ball.x + d * 25;
    return inCourt(d > 0 ? Math.min(x, far) : Math.max(x, far), COURT.midY + (ball.y < COURT.midY ? 7 : -7));
  }
  const gap = DEFENCE_GAP[style];
  // Obránci zůstávají mezi míčem a vlastní brankou, ale do brankoviště si nestoupnou a u něj nestojí v jedné řadě.
  const behind = (n: number, limit: number) => { const x = ball.x - d * n, line = own + d * limit; return d > 0 ? Math.max(x, line) : Math.min(x, line); };
  if (slot === 4) return inCourt(behind(gap, 24), ball.y);
  if (slot === 1) return inCourt(behind(gap + 24, 10), COURT.midY);
  return inCourt(behind(gap + 12, slot === 2 ? 15 : 18), slot === 2 ? 56 : 81);
}

/** Rozestavení před výkopem: každý na své půlce, rozehrávající u míče. */
export function lineUp(side: Side, slot: Slot, kicking: Side): Point {
  const d = direction(side);
  if (slot === 0) return { x: goalX(other(side)) + d * 4, y: COURT.midY };
  if (slot === 4) return { x: COURT.midX - d * (side === kicking ? 2.5 : 13), y: COURT.midY };
  if (slot === 1) return { x: COURT.midX - d * 40, y: COURT.midY };
  return { x: COURT.midX - d * 22, y: slot === 2 ? 55 : 82 };
}

export interface StageStart {
  positions: Point[];
  people: (HallPerson | null)[];
  /** Figura, která má míč. */
  owner: number;
}

interface MoveOptions {
  /** Kam běží ti, o které jde; ostatní drží postavení. */
  runs?: Map<number, Point>;
  /** Figury, které zůstanou, kde jsou. */
  still?: Set<number>;
  /** Na konci beatu musí být všichni přesně na místě, i kdyby museli sprintovat. */
  exact?: boolean;
}

/** Stavebnice klipu: drží čas, kde kdo je a kdo má míč. */
export class Stage {
  t = 0;
  readonly pos: Point[];
  readonly people: (HallPerson | null)[];
  owner: number;
  readonly flying: Record<Side, boolean>;
  readonly styles: Record<Side, HallStyle>;
  private readonly clip: Clip;

  constructor(start: StageStart, readonly random: () => number, context: { styles: Record<Side, HallStyle>; flying: Record<Side, boolean> }, kids = false) {
    this.pos = start.positions.map((p) => ({ ...p }));
    this.people = [...start.people];
    this.owner = start.owner;
    this.styles = { ...context.styles };
    this.flying = { ...context.flying };
    this.clip = {
      seconds: 0, loop: false, kids, party: false, poses: [], saves: [], parties: [], ball: [], secondBall: null, cues: [], shouts: [],
      tracks: this.pos.map((p) => [{ t: 0, mode: "still", ...p }]), stints: this.people.map((person) => [{ from: 0, person }]),
    };
  }

  between(lo: number, hi: number) { return lo + (hi - lo) * this.random(); }
  pick<T>(items: readonly T[]): T { return items[Math.floor(this.random() * items.length) % items.length]; }
  onCourt(figure: number) { return this.people[figure] !== null; }

  /** Uplyne `dt`: všichni se přesunou, `ball` je bod, kolem kterého se hraje, `holder` strana s míčem. */
  move(dt: number, ball: Point, holder: Side, { runs = new Map(), still = new Set(), exact = false }: MoveOptions = {}): void {
    const targets = this.pos.map((from, i) => {
      const person = this.people[i];
      if (still.has(i) || !person) return from;
      const run = runs.get(i);
      if (exact && run) return run;
      const side = sideOfFigure(i), slot = slotOfFigure(i);
      const base = run ?? formation(side, slot, ball, holder, this.styles[side], this.flying[side]);
      const shaky = run || slot === 0 ? base : { x: base.x + this.between(-3, 3), y: base.y + this.between(-2.5, 2.5) };
      const reach = (run ? SPRINT : JOG * paceOf(person)) * dt, far = distance(from, shaky);
      return far <= reach ? shaky : { x: lerp(from.x, shaky.x, reach / far), y: lerp(from.y, shaky.y, reach / far) };
    });
    // Kdo by stál někomu na nohou, uhne do strany; ti, o které jde, neuhýbají.
    if (!exact) targets.forEach((p, i) => {
      if (runs.has(i) || still.has(i) || !this.onCourt(i) || slotOfFigure(i) === 0) return;
      const crowding = targets.findIndex((q, j) => j !== i && this.onCourt(j) && (j < i || runs.has(j)) && distance(p, q) < ELBOW_ROOM);
      if (crowding >= 0) targets[i] = { x: p.x, y: clamp(p.y + (p.y >= targets[crowding].y ? ELBOW_ROOM : -ELBOW_ROOM), COURT.top + 2, COURT.bottom - 1) };
    });
    this.t += dt;
    targets.forEach((p, i) => { this.pos[i] = { ...p }; this.clip.tracks[i].push({ t: this.t, mode: still.has(i) ? "still" : runs.has(i) ? "run" : "drift", ...p }); });
  }

  /** Míč drží `owner` od `from` do teď. */
  hold(from: number): void {
    if (this.t > from) this.clip.ball.push({ from, to: this.t, kind: "hold", figure: this.owner });
  }

  /** Přihrávka (nebo zisk, když je příjemce od soupeře) na začátku beatu, který trval od `from` do teď. */
  passed(to: number, from: number, flight = 0.45, left = false): void {
    let landed = from;
    if (left || to !== this.owner) {
      // Dlouhá přihrávka letí déle, ať míč nepřeskočí halu v jednom snímku.
      const far = distance(routeAt(this.clip, this.owner, from), this.pos[to]);
      landed = Math.min(this.t, from + Math.max(flight, far / 120));
      this.clip.ball.push({ from, to: landed, kind: "pass", start: this.owner, end: to, ...(left && { left }) });
    }
    this.owner = to;
    this.hold(landed);
  }

  fly(from: number, to: number, end: number | Spot, arc: number, start: number | Spot = this.owner): void {
    this.clip.ball.push({ from, to, kind: "fly", start, end, arc });
  }

  rest(spot: Spot, from: number, to: number): void {
    if (to > from) this.clip.ball.push({ from, to, kind: "fly", start: spot, end: spot, arc: 0 });
  }

  pose(figure: number, pose: Pose, from: number, to: number): void { this.clip.poses.push({ figure, from, to, pose }); }
  celebrate(party: Party): void { this.clip.parties.push(party); }
  save(save: Save): void {
    this.clip.saves.push(save);
    this.pose(save.figure, "dive", save.from, save.to);
  }
  swap(figure: number, person: HallPerson | null, from = this.t): void {
    this.people[figure] = person;
    this.clip.stints[figure].push({ from, person });
  }
  /** Kdy se na místě figury naposledy střídalo. */
  lastSwap(figure: number): number { return this.clip.stints[figure].at(-1)?.from ?? 0; }
  cue(kind: CueKind, side: Side, at: number, seconds: number, more: Partial<Pick<Cue, "figure" | "event" | "kick" | "spot">> = {}): void {
    this.clip.cues.push({ at, until: at + seconds, kind, side, figure: null, event: null, kick: null, spot: null, ...more });
  }
  shout(from: Shout["from"], text: string, at: number, seconds = 2.6): void { this.clip.shouts.push({ at, until: at + seconds, from, text }); }

  finish({ loop = false, party = false }: { loop?: boolean; party?: boolean } = {}): Clip {
    this.clip.cues.sort((a, b) => a.at - b.at);
    this.clip.shouts.sort((a, b) => a.at - b.at);
    return { ...this.clip, loop, party, seconds: this.t };
  }
}

// ─── Čtení klipu ────────────────────────────────────────────────────────────

/** Hrubá trasa figury po hladké křivce mezi beaty. Skutečný běh po ní počítá motion.ts. */
export function routeAt(clip: Clip, figure: number, t: number): Point {
  const keys = clip.tracks[figure];
  const n = keys.findIndex((k) => k.t > t);
  if (n < 0) return keys[keys.length - 1];
  if (n === 0) return keys[0];
  const a = keys[n - 1], b = keys[n], span = b.t - a.t, s = (t - a.t) / span;
  const slope = (i: number, axis: "x" | "y") => {
    const last = keys.length - 1;
    // Klip, který se opakuje, na sebe na konci plynule naváže; jinak se na krajích stojí.
    if (i === 0 || i === last) return clip.loop && last > 1 ? ((keys[1][axis] - keys[last - 1][axis]) / (keys[1].t + keys[last].t - keys[last - 1].t)) * span : 0;
    const before = keys[i - 1], after = keys[i + 1];
    return after.t === before.t ? 0 : ((after[axis] - before[axis]) / (after.t - before.t)) * span;
  };
  const curve = (axis: "x" | "y") => {
    const s2 = s * s, s3 = s2 * s;
    const value = (2 * s3 - 3 * s2 + 1) * a[axis] + (s3 - 2 * s2 + s) * slope(n - 1, axis) + (3 * s2 - 2 * s3) * b[axis] + (s3 - s2) * slope(n, axis);
    // Křivka nesmí hráče vynést za místo, kam míří.
    return clamp(value, Math.min(a[axis], b[axis]) - 2, Math.max(a[axis], b[axis]) + 2);
  };
  return { x: curve("x"), y: curve("y") };
}

/** Kde figura v čase `t` opravdu je. */
export const figureAt = (clip: Clip, figure: number, t: number): Point => runnerAt(clip, figure, t);

/** Zákrok, který brankář v čase `t` zrovna dělá. */
export const saveAt = (clip: Clip, figure: number, t: number): Save | null => clip.saves.find((s) => s.figure === figure && s.from <= t && t < s.to) ?? null;
export const personAt = (clip: Clip, figure: number, t: number): HallPerson | null => clip.stints[figure].findLast((s) => s.from <= t)?.person ?? null;
export const poseAt = (clip: Clip, figure: number, t: number): PoseSpan | null => clip.poses.findLast((p) => p.figure === figure && p.from <= t && t < p.to) ?? null;

/** Kdo po zápase slaví; null = remíza nebo se ještě hraje. */
export const winnerOf = (clip: Clip): Side | null => {
  const happy = clip.party ? clip.poses.find((p) => p.pose === "cheer" || p.pose === "train") : null;
  return happy ? sideOfFigure(happy.figure) : null;
};

type Place = (clip: Clip, figure: number, t: number) => Point & { yaw?: number; vx?: number; vy?: number; /** Jaká část doby mezi dvěma dotyky s míčem uplynula. */ touch?: number };
/** Hráč i s tím, kdy se nohou dotkne míče: předkopává si ho krokem, ne podle hodin. */
const dribblerAt: Place = (clip, figure, t) => {
  const touches = touchesAround(clip, figure, t), span = touches ? touches.next - touches.last : 0;
  // Kdo skoro stojí, má míč u nohy.
  return { ...runnerAt(clip, figure, t), touch: touches && span < 0.95 ? (t - touches.last) / span : 0 };
};
/** Jak vysoko má brankář míč, když ho drží. */
export const HELD = 5;
/** Míč u nohy na straně, kam se hráč kouká: v běhu si ho předkopne a doběhne, v otočce ho stáhne pod sebe. Brankář ho drží v rukou. */
function atFeet(clip: Clip, figure: number, t: number, place: Place): Spot {
  const p = place(clip, figure, t), yaw = p.yaw ?? (sideOfFigure(figure) === "home" ? 0 : Math.PI), right = Math.cos(yaw), near = Math.sin(yaw) * DEPTH;
  if (slotOfFigure(figure) === 0) return { x: p.x + right * 2.2, y: p.y + 0.6 + near * 1.6, h: HELD };
  const u = p.touch ?? 0, ahead = 3.4 * Math.sqrt(u) * (1 - u) * 1.6;
  // Na krajích klipu a po převzetí je míč přímo u nohy, ať na přelomu neposkočí.
  const calm = clamp(Math.min(t, clip.seconds - t) / 0.4, 0, 1), pushed = calm * Math.min(1, Math.hypot(p.vx ?? 0, p.vy ?? 0) / 17);
  const far = 2.5 + ahead * pushed;
  return { x: p.x + right * far, y: p.y + 0.6 + near * far, h: 0 };
}

/** Míč v čase `t`, když hráči stojí tam, kam je dá `place`. */
export function ballOn(clip: Clip, t: number, phases: BallPhase[], place: Place): Spot {
  const n = Math.max(0, phases.findLastIndex((p) => p.from <= t)), phase = phases[n], spot = (end: number | Spot, at: number) => (typeof end === "number" ? atFeet(clip, end, at, place) : end);
  if (phase.kind === "hold") {
    const at = Math.min(t, phase.to), feet = atFeet(clip, phase.figure, at, place), before = phases[n - 1], since = at - phase.from;
    // Míč ze vzduchu ještě poskočí, než si ho hráč srovná.
    return feet.h === 0 && before?.kind === "fly" && before.arc >= 1.5 && since < 0.6 ? { ...feet, h: Math.abs(Math.sin(since * 10.5)) * 2.6 * (1 - since / 0.6) } : feet;
  }
  const a = spot(phase.start, phase.from - (phase.kind === "pass" && phase.left ? 1e-4 : 0)), b = spot(phase.end, phase.to), u = clamp((t - phase.from) / Math.max(0.001, phase.to - phase.from), 0, 1);
  const arc = phase.kind === "fly" ? phase.arc : 0;
  // Po palubovce míč ubírá, střela letí pořád stejně; co odněkud spadne, to padá čím dál rychleji.
  const rolls = arc === 0 && a.h < 1 && b.h < 1, s = rolls ? 1 - (1 - u) ** 1.45 : u, fall = arc === 0 && a.h > b.h + 1 && b.h === 0 ? u * u : s;
  return { x: lerp(a.x, b.x, s), y: lerp(a.y, b.y, s), h: lerp(a.h, b.h, fall) + arc * 4 * u * (1 - u) };
}
export const ballAt = (clip: Clip, t: number, phases: BallPhase[] = clip.ball): Spot => ballOn(clip, t, phases, dribblerAt);
