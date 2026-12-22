/** Kdo kdy kopne nebo hodí a kudy běhá rozhodčí. Čte se z klipu, nic se neukládá. */
import { STRIKE } from "./frame";
import { clamp, distance, type Point } from "./math";
import { BENCH, COURT, direction, figureAt, FIGURES, GOAL, goalX, other, personAt, sideOfFigure, slotOfFigure, type BallPhase, type Clip, type Cue, type Spot } from "./stage";

export interface Strike { at: number; thrown: boolean }

/** Brankář u své branky míč chytá do rukou a vyhazuje; když jde do pole, kope jako ostatní. */
export function isGuarding(clip: Clip, figure: number, t: number): boolean {
  if (slotOfFigure(figure) !== 0) return false;
  const own = goalX(other(sideOfFigure(figure))), at = figureAt(clip, figure, t);
  return Math.abs(at.x - own) < 14 && Math.abs(at.y - COURT.midY) < GOAL.half + 6;
}

/** Komu míč od nohy odletěl. Rány ze značky mají začátek v bodě, tam kope ten, kdo u něj stojí. */
function strikerOf(clip: Clip, phase: Exclude<BallPhase, { kind: "hold" }>): number | null {
  if (typeof phase.start === "number") return phase.start === phase.end ? null : phase.start;
  if (phase.kind !== "fly" || phase.arc >= 1 || typeof phase.end === "number" || distance(phase.start, phase.end) < 8) return null;
  const from: Point = phase.start;
  const near = Array.from({ length: FIGURES }, (_, f) => f).filter((f) => slotOfFigure(f) !== 0 && personAt(clip, f, phase.from))
    .map((f) => ({ f, far: distance(figureAt(clip, f, phase.from), from) })).sort((a, b) => a.far - b.far)[0];
  return near && near.far < 6.5 ? near.f : null;
}

const known = new WeakMap<Clip, Strike[][]>();
function strikesOf(clip: Clip): Strike[][] {
  const ready = known.get(clip);
  if (ready) return ready;
  const strikes: Strike[][] = Array.from({ length: FIGURES }, () => []);
  for (const phase of [...clip.ball, ...(clip.secondBall ?? [])]) {
    if (phase.kind === "hold") continue;
    const figure = strikerOf(clip, phase);
    if (figure !== null) strikes[figure].push({ at: phase.from, thrown: isGuarding(clip, figure, phase.from) });
  }
  known.set(clip, strikes);
  return strikes;
}

/** Kop nebo hod, ve kterém hráč v čase `t` zrovna je. */
export const strikeAt = (clip: Clip, figure: number, t: number): Strike | null =>
  strikesOf(clip)[figure].find((s) => t > s.at - STRIKE.before && t < s.at + STRIKE.after) ?? null;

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
