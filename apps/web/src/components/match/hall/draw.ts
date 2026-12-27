/** Jeden snímek halového zápasu: diváci, branky, hráči, míč, efekty a jmenovky. Čte stav z klipu, sám si pamatuje jen rozdělaný pohyb. */
import { isGuarding, lungeAt, refereeTarget, risingAt, strikeAt, trapAt } from "./action";
import { bodyOf, celebrationOf, type Body } from "./body";
import { aim, glide, offsetOf, WIDE, type Shot } from "./camera";
import { drawBench, drawFan, drawTub, HAIRS, paintCarp, REFEREE, REFEREE_LOOK, SKINS, type Fan } from "./crowd";
import { colorGap, drawFigure, type Ctx, type Look, type Mood } from "./figure";
import { substituteStep, stepAt, type Plant, type Side as Leg, type Step } from "./footwork";
import { blend, frameOf, gripOf, hipsOf, stiffness, type Frame, type Motion } from "./frame";
import { bentLegs, mixLegs, plantedLegs, type Legs } from "./legs";
import { clamp, distance, easing, hashOf, lerp, type Point } from "./math";
import { ballOwner, hitAt, runnerAt, substitutesAt, type Runner } from "./motion";
import { partOf, partyOf, thudsOf } from "./party";
import { chestOf, project, upperOf, within, type Hold, type Vec3 } from "./rig";
import { graspOf, tuckedAt, type Save, type Saving } from "./saves";
import { refereeAt, refereeStep } from "./referee";
import { PROPS } from "./scenes";
import {
  ballAt, COURT, DEPTH, direction, FIGURES, GOAL, HELD, personAt, poseAt, saveAt, seededRandom, sideOfFigure, SIDES, sizeAt, slotOfFigure, VIEW, winnerOf, type BallPhase, type Clip, type Cue, type Pose, type Side, type Spot,
} from "./stage";
import { angleGap, shown, yawOf } from "./turn";
import type { HallKit, HallPerson, HallVenue } from "./types";

export { seatFans } from "./crowd";

const KID_SHIRTS = ["#E05A47", "#3F8FCF", "#F0B429", "#4FA876", "#9B6BC4", "#EF7FA5"];
const KEEPER_SHIRTS = ["#FACC15", "#22C55E", "#EC4899", "#F97316", "#A855F7"];
const SHOES = ["#23262B", "#F4F4F4", "#E5484D", "#2F6DA8", "#F0B429"];

/** Brankáři v barvě, která se neplete s dresy ani s druhým brankářem. */
export function keeperShirts(kits: Record<Side, HallKit>): Record<Side, string> {
  const taken = [kits.home.shirt, kits.away.shirt];
  const pick = () => {
    const best = KEEPER_SHIRTS.map((c) => ({ c, gap: Math.min(...taken.map((t) => colorGap(c, t))) }));
    const color = (best.find((b) => b.gap > 130) ?? best.sort((a, b) => b.gap - a.gap)[0]).c;
    taken.push(color);
    return color;
  };
  return { home: pick(), away: pick() };
}

// ─── Pohyb mezi snímky ──────────────────────────────────────────────────────

/** Rozdělaný pohyb jednoho hráče. Drží se ho, ne místa na hřišti, ať nohy při střídání nepřeskočí na někoho jiného. */
interface Limbs {
  frame: Frame; legs: Legs;
  /** Výška kyčlí a nakolik nohy stojí tam, kde došláply (1), nebo je vede póza (0). */
  hips: number; grip: Record<Leg, number>;
  /** Kde nohy byly naposledy a co z toho ještě zbývá dotáhnout, když se plán kroků vyměnil. */
  plan: readonly Plant[]; t: number; feet: Record<Leg, Point>; slack: Record<Leg, Point>;
  /** Břicho a bambule čepice dojíždějí jako na pružině: výchylka a rychlost. */
  belly: Spring; flap: Spring;
  tag: { alpha: number; drop: number };
}
interface Spring { at: number; speed: number }
export interface Gait { clip: Clip | null; t: number; now: number; limbs: Map<string, Limbs>; shot: Shot }
export const newGait = (): Gait => ({ clip: null, t: 0, now: 0, limbs: new Map(), shot: WIDE });

/** Rychlost, při které už se běží naplno. */
const SPRINT = 17;
/** Na kterou stranu obrázku hráč kouká. */
const facingOf = (r: Runner) => (Math.cos(r.yaw) < 0 ? -1 : 1);
/** Jaká část pohybu po obrázku míří tam, kam hráč kouká, a jaká k jeho pravému boku. */
const along = (r: Runner, x: number, y: number) => x * Math.cos(r.yaw) + (y / DEPTH) * Math.sin(r.yaw);
const aside = (r: Runner, x: number, y: number) => (y / DEPTH) * Math.cos(r.yaw) - x * Math.sin(r.yaw);

/** Jak hráč běží vůči tomu, kam kouká; `before` a `after` jsou o chvilku dřív a později. */
function strideAt(r: Runner, before: Runner, after: Runner, seconds: number): Pick<Motion, "run" | "ahead" | "push"> {
  const speed = Math.hypot(r.vx, r.vy);
  return { run: Math.min(1, speed / SPRINT), ahead: speed < 0.5 ? 1 : along(r, r.vx, r.vy) / Math.hypot(r.vx, r.vy / DEPTH), push: clamp(along(r, after.vx - before.vx, after.vy - before.vy) / seconds / 62, -1, 1) };
}

function swing(spring: Spring, target: number, stiff: number, damping: number, dt: number) {
  // Po menších krocích, ať pružina nevyletí, když prohlížeč vynechá snímek.
  const steps = Math.ceil(dt / 0.02);
  for (let i = 0; i < steps; i++) { spring.speed += ((target - spring.at) * stiff - spring.speed * damping) * (dt / steps); spring.at = clamp(spring.at + spring.speed * (dt / steps), -1.7, 1.7); }
}

/** Jak moc je houpání břicha vidět. */
const WOBBLE = 2.2;
const FEET = ["near", "far"] as const;
/** Posune hráčův pohyb o `dt`: nohy podle naplánovaných kroků, klouby plynule k nové póze, břicho a čepice se rozhoupou. */
function moveLimbs(gait: Gait, id: string, r: Runner, step: Step, moving: Omit<Motion, "phase">, body: Body, dt: number, pose: (frame: Frame) => Frame): Limbs {
  const old = gait.limbs.get(id), speed = Math.hypot(r.vx, r.vy), t = moving.clock, scale = sizeAt(r.y);
  // Ruce jdou proti nohám. Pozpátku má noha, která právě došlápla, místo za tělem.
  const phase = step.phase + (moving.ahead < -0.3 ? Math.PI : 0), motion: Motion = { ...moving, phase };
  const goal = pose(frameOf(motion, body));
  // Houpání břicha se k póze jen přičítá. Do další se nesmí dostat, jinak by při pauze záznamu břicho rostlo s každým snímkem.
  const last = old && { ...old.frame, belly: old.frame.belly - old.belly.at * WOBBLE }, frame = last ? blend(last, goal, easing(stiffness(motion), dt)) : goal;
  const wanted = hipsOf(motion, frame, body, step.share, step.contact), hips = old ? lerp(old.hips, wanted, easing(motion.run > 0.07 ? 40 : 14, dt)) : wanted;
  const firm = gripOf(motion), feet = { near: { x: 0, y: 0 }, far: { x: 0, y: 0 } }, slack = { near: { x: 0, y: 0 }, far: { x: 0, y: 0 } }, grip = { near: 0, far: 0 };
  const renewed = old !== undefined && (old.plan !== step.plan || t < old.t);
  for (const side of FEET) {
    grip[side] = old ? lerp(old.grip[side], firm[side], easing(firm[side] ? 18 : 34, dt)) : firm[side];
    const gap = renewed ? { x: old.feet[side].x - step[side].x, y: old.feet[side].y - step[side].y } : old?.slack[side] ?? { x: 0, y: 0 }, rest = Math.hypot(gap.x, gap.y) > 7 ? 0 : Math.exp(-14 * dt);
    slack[side] = { x: gap.x * rest, y: gap.y * rest };
    feet[side] = { x: step[side].x + slack[side].x, y: step[side].y + slack[side].y };
  }
  const held: Step = { ...step, near: { ...step.near, ...feet.near }, far: { ...step.far, ...feet.far } }, stride = motion.ahead < -0.3 ? 0 : clamp(motion.run * 1.3, 0, 1);
  const legs = mixLegs(bentLegs(frame, body, r.yaw), plantedLegs(held, r, scale, r.yaw + frame.spin, body, hips, frame.hop, stride), grip.near, grip.far);
  const limbs: Limbs = { frame, legs, hips, grip, plan: step.plan, t, feet, slack, belly: old?.belly ?? { at: 0, speed: 0 }, flap: old?.flap ?? { at: 0, speed: 0 }, tag: old?.tag ?? { alpha: 0, drop: 0 } };
  if (dt > 0) {
    const rise = old ? (frame.hop - old.frame.hop) / dt : 0;
    swing(limbs.belly, body.heavy * (Math.sin(phase * 2 + 0.9) * motion.run * 0.9 - motion.push * 0.7 - rise * 0.07), 170, 8, dt);
    swing(limbs.flap, (Math.min(1, speed / 24) * Math.sign(motion.ahead || 1)) + motion.push * 0.4 - rise * 0.05, 80, 5, dt);
  }
  limbs.frame = { ...frame, belly: frame.belly + limbs.belly.at * WOBBLE, flap: limbs.flap.at };
  gait.limbs.set(id, limbs);
  return limbs;
}

const MOODS: Partial<Record<Pose, Mood>> = { cheer: "happy", train: "happy", shake: "happy", sad: "sad", down: "hurt", slip: "hurt", limp: "hurt" };

// ─── Branky a míč ───────────────────────────────────────────────────────────

const POSTS = { far: COURT.midY - GOAL.half, near: COURT.midY + GOAL.half };

function post(ctx: Ctx, x1: number, y1: number, x2: number, y2: number) {
  ctx.lineCap = "butt"; ctx.lineWidth = 1.15; ctx.strokeStyle = "#fff"; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.setLineDash([1.7, 1.7]); ctx.strokeStyle = "#D42A2A"; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
}

function net(ctx: Ctx, corners: [number, number][], columns: number, rows: number) {
  const [a, b, c, d] = corners;
  const at = (u: number, v: number): [number, number] => [0, 1].map((k) => (a[k] * (1 - u) + b[k] * u) * (1 - v) + (d[k] * (1 - u) + c[k] * u) * v) as [number, number];
  ctx.lineWidth = 0.18; ctx.strokeStyle = "rgba(255,255,255,0.75)"; ctx.beginPath();
  for (let i = 0; i <= columns; i++) { ctx.moveTo(...at(i / columns, 0)); ctx.lineTo(...at(i / columns, 1)); }
  for (let i = 0; i <= rows; i++) { ctx.moveTo(...at(0, i / rows)); ctx.lineTo(...at(1, i / rows)); }
  ctx.stroke();
}

function goalFar(ctx: Ctx, gx: number, d: number, bulge: number) {
  const back = gx + d * (GOAL.depth + bulge), top = gx + d * 2;
  net(ctx, [[back, POSTS.far], [back, POSTS.near], [top, POSTS.near - GOAL.height], [top, POSTS.far - GOAL.height]], 9, 6);
  net(ctx, [[gx, POSTS.far], [back, POSTS.far], [top, POSTS.far - GOAL.height], [gx, POSTS.far - GOAL.height]], 3, 6);
  post(ctx, gx, POSTS.far, gx, POSTS.far - GOAL.height);
}
function goalNear(ctx: Ctx, gx: number, d: number, bulge: number) {
  const back = gx + d * (GOAL.depth + bulge), top = gx + d * 2;
  net(ctx, [[gx, POSTS.near], [back, POSTS.near], [top, POSTS.near - GOAL.height], [gx, POSTS.near - GOAL.height]], 3, 6);
  post(ctx, gx, POSTS.far - GOAL.height, gx, POSTS.near - GOAL.height);
  post(ctx, gx, POSTS.near, gx, POSTS.near - GOAL.height);
}

/** Za střelou letí zlatý ohon jako za kometou, za prudkou přihrávkou jen šmouha. */
function ballTrail(ctx: Ctx, clip: Clip, t: number, phases: BallPhase[], shot: boolean) {
  for (let i = shot ? 9 : 4; i > 0; i--) {
    const p = ballAt(clip, Math.max(0, t - i * (shot ? 0.02 : 0.028)), phases);
    ctx.fillStyle = shot ? `rgba(255,${222 - i * 9},${110 - i * 8},${0.62 - i * 0.06})` : `rgba(255,255,255,${0.32 - i * 0.06})`;
    ctx.beginPath(); ctx.arc(p.x, p.y - p.h - 1, shot ? 1.35 - i * 0.11 : 1.05, 0, Math.PI * 2); ctx.fill();
    if (!shot || i % 2) continue;
    const spark = Math.sin(t * 90 + i * 5) * 1.6; ctx.fillStyle = `rgba(255,244,190,${0.9 - i * 0.08})`; ctx.fillRect(p.x + spark * 0.5, p.y - p.h - 1 + spark, 0.42, 0.42);
  }
}

/** Míč se středem v počátku; `turn` je, jak se zrovna dokutálel. */
function paintBall(ctx: Ctx, turn: number) {
  ctx.save(); ctx.rotate(turn);
  ctx.fillStyle = "#fff"; ctx.strokeStyle = "#1d1d1d"; ctx.lineWidth = 0.24; ctx.beginPath(); ctx.arc(0, 0, 1.15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#1d1d1d"; ctx.beginPath(); ctx.arc(0, 0, 0.42, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(Math.cos(i * 2.1) * 0.92, Math.sin(i * 2.1) * 0.92, 0.24, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}
function drawBall(ctx: Ctx, clip: Clip, t: number, phases: BallPhase[]) {
  const b = ballAt(clip, t, phases), before = ballAt(clip, Math.max(0, t - 0.05), phases), phase = phases.findLast((p) => p.from <= t);
  const speed = Math.hypot(b.x - before.x, b.y - before.y, b.h - before.h) / 0.05;
  if (speed > 45 && phase?.kind === "fly" && typeof phase.end !== "number") ballTrail(ctx, clip, t, phases, true); else if (speed > 70) ballTrail(ctx, clip, t, phases, false);
  ctx.fillStyle = "rgba(20,12,4,0.3)"; ctx.beginPath(); ctx.ellipse(b.x, b.y + 0.1, Math.max(0.6, 1.2 - b.h * 0.02), 0.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.translate(b.x, b.y - b.h - 1); paintBall(ctx, (b.x + b.y) * 0.55); ctx.restore();
}

// ─── Efekty ─────────────────────────────────────────────────────────────────

function star(ctx: Ctx, x: number, y: number, size: number, turn: number, color: string) {
  ctx.fillStyle = color; ctx.beginPath();
  for (let k = 0; k < 10; k++) { const r = k % 2 ? size * 0.45 : size, a = turn + (k * Math.PI) / 5; ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
  ctx.fill();
}

const PARTY = ["#E0A526", "#D7263D", "#2E8B57", "#FFFFFF", "#F0C869"];
function drawConfetti(ctx: Ctx, seed: number, since: number, seconds: number) {
  const random = seededRandom(`party${seed}`);
  for (let i = 0; i < 60; i++) {
    const x = random() * VIEW.width, delay = random() * 0.9, speed = 26 + random() * 24, size = 0.55 + random() * 0.7, color = PARTY[i % PARTY.length], sway = random() * 6;
    const y = -4 + (since - delay) * speed;
    if (since < delay || y > VIEW.height) continue;
    ctx.globalAlpha = Math.min(1, Math.max(0, (seconds + 0.6 - since) * 1.6));
    if (i % 3 === 0) star(ctx, x + Math.sin(since * 3 + sway) * 2, y, size * 1.15, since * 4 + sway, color);
    else { ctx.save(); ctx.translate(x + Math.sin(since * 3 + sway) * 2, y); ctx.rotate(since * 4 + sway); ctx.fillStyle = color; ctx.fillRect(-size / 2, -size / 2, size, size * 0.7); ctx.restore(); }
  }
  ctx.globalAlpha = 1;
}

/** Co z rozbité věci vyletí: salát, rohlíky z bufetu, baňky ze stromečku. */
const DEBRIS: { prop: keyof typeof PROPS; colors: string[] }[] = [
  { prop: "salad", colors: ["#F6E7A8", "#4C9A4A", "#E07B39", "#F6E7A8"] }, { prop: "buffet", colors: ["#D9A24E", "#E9C27A", "#B9772E"] }, { prop: "tree", colors: ["#D7263D", "#E0A526", "#5EB1EF"] },
];
function drawImpact(ctx: Ctx, cue: Cue, since: number) {
  if (!cue.spot || cue.kind === "save" || since > 1.4) return;
  const x = cue.spot.x, y = cue.spot.y - cue.spot.h;
  if (since < 0.45) {
    ctx.strokeStyle = `rgba(255,236,150,${1 - since / 0.45})`; ctx.lineWidth = 0.6; ctx.beginPath();
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, r = 2 + since * 12; ctx.moveTo(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5); ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    ctx.stroke();
  }
  const debris = cue.kind === "miss" ? DEBRIS.find((d) => PROPS[d.prop].x === cue.spot?.x && PROPS[d.prop].h === cue.spot?.h) : undefined;
  if (debris) for (let i = 0; i < 12; i++) {
    const vx = ((i * 7) % 12) - 5.5, vy = -9 - ((i * 5) % 7) * 1.6;
    ctx.fillStyle = debris.colors[i % debris.colors.length]; ctx.beginPath(); ctx.arc(x + vx * since * 1.5, Math.min(COURT.top - 2, y + vy * since + 26 * since * since), debris.prop === "salad" ? 0.55 : 0.85, 0, Math.PI * 2); ctx.fill();
  }
}

/** Rána do rukavic, nohy nebo těla: bílý záblesk a kroužek, u vyražené střely i odlétající jiskry. */
const SLAP_SECONDS = 0.34;
function drawSlap(ctx: Ctx, { spot, outcome, way }: Save, since: number) {
  const s = since / SLAP_SECONDS, x = spot.x, y = spot.y - spot.h - 1;
  ctx.strokeStyle = `rgba(255,255,255,${0.95 * (1 - s)})`; ctx.lineWidth = 0.65 * (1 - s) + 0.1;
  ctx.beginPath(); ctx.arc(x, y, 1.6 + s * 4.2, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 0.55; ctx.strokeStyle = `rgba(255,236,150,${1 - s})`; ctx.beginPath();
  for (let i = 0; i < 9; i++) { const a = (i * 2 * Math.PI) / 9 + way * 0.3, r = 1.9 + s * (outcome === "parried" ? 7 : 4.6), long = i % 3 ? 0.7 : 0.5; ctx.moveTo(x + Math.cos(a) * r * long, y + Math.sin(a) * r * long); ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
  ctx.stroke();
}

/** Drobnosti kolem postavy: hvězdičky nad ležícím, pot, pára od úst, písek od kopaček a šmouhy po brzdění. */
function drawAura(ctx: Ctx, venue: HallVenue, a: Actor, scale: number, now: number, t: number) {
  const { at, body, luck, pose, stride, save } = a, { frame } = a.limbs, d = facingOf(at), { run } = stride;
  if (pose === "down" || (pose === "slip" && frame.lie > 0.8)) for (let k = 0; k < 3; k++) { const turn = t * 4 + k * 2.1; star(ctx, at.x - d * (body.torso + body.head) * scale + Math.cos(turn) * 2.6, at.y - 4.4 * scale + Math.sin(turn) * 0.9, 0.75, turn, "#FFD34D"); }
  // Komu míč orazítkoval obličej, tomu chvíli kolem hlavy lítají hvězdičky.
  if (save?.kind === "face" && t > save.hit) for (let k = 0; k < 4; k++) { const turn = t * 5 + k * 1.57; star(ctx, at.x + Math.cos(turn) * 2.8, at.y - (a.limbs.legs.height + body.torso + body.head * 2.1) * scale + Math.sin(turn) * 0.9, 0.75, turn, "#FFD34D"); }
  if (body.heavy > 0.45 && run > 0.55) for (let k = 0; k < 2; k++) { const drip = (t * 2.3 + k * 0.5 + luck) % 1; ctx.fillStyle = `rgba(120,200,240,${0.9 * (1 - drip)})`; ctx.beginPath(); ctx.arc(at.x - d * (1.6 + drip * 2.4 + k), at.y - (body.leg + body.torso + body.head * (1.6 - drip * 1.8)) * scale, 0.34, 0, Math.PI * 2); ctx.fill(); }
  // Kdo prudce zabrzdí, tomu od podrážek lítají šmouhy.
  if (stride.push < -0.45 && run > 0.35 && stride.ahead > 0.2) { ctx.lineWidth = 0.28; ctx.strokeStyle = `rgba(255,255,255,${Math.min(0.75, -stride.push)})`; ctx.beginPath(); for (let k = 0; k < 3; k++) { const x = at.x + d * (2.6 + k * 0.9), y = at.y - 0.2 - k * 0.7; ctx.moveTo(x, y); ctx.lineTo(x + d * 1.5, y - 0.5); } ctx.stroke(); }
  // V nafukovačce je osm stupňů, jde pára od úst.
  if (venue === "bubble") { const puff = (now * 0.7 + luck * 3) % 1; ctx.fillStyle = `rgba(255,255,255,${0.5 * (1 - puff)})`; ctx.beginPath(); ctx.arc(at.x + d * (2.2 + puff * 3), at.y - (body.leg + body.torso + body.head + puff * 1.6) * scale, 0.5 + puff * 1.3, 0, Math.PI * 2); ctx.fill(); }
  if (venue === "riding_hall" && run > 0.45) for (let k = 0; k < 3; k++) { const puff = (t * 2.6 + k / 3 + luck) % 1; ctx.fillStyle = `rgba(226,203,156,${0.55 * (1 - puff)})`; ctx.beginPath(); ctx.arc(at.x - d * (1 + puff * 4), at.y - puff * 1.3, 0.5 + puff * 1.1, 0, Math.PI * 2); ctx.fill(); }
}

/** Když sebou praští pořádný chlap, zvedne se prach a hala se zachvěje. */
const FALL_SECONDS = 0.55;
function drawThud(ctx: Ctx, at: Point, since: number, heavy: number) {
  const s = since / FALL_SECONDS;
  ctx.fillStyle = `rgba(240,226,200,${0.6 * (1 - s)})`;
  for (let k = 0; k < 8; k++) { const side = k % 2 ? 1 : -1, far = (2 + (k >> 1) * 1.2 + s * 6) * (0.6 + heavy * 0.6); ctx.beginPath(); ctx.arc(at.x + side * far, at.y - s * (1 + (k % 3)), 0.6 + s * 1.5, 0, Math.PI * 2); ctx.fill(); }
}

// ─── Jmenovky ───────────────────────────────────────────────────────────────

let heading = "";
const headingFont = () => (heading ||= getComputedStyle(document.body).getPropertyValue("--font-heading").trim() || "system-ui");

/** Příjmení pod hráče; dva stejná příjmení na hřišti rozliší začáteční písmeno jména. */
export function surnames(people: (HallPerson | null)[]): (string | null)[] {
  const parts = people.map((p) => p?.name.trim().split(/\s+/) ?? []), last = parts.map((x) => x.at(-1) ?? "");
  return last.map((name, i) => (!name ? null : last.some((x, j) => j !== i && x === name) && parts[i].length > 1 ? `${parts[i][0][0]}. ${name}` : name));
}

/** Barevné proužky týmů po stranách obrazu, body obrazovky. */
const SIDE_STRIP = 8;

/**
 * Kdo má u sebe jméno: divák, který v zápase hraje, vidí jen své hráče. V cizím zápase je jméno jen u toho,
 * o kom je řeč, a jinak u hráče s míčem. Jména u všech rušila.
 */
export function namedFigures(clip: Clip, t: number, cue: Cue | null, mine: Side | null): number[] {
  const on = Array.from({ length: FIGURES }, (_, f) => f).filter((f) => personAt(clip, f, t));
  if (clip.kids) return [];
  if (mine) return on.filter((f) => sideOfFigure(f) === mine);
  if (clip.secondBall || clip.party) return [];
  const owner = cue?.figure ?? ballOwner(clip, t);
  if (owner !== null) return on.filter((f) => f === owner);
  // Míč ležící na značce patří tomu, kdo u něj stojí.
  const ball = ballAt(clip, t), near = on.filter((f) => slotOfFigure(f) !== 0).map((f) => ({ f, far: distance(runnerAt(clip, f, t), ball) })).sort((a, b) => a.far - b.far)[0];
  return near && near.far < 6.5 ? [near.f] : [];
}

interface Tag { name: string; at: Point; strong: boolean; color: string; wanted: boolean; state: Limbs["tag"] }
/** Malé bílé příjmení pod nohama, plynule se objeví a zmizí. Kdyby se dvě překrývala, jedno klesne o řádek, nebo na chvíli zmizí. */
function drawTags(ctx: Ctx, tags: Tag[], gait: Gait, pixel: number, share: number) {
  const { zoom } = gait.shot, middle = gait.shot.x, seen = VIEW.width / 2 / zoom, edge = (SIDE_STRIP * pixel) / zoom;
  const size = clamp(VIEW.width / pixel / 52, 10, 13.5) * pixel * zoom ** -0.55, placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  for (const { name, at, strong, color, wanted, state } of tags) {
    if (!wanted && state.alpha < 0.04) { state.alpha = 0; continue; }
    const px = strong ? size * 1.22 : size;
    ctx.font = `${strong ? 800 : 600} ${px}px ${headingFont()}, sans-serif`;
    const half = ctx.measureText(name).width / 2 + size * (strong ? 0.5 : 0.15), inView = Math.abs(at.x - middle) < seen + 1, x = inView ? clamp(at.x, middle - seen + edge + half, middle + seen - edge - half) : at.x, top = at.y + 1.1;
    const boxAt = (drop: number) => ({ x0: x - half, x1: x + half, y0: top + drop, y1: top + drop + px * 1.05 });
    const free = (drop: number) => { const box = boxAt(drop); return placed.every((o) => box.x1 < o.x0 || box.x0 > o.x1 || box.y1 < o.y0 || box.y0 > o.y1); };
    const drop = wanted ? [0, px].find(free) : undefined;
    if (drop !== undefined) { placed.push(boxAt(drop)); state.drop = lerp(state.drop, drop, share); }
    state.alpha = lerp(state.alpha, drop === undefined ? 0 : 1, share);
    if (state.alpha < 0.04) continue;
    const y = top + state.drop + px * 0.55;
    ctx.globalAlpha = state.alpha * (strong ? 1 : 0.86);
    if (strong) {
      ctx.fillStyle = "rgba(10,14,20,0.82)"; ctx.beginPath(); ctx.roundRect(x - half, y - px * 0.68, half * 2, px * 1.36, px * 0.36); ctx.fill();
      ctx.fillStyle = color; ctx.fillRect(x - half + px * 0.3, y + px * 0.46, half * 2 - px * 0.6, px * 0.13);
    } else { ctx.lineWidth = px * 0.24; ctx.strokeStyle = "rgba(14,18,26,0.55)"; ctx.strokeText(name, x, y); }
    ctx.fillStyle = "#fff"; ctx.fillText(name, x, y);
  }
  ctx.globalAlpha = 1;
}

// ─── Snímek ─────────────────────────────────────────────────────────────────

export interface Picture {
  clip: Clip; t: number;
  /** Hodiny pro drobné pohyby (diváci, kapr) a kameru, vteřiny. */
  now: number;
  venue: HallVenue; kits: Record<Side, HallKit> | null; keepers: Record<Side, string>; fans: Fan[]; cue: Cue | null; shoutFrom: "crowd" | Side | null;
  shootout: boolean;
  /** Kdo už dal gól: hraje dál ve vánoční čepici. */
  scorers: ReadonlySet<string>;
  /** Hraje se o kapra: vítěz ho má nad hlavou. */
  trophy: boolean;
  /** Za koho hraje divák; null = cizí zápas. */
  mine: Side | null;
  /** Kamera stojí (uživatel nechce pohyb na obrazovce). */
  still: boolean;
  /** Kolik jednotek obrázku má jeden bod obrazovky: písmo je tak na mobilu stejně velké jako na počítači. */
  pixel: number;
}

const COMPACT_WIDTH = 520;

/** Kdo je v obraze: hráč na hřišti (`figure`), nebo střídající cestou z lavičky a na ni. */
interface Actor {
  person: HallPerson; side: Side; figure: number | null; at: Runner; body: Body; luck: number; pose: Pose | null; stride: Pick<Motion, "run" | "ahead" | "push">; limbs: Limbs;
  save: Save | null; hold: Hold | null;
  /** Má dres přetažený přes hlavu. */
  hood: boolean;
  /** Který míč má v rukou; `at` je jeho místo od kyčlí. */
  ball: { index: number; at: Vec3 } | null;
}

/** Jak se brankář u zákroku tváří: dostal ránu, má ho, nebo ho pustil. */
const savingMood = (save: Save, t: number): Mood => (t < save.hit ? "calm" : save.kind === "face" || save.kind === "bum" ? "hurt" : save.outcome === "beaten" ? "sad" : "happy");

function lookOf(p: Picture, { person, side, figure, pose, save, hood }: Actor): Look {
  const n = figure ?? 1, skin = person.skin ?? SKINS[n % SKINS.length], hair = person.hair === undefined ? HAIRS[n % HAIRS.length] : person.hair;
  const common = { skin, hair, hairStyle: person.hairStyle, beard: person.beard, glasses: person.glasses, hood, mood: save ? savingMood(save, p.t) : pose ? MOODS[pose] ?? "calm" : "calm", shoes: SHOES[Math.floor(hashOf(person.id) * SHOES.length)] } as const;
  if (p.clip.kids || !p.kits) return { ...common, shirt: KID_SHIRTS[n % KID_SHIRTS.length], secondary: "#fff", pattern: n % 3 ? "solid" : "hoops", shorts: "#33507F", socks: "#fff", keeper: false, santa: n % 2 === 0 };
  const kit = p.kits[side], santa = p.scorers.has(person.id);
  return figure !== null && slotOfFigure(figure) === 0
    ? { ...common, shirt: p.keepers[side], secondary: p.keepers[side], pattern: "solid", shorts: "#1F2937", socks: "#1F2937", keeper: true, santa }
    : { ...common, shirt: kit.shirt, secondary: kit.secondary, pattern: kit.pattern, shorts: kit.shorts, socks: kit.socks, keeper: false, santa };
}

const CALM: Omit<Motion, "phase" | "run" | "ahead" | "push" | "clock" | "luck"> = { pose: null, since: 0, party: "jump", strike: null, thrown: false, power: 1, trap: null, lunge: null, rising: null, shoved: null, guard: false, holding: false, save: null, act: null };
/** O kolik nejvíc se hlava otočí jinak než hrudník. */
const NECK = 1.25;

/** Zákrok z pohledu brankáře, který kouká tam, kam zrovna `at`. */
const savingOf = (save: Save, at: Runner, t: number): Saving => ({ kind: save.kind, since: t - save.hit, until: save.to - save.hit, side: (save.way * facingOf(at)) as 1 | -1, close: save.way > 0, ball: (save.spot.h + 1) / sizeAt(at.y) - 0.3, outcome: save.outcome });

const mix = (a: Vec3, b: Vec3, s: number): Vec3 => [lerp(a[0], b[0], s), lerp(a[1], b[1], s), lerp(a[2], b[2], s)];
/** Brankářovy ruce: jdou po střele, drží míč u těla a při výhozu ho nesou nad hlavou. */
function handsOf(m: Omit<Motion, "phase">, save: Save | null, at: Runner, body: Body, { frame, legs }: Limbs, balls: Spot[]): Pick<Actor, "hold" | "ball"> {
  const scale = sizeAt(at.y), from = (b: Spot): Vec3 => [(b.x - at.x) / scale, (b.y - at.y) / scale / DEPTH, (b.h + 1) / scale - 0.3 - legs.height];
  const index = balls.length > 1 && Math.abs(balls[1].x - at.x) < Math.abs(balls[0].x - at.x) ? 1 : 0, plan = from(balls[index]), apart = 0.95;
  if (save && m.save) {
    const grasp = graspOf(m.save, save.back - save.hit), { since } = m.save;
    if (grasp.near + grasp.far === 0) return { hold: null, ball: null };
    if (since < 0) return { hold: { at: from(save.spot), near: grasp.near, far: grasp.far, apart: save.kind === "tip" ? 0 : apart }, ball: null };
    const caught = mix(plan, mix(from(save.spot), tuckedAt(frame, body, at.yaw), grasp.tucked), grasp.carried);
    return { hold: { at: caught, near: grasp.near, far: grasp.far, apart }, ball: save.outcome === "held" || balls[index].h === HELD ? { index, at: caught } : null };
  }
  // Při výhozu jde míč s rukou nad hlavu a z ní teprve letí.
  if (m.thrown && m.strike !== null) {
    const raised = m.strike < 0 ? clamp((m.strike + 0.2) / 0.1, 0, 1) : clamp(1 - m.strike / 0.1, 0, 1);
    if (raised === 0) return { hold: null, ball: null };
    const { hand } = upperOf(frame, body, at.yaw, null).near, up = mix(plan, [hand[0], hand[1], hand[2] + 0.9], raised), firm = m.strike < 0 ? 1 - raised : 0;
    return { hold: { at: up, near: firm, far: firm, apart }, ball: { index, at: up } };
  }
  return m.holding ? { hold: { at: plan, near: 1, far: 1, apart }, ball: { index, at: plan } } : { hold: null, ball: null };
}

/** Místo na podlaze pod celou postavou: kdo leží hlavou k divákovi, má hlavu níž než nohy. */
function beneath({ at, body, limbs: { frame, legs } }: Actor): Point {
  const scale = sizeAt(at.y), [, head] = project(within(chestOf(frame, at.yaw), 0, 0, body.torso + body.head));
  return { x: at.x, y: Math.max(at.y, at.y + (head - legs.height - 0.3 + body.head * 0.7) * scale) };
}

const middleOf = (points: Point[]): Point => ({ x: points.reduce((n, p) => n + p.x, 0) / points.length, y: points.reduce((n, p) => n + p.y, 0) / points.length });
/** Všichni, kdo jsou v obraze, i s tím, v jaké póze je tento snímek zastihl. */
function actorsOf(p: Picture, gait: Gait, balls: Spot[], dt: number): Actor[] {
  const { clip, t, cue } = p, scorer = cue?.kind === "goal" || cue?.kind === "scored" ? cue.figure : null, winner = winnerOf(clip);
  const nearest = (x: number) => balls.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
  /** Za míčem se otáčí hlava, i přes rameno. Co je přesně za zády, za tím se kouká přes tu stranu, co je k divákovi. */
  const gaze = (at: Runner, frame: Frame): Frame => {
    const ball = nearest(at.x), far = distance(at, ball), gap = angleGap(shown(at.yaw), shown(yawOf(ball.x - at.x, (ball.y - at.y) / DEPTH))), round = Math.abs(gap) > 2.5 ? Math.abs(gap) * facingOf(at) : gap;
    return { ...frame, look: clamp(round, -NECK, NECK) * clamp((far - 2) / 4, 0, 1) };
  };
  const onCourt = Array.from({ length: FIGURES }, (_, i) => i).flatMap((i): Actor[] => {
    const person = personAt(clip, i, t), step = stepAt(clip, i, t), hit = hitAt(clip, i, t);
    if (!person || !step) return [];
    const at = runnerAt(clip, i, t), body = bodyOf(person), luck = hashOf(person.id), pose = poseAt(clip, i, t), strike = strikeAt(clip, i, t), guard = isGuarding(clip, i, t), save = saveAt(clip, i, t);
    const stride = strideAt(at, runnerAt(clip, i, t - 0.06), runnerAt(clip, i, t + 0.06), 0.12);
    // Role ve společné oslavě platí, až když je na svém místě; do té doby a chvíli potom jen běží s rukama nahoře.
    const show = partyOf(clip.parties, i, t), part = show && t > show.start - 0.08 ? partOf(show, i, t) : null, act = part && distance(at, part) < 2.4 ? part : null, joins = clip.parties.some((p) => p.cast.includes(i) && t >= p.from && t < p.to + 2);
    const motion: Omit<Motion, "phase"> = {
      ...stride, save: save && savingOf(save, at, t), pose: pose?.pose ?? null, since: pose ? t - pose.from : 0, clock: t, luck, act, party: joins ? "jump" : celebrationOf(person, scorer === i), strike: strike ? t - strike.at : null, thrown: strike?.thrown ?? false, power: strike?.power ?? 1,
      // Rána z boku ho rozhodí na tu stranu, kam má blíž k pádu.
      shoved: hit ? { since: t - hit.at, push: Math.abs(hit.x) > 0.35 ? hit.x * facingOf(at) : luck < 0.5 ? -0.6 : 0.6, side: aside(at, hit.x, hit.y * DEPTH), force: hit.force, fall: hit.fall } : null,
      trap: trapAt(clip, i, t), lunge: lungeAt(clip, i, t), rising: risingAt(clip, i, t), guard, holding: guard && balls.some((b) => b.h === HELD && Math.abs(b.x - at.x) < 2.6 && Math.abs(b.y - at.y) < 1.8),
    };
    // V čele mašinky se neopírá o nikoho: mává, nebo drží kapra.
    const leads = clip.party && pose?.pose === "train" && slotOfFigure(i) === 4 && (winner === null || sideOfFigure(i) === winner);
    const limbs = moveLimbs(gait, person.id, at, step, motion, body, dt, (f) => (leads ? { ...f, armNear: 2.75, elbowNear: 0.25, armFar: 3.4, elbowFar: -0.25 } : pose || guard ? f : gaze(at, f)));
    return [{ person, side: sideOfFigure(i), figure: i, at, body, luck, pose: pose?.pose ?? null, stride, limbs, save, hood: act?.hood ?? false, ...handsOf(motion, save, at, body, limbs, balls) }];
  });
  const running = substitutesAt(clip, t).map(({ person, side, run, time, ...at }): Actor => {
    const body = bodyOf(person), luck = hashOf(person.id), speed = Math.hypot(at.vx, at.vy), stride = { run: Math.min(1, speed / SPRINT), ahead: 1, push: 0 };
    return { person, side, figure: null, at, body, luck, pose: null, save: null, hood: false, hold: null, ball: null, stride, limbs: moveLimbs(gait, person.id, at, substituteStep(run, time), { ...CALM, ...stride, clock: t, luck }, body, dt, (f) => f) };
  });
  return [...onCourt, ...running];
}

/** Nakreslí snímek a vrátí záběr kamery, ať se stejně posune i kulisa. */
export function drawPicture(ctx: Ctx, p: Picture, gait: Gait): Shot {
  const { clip, t, now, cue } = p;
  const goalCue = cue?.kind === "goal" || cue?.kind === "scored" ? cue : null, sinceGoal = goalCue ? t - goalCue.at : Infinity;
  // Na konci slaví jen tribuna vítěze; při remíze si všichni zatleskají.
  const winner = winnerOf(clip), partying = clip.party;
  const mood = (side: Side) => goalCue ? (goalCue.side === side ? 1 : -0.4) : cue?.kind === "chance" ? (cue.side === side ? 0.35 : 0) : cue?.kind === "save" ? (cue.side === side ? 0.45 : 0) : partying ? (winner === side ? 0.9 : winner ? -0.4 : 0.4) : 0;

  // Konec minuty (nebo smyčky) na začátek té další plynule naváže; po skoku na jiné místo záznamu se začíná znovu. Při pauze (dt = 0) hráči stojí.
  const seam = gait.clip !== null && t < 0.4 && gait.t > gait.clip.seconds - 0.4 && (gait.clip !== clip || clip.loop);
  const jumped = !seam && (gait.clip !== clip || t < gait.t || t - gait.t > 0.5), dt = seam ? t : jumped ? 0 : t - gait.t, tick = clamp(now - gait.now, 0, 0.1);
  if (jumped) gait.limbs.clear();
  const spots = Array.from({ length: FIGURES }, (_, i) => runnerAt(clip, i, t));
  const phases = clip.secondBall ? [clip.ball, clip.secondBall] : [clip.ball], balls = phases.map((x) => ballAt(clip, t, x));

  const ref = refereeAt(clip, t), gap = distance(ref, refereeTarget(cue, spots, balls[0]));
  const actors = actorsOf(p, gait, balls, dt), refBody = bodyOf(REFEREE), refStride = strideAt(ref, refereeAt(clip, t - 0.06), refereeAt(clip, t + 0.06), 0.12), carded = cue?.kind === "suspension" && gap < 6;
  const whistler = moveLimbs(gait, REFEREE.id, ref, refereeStep(clip, t), { ...CALM, ...refStride, clock: t, luck: 0 }, refBody, dt, (f) => (carded ? { ...f, armNear: 2.95, elbowNear: 0.05 } : f));
  const seen = new Set([REFEREE.id, ...actors.map((a) => a.person.id)]);
  for (const id of gait.limbs.keys()) if (!seen.has(id)) gait.limbs.delete(id);

  const showing = clip.parties.find((x) => t > x.start - 0.5 && t < x.to + 0.15) ?? null;
  const compact = VIEW.width / p.pixel < COMPACT_WIDTH, wanted = p.still ? WIDE : aim({ clip, cue, ball: balls[0], figures: spots, shootout: p.shootout, compact, show: showing && middleOf(showing.cast.map((f) => spots[f])) });
  gait.shot = gait.clip === null || p.still ? wanted : glide(gait.shot, wanted, tick);
  // Rána do tyče, gól a pád pořádného chlapa halou otřesou.
  const landed = clip.parties.flatMap(thudsOf);
  const thuds = actors.flatMap((a) => {
    const drop = landed.find((x) => x.figure === a.figure && t >= x.at && t < x.at + FALL_SECONDS);
    if (drop) return [{ at: a.at, since: t - drop.at, heavy: drop.heavy }];
    if (a.save?.kind === "dive") { const since = t - a.save.hit - 0.2; return since >= 0 && since < FALL_SECONDS ? [{ at: a.at, since, heavy: Math.max(0.2, a.body.heavy) }] : []; }
    const heavy = a.figure !== null && a.body.heavy >= 0.45, lay = heavy ? poseAt(clip, a.figure!, t) : null, hit = heavy ? hitAt(clip, a.figure!, t) : null;
    const since = hit?.fall ? t - hit.at - 0.3 : lay && (lay.pose === "slip" || lay.pose === "down") ? t - lay.from - 0.22 : -1;
    return since >= 0 && since < FALL_SECONDS ? [{ at: a.at, since, heavy: a.body.heavy }] : [];
  });
  const shake = cue && (cue.kind === "post" || goalCue) && t - cue.at < 0.32 ? 0.55 * (1 - (t - cue.at) / 0.32) : Math.max(0, ...thuds.map((x) => (x.heavy < 0.45 ? 0 : 0.5) * x.heavy * (1 - x.since / 0.35)));
  const quake = !p.still && dt > 0 ? Math.sin(t * 95) * shake : 0;
  const shot = { ...gait.shot, y: gait.shot.y + quake }, offset = offsetOf(shot);
  gait.clip = clip; gait.t = t; gait.now = now;

  ctx.save(); ctx.translate(offset.x, offset.y); ctx.scale(shot.zoom, shot.zoom);
  for (const f of p.fans) drawFan(ctx, f, now, mood(f.side));
  drawTub(ctx, now, goalCue ? sinceGoal : partying ? now % 4 : Infinity, partying && p.trophy && winner !== null);

  const detailed = (1.55 * shot.zoom) / p.pixel > 3;
  const things: { depth: number; draw: () => void }[] = [];
  for (const side of SIDES) {
    const gx = side === "home" ? COURT.right : COURT.left, d = direction(side);
    const bulge = goalCue && goalCue.spot && Math.sign(goalCue.spot.x - COURT.midX) === d && sinceGoal < 0.7 ? Math.sin(sinceGoal * 12) * (0.7 - sinceGoal) * 2 : 0;
    things.push({ depth: POSTS.far, draw: () => goalFar(ctx, gx, d, bulge) }, { depth: POSTS.near, draw: () => goalNear(ctx, gx, d, bulge) });
  }
  for (const a of actors) {
    const { at, body, figure, limbs } = a, scale = sizeAt(at.y);
    things.push({ depth: at.y, draw: () => {
      if (figure !== null && cue?.figure === figure) { ctx.strokeStyle = "#FDE047"; ctx.lineWidth = 0.55; ctx.beginPath(); ctx.ellipse(at.x, at.y + 0.2, 3.8 + body.belly * 0.4 + Math.sin(now * 7) * 0.25, 1.6, 0, 0, Math.PI * 2); ctx.stroke(); }
      drawFigure(ctx, at.x, at.y, scale, at.yaw, lookOf(p, a), body, limbs.frame, limbs.legs, detailed, a.hold, a.ball ? () => paintBall(ctx, (at.x + at.y) * 0.55 + limbs.frame.roll) : null);
      drawAura(ctx, p.venue, a, scale, now, t);
      if (p.trophy && partying && figure !== null && a.side === winner && slotOfFigure(figure) === 4) {
        ctx.save(); ctx.translate(at.x, at.y - (limbs.legs.height + body.torso + body.head * 2 + 3.4) * scale); ctx.rotate(Math.sin(now * 5) * 0.12); paintCarp(ctx, 0.095); ctx.restore();
      }
    } });
  }
  for (const thud of thuds) things.push({ depth: thud.at.y + 0.1, draw: () => drawThud(ctx, thud.at, thud.since, thud.heavy) });
  const refScale = sizeAt(ref.y), standing = whistler.frame;
  if (!clip.kids && p.kits) things.push({ depth: ref.y, draw: () => {
    drawFigure(ctx, ref.x, ref.y, refScale, ref.yaw, REFEREE_LOOK, refBody, standing, whistler.legs, detailed);
    // Vyloučení na dvě minuty.
    if (carded && standing.armNear > 2.4) { ctx.fillStyle = "#2563EB"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 0.25; ctx.beginPath(); ctx.roundRect(ref.x - 1.9, ref.y - (refBody.leg + refBody.torso * 1.95) * refScale, 1.9, 2.6, 0.3); ctx.fill(); ctx.stroke(); }
  } });
  // Míč, který letí do zdi, je za hráči; v síti před zadní sítí.
  balls.forEach((at, i) => { if (!actors.some((a) => a.ball?.index === i)) things.push({ depth: at.y + 0.3, draw: () => drawBall(ctx, clip, t, phases[i]) }); });
  things.sort((a, b) => a.depth - b.depth).forEach((x) => x.draw());

  for (const save of clip.saves) if (save.outcome !== "beaten" && t >= save.hit && t < save.hit + SLAP_SECONDS) drawSlap(ctx, save, t - save.hit);
  if (cue) drawImpact(ctx, cue, t - cue.at);
  if (p.kits) for (const side of SIDES) drawBench(ctx, side, p.kits[side].shirt, now, p.shoutFrom === side, mood(side));
  if (partying) spotlight(ctx);
  const named = new Set(namedFigures(clip, t, cue, p.mine)), names = surnames(actors.map((a) => a.person));
  const tags = actors.map((a, i): Tag => {
    const wanted = a.figure !== null && named.has(a.figure);
    return { name: names[i] ?? "", at: beneath(a), strong: wanted && a.figure === cue?.figure, color: p.kits?.[a.side].shirt ?? "#fff", wanted, state: a.limbs.tag };
  });
  drawTags(ctx, tags.sort((a, b) => Number(b.strong) - Number(a.strong) || b.at.y - a.at.y), gait, p.pixel, jumped ? 1 : easing(9, tick));
  ctx.restore();

  if (goalCue && goalCue.kind === "goal") drawConfetti(ctx, Math.round(goalCue.at * 10), sinceGoal, goalCue.until - goalCue.at);
  if (partying) drawConfetti(ctx, 7, now % 4.4, 4);
  return shot;
}

/** Po zápase se v hale setmí a světlo zůstane na slavících. */
function spotlight(ctx: Ctx) {
  const light = ctx.createRadialGradient(COURT.midX, 64, 22, COURT.midX, 64, 82);
  light.addColorStop(0, "rgba(255,214,120,0.12)"); light.addColorStop(0.55, "rgba(10,16,34,0.16)"); light.addColorStop(1, "rgba(10,16,34,0.5)");
  ctx.fillStyle = light; ctx.fillRect(0, 0, VIEW.width, VIEW.height);
}
