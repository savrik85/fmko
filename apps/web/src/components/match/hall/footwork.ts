/**
 * Kroky: kam a kdy hráč došlápne. Dráha běhu je známá dopředu (motion.ts), takže se došlapy naplánují po ní a noha pak
 * mezi došlapem a odrazem stojí na jednom místě palubovky. Jak se k ní ohne koleno, řeší legs.ts.
 */
import { strikesOf } from "./action";
import { bodyOf } from "./body";
import { clamp, lerp, type Point } from "./math";
import { clipAfter, clipBefore, onTheRun, runnerAt, type Runner, type Substitute } from "./motion";
import { DEPTH, personAt, sizeAt, type Clip } from "./stage";
import { shown } from "./turn";

/** `near` je pravá noha, `far` levá: komu je vidět pravý bok, tomu je pravá blíž k divákovi. */
export type Side = "near" | "far";
/** Jeden došlap: od `land` do `lift` stojí noha na místě. Kdo zůstal stát, má `lift` nekonečno. */
export interface Plant extends Point { side: Side; land: number; lift: number }

export interface Foot extends Point {
  /** Jak vysoko nad palubovkou je. */
  height: number;
  /** Jaká část došlapu uplynula, nebo jaká část cesty vzduchem; druhé z dvojice je null. */
  stance: number | null; swing: number | null;
}
export interface Step {
  near: Foot; far: Foot;
  /** Fáze kroku v radiánech: v π/2 je bližší noha nejvíc vpředu, ve 3π/2 ta vzdálenější. */
  phase: number;
  /** Část právě běžícího kroku a část, po kterou má stojná noha kontakt se zemí. */
  share: number; contact: number;
  /** Podle čeho se pozná, že se plán vyměnil (střídání, nová minuta) a nohy se mají jen plynule dotáhnout. */
  plan: readonly Plant[];
}

const TICK = 1 / 60;
/** Jak dlouhý kus uběhne tělo nad stojící nohou a jaká část z toho je před tělem (násobky délky nohy). */
const CONTACT = 0.97, FRONT = 0.42;
/** Pomaleji se nejde, jen se přešlapuje na místě. */
const WALK = 3;
/** Jak daleko od sebe jsou nohy, když hráč stojí. */
const STANCE = 0.24;

const other = (side: Side): Side => (side === "near" ? "far" : "near");
const smooth = (u: number) => { const s = clamp(u, 0, 1); return s * s * (3 - 2 * s); };
/** Skutečná vzdálenost na podlaze: do hloubky je hala na obrázku zkrácená. */
const floor = (a: Point, b: Point) => Math.hypot(a.x - b.x, (a.y - b.y) / DEPTH);
const pace = (r: Runner) => Math.hypot(r.vx, r.vy / DEPTH);

/** Jak se při téhle rychlosti běhá: délka kroku, kontaktu a letu ve vteřinách. */
function gaitOf(speed: number, leg: number) {
  const rate = (1.5 + 2.9 * (1 - Math.exp(-speed / 20))) * Math.sqrt(4.6 / leg), step = 1 / rate;
  // V chůzi se kontakty nohou překrývají, v běhu je mezi nimi let.
  const share = Math.min(1.2 - 0.45 * smooth((speed - 4) / 10), (CONTACT * leg) / Math.max(0.01, speed * step));
  return { rate, stance: share * step, flight: Math.max(0, 1 - share) * step, swing: (2 - share) * step };
}

interface Walker { from: number; to: number; at: (t: number) => Runner; leg: (r: Runner) => number; /** Kdy má na zemi stát ta druhá noha, protože bližší kope. */ kicks: number[]; seed: Plant[] }

function planOf({ from, to, at, leg, kicks, seed }: Walker): Plant[] {
  /** Kde má noha být, když hráč stojí: mírně rozkročený, každá na své straně těla. */
  const rest = (r: Runner, side: Side, spread = 1): Point => { const s = (side === "near" ? 1 : -1) * spread * leg(r) * STANCE, turned = shown(r.yaw); return { x: r.x - s * Math.sin(turned), y: r.y + s * Math.cos(turned) * DEPTH * 0.6 }; };
  const spot = (land: number, side: Side): Point => {
    const a = at(land), size = leg(a), speed = pace(a), { stance } = gaitOf(speed, size);
    let end = land;
    while (end < land + stance && floor(a, at(end)) < CONTACT * size) end += TICK;
    const b = at(end), before = at(land - 0.05), after = at(land + 0.05), moving = smooth(speed / 9), limit = 0.2 * size;
    // Kdo zrychluje, odráží se zpoza těla; kdo brzdí nebo zatáčí, zapře se nohou proti pohybu.
    const brace = (d: number) => clamp(-(d / 0.1) * 0.018, -limit, limit) * moving, foot = rest({ ...a, x: lerp(a.x, b.x, FRONT), y: lerp(a.y, b.y, FRONT) }, side, 1 - moving * 0.8);
    return { x: foot.x + brace(after.vx - before.vx), y: foot.y + brace(after.vy - before.vy) * DEPTH };
  };
  const begin = at(from), plants: Plant[] = seed.length > 0 ? [...seed] : (["near", "far"] as const).map((side, i) => ({ side, land: from - 0.4 + i * 0.2, lift: Infinity, ...rest(begin, side) }));
  const end = to + 0.9;

  /** Kdy došlápne další noha; null = hráč už zůstane stát. */
  const nextLanding = (support: Plant, side: Side): number | null => {
    const older = plants.findLast((p) => p.side === side) ?? support, kick = kicks.find((k) => k > support.land + 0.09);
    let warp = 1;
    if (kick !== undefined && kick - support.land < 1.2) {
      let steps = 0, way = 0;
      for (let t = support.land; t < kick; t += TICK) { const r = at(t), v = pace(r); steps += TICK * Math.max(1.8, gaitOf(v, leg(r)).rate); way += v * TICK; }
      if (way > WALK * (kick - support.land)) {
        // Kroky se natáhnou nebo zkrátí tak, aby při kopu stála ta druhá noha.
        const odd = side === "far" ? 1 : 0, count = Math.max(2 - odd, Math.round((steps - odd) / 2) * 2 + odd);
        if (count === 1) return kick;
        warp = count / steps;
      }
    }
    let share = 0;
    for (let t = support.land + TICK; t <= end; t += TICK) {
      const r = at(t), v = pace(r), size = leg(r), { rate, flight } = gaitOf(v, size);
      if (v < WALK) {
        const soon = at(t + 0.12);
        if (floor(rest(soon, side), older) < 0.24 * size && floor(rest(soon, support.side), support) < 0.34 * size) continue;
      }
      share += TICK * (v < WALK ? 2.7 : rate) * warp;
      const stretched = t - support.land > 0.1 && floor(r, support) > (1 - FRONT) * CONTACT * size * 1.05 + v * flight * 1.05;
      if (share >= 1 || stretched) return t;
    }
    return null;
  };

  while (true) {
    const support = plants[plants.length - 1], side = other(support.side), land = nextLanding(support, side);
    if (land === null) return plants;
    const back = plants.findLast((p) => p.side === side);
    if (back) {
      const { swing } = gaitOf(pace(at(land)), leg(at(land))), speed = Math.min(pace(at(support.land - 0.1)), pace(at(support.land))), { flight } = gaitOf(speed, leg(at(land))), walking = speed < 9;
      // V chůzi se noha zvedne, až když ta druhá stojí; v běhu je mezi tím let.
      const first = Math.max(back.land + 0.07, walking ? support.land + 0.02 : support.land - flight * 1.2 - 0.02);
      let lift = Math.max(first, land - swing);
      // Stojná noha se zvedne nejpozději, když už na ni tělo nedosáhne.
      for (let t = walking ? first : back.land + 0.07; t < lift; t += TICK) if (floor(at(t), back) > 0.66 * leg(at(t)) && floor(at(t + TICK), back) > floor(at(t), back)) lift = t;
      back.lift = Math.min(lift, Math.max(back.land + 0.03, land - 0.1));
    }
    plants.push({ side, land, lift: Infinity, ...spot(land, side) });
  }
}

function footAt(plan: readonly Plant[], side: Side, t: number, leg: number): Foot {
  const own = plan.filter((p) => p.side === side), n = Math.max(0, own.findLastIndex((p) => p.land <= t)), plant = own[n], next = own[n + 1];
  if (t < plant.lift || !next) return { x: plant.x, y: plant.y, height: 0, stance: clamp((t - plant.land) / (Number.isFinite(plant.lift) ? plant.lift - plant.land : 1), 0, Number.isFinite(plant.lift) ? 1 : 0.5), swing: null };
  const u = clamp((t - plant.lift) / (next.land - plant.lift), 0, 1), s = smooth(u), stride = floor(plant, next) / 2 / leg;
  // Pata jde po odrazu rychle nahoru za tělo, pak se noha natáhne dopředu.
  return { x: lerp(plant.x, next.x, s), y: lerp(plant.y, next.y, s), height: leg * (0.07 + 0.36 * clamp(stride / 1.6, 0, 1)) * Math.sin(Math.PI * u ** 0.8), stance: null, swing: u };
}

function stepOf(plan: readonly Plant[], t: number, leg: number): Step {
  const n = Math.max(0, plan.findLastIndex((p) => p.land <= t)), now = plan[n], next = plan[n + 1], span = next ? next.land - now.land : 0.4, share = clamp((t - now.land) / span, 0, 1);
  return {
    near: footAt(plan, "near", t, leg), far: footAt(plan, "far", t, leg), phase: (now.side === "near" ? 0.5 : 1.5) * Math.PI + share * Math.PI,
    share, contact: Number.isFinite(now.lift) ? clamp((now.lift - now.land) / span, 0.2, 1.2) : 1.2, plan,
  };
}

// ─── Plány celého klipu ─────────────────────────────────────────────────────

interface Shift { from: number; to: number; plan: Plant[] }
const known = new WeakMap<Clip, Shift[][]>();

/** Plán každého, kdo na místě figury za klip stál. Na přelomu minuty se jde dál tam, kde se skončilo. */
function shiftsOf(clip: Clip, figure: number): Shift[] {
  const all = known.get(clip) ?? [];
  known.set(clip, all);
  if (all[figure]) return all[figure];
  const stints = clip.stints[figure], shifts = stints.flatMap(({ from, person }, i): Shift[] => {
    const to = Math.min(stints[i + 1]?.from ?? clip.seconds, clip.seconds), last = stints[i + 1] === undefined;
    if (!person || (to <= from && !(last && from >= clip.seconds))) return [];
    const { leg } = bodyOf(person), before = from <= 0 ? clipBefore(clip) : undefined, after = last ? clipAfter(clip) : undefined, follows = after && personAt(after, figure, 0)?.id === person.id ? after : undefined, seed = before && personAt(before, figure, before.seconds)?.id === person.id ? tailOf(before, figure) : [];
    return [{
      from, to, plan: planOf({
        from, to, seed, leg: (r) => leg * sizeAt(r.y), kicks: strikesOf(clip, figure).filter((s) => !s.thrown && s.at > from && s.at < to).map((s) => s.at - 0.09),
        at: (t) => {
          const edge = to - 1e-4;
          if (t <= edge) return runnerAt(clip, figure, Math.max(from, t));
          // Krok přes přelom minuty míří tam, kam hráč v té další opravdu poběží.
          if (follows) return runnerAt(follows, figure, t - clip.seconds);
          const r = runnerAt(clip, figure, edge);
          return { ...r, x: r.x + r.vx * (t - edge), y: r.y + r.vy * (t - edge) };
        },
      }),
    }];
  });
  return (all[figure] = shifts);
}

/** Poslední došlapy klipu v čase toho dalšího, i s nohou, která je zrovna ve vzduchu. */
function tailOf(clip: Clip, figure: number): Plant[] {
  const plan = shiftsOf(clip, figure).at(-1)?.plan ?? [], n = plan.findLastIndex((p) => p.land <= clip.seconds);
  const kept = plan.filter((p, i) => i >= n - 1 && (i <= n || (plan.slice(0, i).findLast((q) => q.side === p.side)?.lift ?? Infinity) < clip.seconds));
  // Kdo ještě stojí, tomu odraz určí až další klip.
  return kept.map((p) => ({ ...p, land: p.land - clip.seconds, lift: p.lift < clip.seconds ? p.lift - clip.seconds : Infinity }));
}

/** Kde má figura v čase `t` nohy; null = na hřišti není. */
export function stepAt(clip: Clip, figure: number, t: number): Step | null {
  const person = personAt(clip, figure, t), shifts = person ? shiftsOf(clip, figure) : [], shift = shifts.findLast((s) => s.from <= t) ?? shifts[0];
  return person && shift ? stepOf(shift.plan, t, bodyOf(person).leg * sizeAt(runnerAt(clip, figure, t).y)) : null;
}

const running = new WeakMap<Substitute, Plant[]>();
/** Totéž pro střídajícího na cestě mezi lavičkou a hřištěm. */
export function substituteStep(run: Substitute, t: number): Step {
  const { leg } = bodyOf(run.person), plan = running.get(run) ?? planOf({ from: run.from, to: run.to, at: (x) => onTheRun(run, x), leg: (r) => leg * sizeAt(r.y), kicks: [], seed: [] });
  running.set(run, plan);
  return stepOf(plan, t, leg * sizeAt(onTheRun(run, t).y));
}

/** Plán pro někoho, kdo má dráhu odjinud (rozhodčí). */
export const planAlong = (seconds: number, at: (t: number) => Runner, leg: number): Plant[] => planOf({ from: 0, to: seconds, at, leg: (r) => leg * sizeAt(r.y), kicks: [], seed: [] });
export const stepAlong = stepOf;

/** Kdy se hráč naposledy dotkl míče a kdy se ho dotkne příště: pokaždé, když má bližší nohu vpředu, těsně před došlapem. */
export function touchesAround(clip: Clip, figure: number, t: number): { last: number; next: number } | null {
  const shift = shiftsOf(clip, figure).findLast((s) => s.from <= t);
  if (!shift) return null;
  const own = shift.plan.filter((p) => p.side === "near"), touch = (i: number) => own[i].land - 0.22 * Math.max(0, own[i].land - own[i - 1].lift);
  let last: number | null = null;
  for (let i = 1; i < own.length; i++) { const at = touch(i); if (at > t) return last === null ? null : { last, next: at }; last = at; }
  return null;
}
