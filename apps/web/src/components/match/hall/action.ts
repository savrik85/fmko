/** Kdo kdy kopne nebo hodí a kudy běhá rozhodčí. Čte se z klipu, nic se neukládá. */
import { LUNGE, STRIKE, TRAP } from "./frame";
import { clamp, distance, type Point } from "./math";
import { hitsOf, RISE_SECONDS } from "./motion";
import { endsDown } from "./party";
import { BENCH, COURT, direction, figureAt, FIGURES, GOAL, goalX, other, personAt, sideOfFigure, slotOfFigure, type BallPhase, type Clip, type Cue, type Spot } from "./stage";

/** `power` 0.4 je krátká přihrávka, 1 rána na branku. */
export interface Strike { at: number; thrown: boolean; power: number }
interface Touches { strikes: Strike[]; /** Kdy k hráči doletí přihrávka a kdy po ní skluzem vystřelí soupeř. */ traps: number[]; lunges: number[] }

/** Brankář u své branky míč chytá do rukou a vyhazuje; když jde do pole, kope jako ostatní. */
export function isGuarding(clip: Clip, figure: number, t: number): boolean {
  if (slotOfFigure(figure) !== 0) return false;
  const own = goalX(other(sideOfFigure(figure))), at = figureAt(clip, figure, t);
  return Math.abs(at.x - own) < 14 && Math.abs(at.y - COURT.midY) < GOAL.half + 6;
}

/** Komu míč od nohy odletěl. Rány ze značky mají začátek v bodě, tam kope ten, kdo u něj stojí. */
function strikerOf(clip: Clip, phase: Exclude<BallPhase, { kind: "hold" }>): number | null {
  // Kdo na místo po odcházejícím teprve běží, ten u míče není.
  if (phase.kind === "pass" && phase.left && distance(figureAt(clip, phase.start, phase.from), figureAt(clip, phase.start, phase.from - 0.01)) > 4) return null;
  if (typeof phase.start === "number") return phase.start === phase.end ? null : phase.start;
  if (phase.kind !== "fly" || phase.arc >= 1 || typeof phase.end === "number" || distance(phase.start, phase.end) < 8) return null;
  const from: Point = phase.start;
  const near = Array.from({ length: FIGURES }, (_, f) => f).filter((f) => slotOfFigure(f) !== 0 && personAt(clip, f, phase.from))
    .map((f) => ({ f, far: distance(figureAt(clip, f, phase.from), from) })).sort((a, b) => a.far - b.far)[0];
  return near && near.far < 6.5 ? near.f : null;
}

function powerOf(clip: Clip, phase: Exclude<BallPhase, { kind: "hold" }>): number {
  if (typeof phase.end !== "number") return 1;
  if (phase.kind === "fly" && phase.arc >= 1.5) return 0.8;
  return typeof phase.start === "number" && distance(figureAt(clip, phase.start, phase.from), figureAt(clip, phase.end, phase.to)) > 34 ? 0.68 : 0.42;
}

const known = new WeakMap<Clip, Touches[]>();
function touchesOf(clip: Clip): Touches[] {
  const ready = known.get(clip);
  if (ready) return ready;
  const touches: Touches[] = Array.from({ length: FIGURES }, () => ({ strikes: [], traps: [], lunges: [] }));
  for (const phase of [...clip.ball, ...(clip.secondBall ?? [])]) {
    if (phase.kind === "hold") continue;
    const figure = strikerOf(clip, phase);
    if (figure !== null) touches[figure].strikes.push({ at: phase.from, thrown: isGuarding(clip, figure, phase.from), power: powerOf(clip, phase) });
    if (typeof phase.end !== "number" || phase.end === phase.start) continue;
    const stolen = typeof phase.start === "number" && sideOfFigure(phase.start) !== sideOfFigure(phase.end) && slotOfFigure(phase.end) !== 0;
    touches[phase.end][stolen ? "lunges" : "traps"].push(phase.to);
  }
  known.set(clip, touches);
  return touches;
}

export const strikesOf = (clip: Clip, figure: number): readonly Strike[] => touchesOf(clip)[figure].strikes;
/** Kop nebo hod, ve kterém hráč v čase `t` zrovna je. */
export const strikeAt = (clip: Clip, figure: number, t: number): Strike | null =>
  strikesOf(clip, figure).find((s) => t > s.at - STRIKE.before && t < s.at + STRIKE.after) ?? null;
const during = (times: number[], t: number, { before, after }: { before: number; after: number }) => { const at = times.find((x) => t > x - before && t < x + after); return at === undefined ? null : t - at; };
/** Vteřiny od zpracování přihrávky; null = zrovna nezpracovává. */
export const trapAt = (clip: Clip, figure: number, t: number) => during(touchesOf(clip)[figure].traps, t, TRAP);
/** Vteřiny od skluzu, kterým hráč sebral míč soupeři. */
export const lungeAt = (clip: Clip, figure: number, t: number) => during(touchesOf(clip)[figure].lunges, t, LUNGE);
/** Vteřiny od chvíle, kdy se hráč začal zvedat ze země. */
export function risingAt(clip: Clip, figure: number, t: number): number | null {
  const lay = clip.poses.findLast((p) => p.figure === figure && (p.pose === "down" || p.pose === "slip") && p.to <= t)?.to ?? -Infinity;
  const fell = hitsOf(clip, figure).findLast((h) => h.fall && h.until <= t)?.until ?? -Infinity, danced = clip.parties.findLast((p) => p.to <= t && t < p.to + RISE_SECONDS && endsDown(p, figure))?.to ?? -Infinity, since = t - Math.max(lay, fell, danced);
  return since < RISE_SECONDS ? since : null;
}

/** Kde má rozhodčí být: běhá podél horní čáry za míčem, k faulu a zraněnému přijde. */
export function refereeTarget(cue: Cue | null, figures: Point[], ball: Spot): Point {
  const about = cue?.figure != null ? figures[cue.figure] : null;
  if (about && (cue?.kind === "suspension" || cue?.kind === "injury")) {
    const side = about.x > COURT.midX ? -1 : 1;
    return { x: about.x + side * 7, y: clamp(about.y - 2.5, COURT.top, COURT.bottom - 4) };
  }
  if (cue?.kind === "timeout") return { x: BENCH[cue.side] + direction(cue.side) * 20, y: 80 };
  return { x: clamp(ball.x - 6, COURT.left + 12, COURT.right - 12), y: COURT.top - 0.8 };
}
