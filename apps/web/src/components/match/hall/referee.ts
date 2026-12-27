/** Rozhodčí: běhá podél horní čáry za míčem, k faulu a zraněnému přijde. Dráha se spočítá jednou pro celý klip. */
import { refereeTarget } from "./action";
import { bodyOf } from "./body";
import { REFEREE } from "./crowd";
import { planAlong, stepAlong, stepAt, type Plant, type Step } from "./footwork";
import { clamp, distance, lerp, type Point } from "./math";
import { clipBefore, runnerAt, type Runner } from "./motion";
import { faceOf, rotate, yawOf } from "./turn";
import { ballAt, COURT, DEPTH, FIGURES, sizeAt, type Clip, type Cue } from "./stage";

/** Klus za hrou a sprint k faulu. */
const SPEED = { jog: 21, sprint: 38 } as const;
/** Jak rychle se rozbíhá. */
const PUSH = 70;
const RATE = 40;

interface Whistler { path: Runner[]; step: number; plan: Plant[] }
const known = new WeakMap<Clip, Whistler>();

const cueOf = (clip: Clip, t: number): Cue | null => clip.cues.findLast((c) => c.at <= t && t < c.until) ?? null;
const wantAt = (clip: Clip, t: number) => {
  const cue = cueOf(clip, t), figures: Point[] = Array.from({ length: FIGURES }, (_, i) => runnerAt(clip, i, t));
  const party = clip.parties.find((p) => t > p.from && t < p.to);
  // Slavícím se do scénky neplete, počká u branky.
  const target = party ? { x: clamp(party.spot.x - party.way * 21, COURT.left + 1, COURT.right - 1), y: COURT.top - 0.8 } : refereeTarget(cue, figures, ballAt(clip, t));
  return { cue, figures, ball: ballAt(clip, t), target };
};

function whistlerOf(clip: Clip): Whistler {
  const ready = known.get(clip);
  if (ready) return ready;
  const count = Math.max(2, Math.ceil(clip.seconds * RATE) + 1), step = clip.seconds / (count - 1), before = clipBefore(clip), first = wantAt(clip, 0);
  const watching = { yaw: yawOf(first.ball.x - first.target.x, 0), spin: 0 };
  let at: Runner = before ? { ...whistlerOf(before).path.at(-1)! } : { ...first.target, vx: 0, vy: 0, yaw: watching.yaw, face: faceOf(watching.yaw) };
  watching.yaw = at.yaw;
  let path = [at];
  // Klip, který jede dokola, se projde dvakrát: rozhodčí pak na začátku stojí tam, kde na konci skončil.
  for (let i = 1, again = clip.loop; i < count || again; i++) {
    if (i === count) { again = false; i = 1; path = [at]; }
    const { cue, figures, ball, target } = wantAt(clip, i * step), gap = distance(at, target), urgent = cue?.kind === "suspension" || cue?.kind === "injury";
    const speed = Math.min(urgent ? SPEED.sprint : SPEED.jog, gap * (urgent ? 5 : 2.4)), share = gap > 0.01 ? speed / gap : 0;
    const ax = (target.x - at.x) * share - at.vx, ay = (target.y - at.y) * share - at.vy, cut = Math.min(1, (PUSH * step) / Math.max(0.001, Math.hypot(ax, ay)));
    const vx = at.vx + ax * cut, vy = at.vy + ay * cut, x = at.x + vx * step, y = at.y + vy * step;
    const about = cue?.figure != null ? figures[cue.figure] : ball, goal = Math.hypot(vx, vy) > 7 ? yawOf(vx, vy / DEPTH) : yawOf(about.x - x, Math.max(0, about.y - y) / DEPTH);
    rotate(watching, goal, step);
    at = { x, y, vx, vy, yaw: watching.yaw, face: faceOf(watching.yaw) };
    path.push(at);
  }
  const read = (t: number) => pathAt(path, step, t);
  const whistler: Whistler = { path, step, plan: planAlong(clip.seconds, read, bodyOf(REFEREE).leg) };
  known.set(clip, whistler);
  return whistler;
}

function pathAt(path: Runner[], step: number, t: number): Runner {
  const at = clamp(t / step, 0, path.length - 1), i = Math.min(path.length - 2, Math.floor(at)), a = path[i], b = path[i + 1], s = at - i;
  return { x: lerp(a.x, b.x, s), y: lerp(a.y, b.y, s), vx: lerp(a.vx, b.vx, s), vy: lerp(a.vy, b.vy, s), yaw: lerp(a.yaw, b.yaw, s), face: faceOf(lerp(a.yaw, b.yaw, s)) };
}

export const refereeAt = (clip: Clip, t: number): Runner => { const { path, step } = whistlerOf(clip); return pathAt(path, step, t); };
export const refereeStep = (clip: Clip, t: number): Step => stepAlong(whistlerOf(clip).plan, t, bodyOf(REFEREE).leg * sizeAt(refereeAt(clip, t).y));

/** Spočítá předem všechno, co kreslení klipu potřebuje, aby se obraz na přelomu minuty nezadrhl. */
export function prepare(clip: Clip): void {
  for (let i = 0; i < FIGURES; i++) stepAt(clip, i, 0);
  whistlerOf(clip);
}
