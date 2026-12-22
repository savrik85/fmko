/** Jeden snímek halového zápasu: diváci, branky, hráči, míč, efekty a jmenovky. Čte stav z klipu, sám si pamatuje jen rozdělaný pohyb. */
import { isGuarding, refereeTarget, strikeAt } from "./action";
import { bodyOf, celebrationOf } from "./body";
import { aim, glide, offsetOf, WIDE, type Shot } from "./camera";
import { drawBench, drawFan, drawTub, HAIRS, paintCarp, REFEREE, REFEREE_LOOK, SKINS, type Fan } from "./crowd";
import { colorGap, drawFigure, type Ctx, type Look, type Mood } from "./figure";
import { blend, frameOf, hipHeight, stiffness, type Frame, type Motion } from "./frame";
import { clamp, distance, easing, hashOf, lerp, type Point } from "./math";
import { PROPS } from "./scenes";
import {
  ballAt, COURT, direction, figureAt, FIGURES, GOAL, personAt, poseAt, seededRandom, sideOfFigure, SIDES, slotOfFigure, VIEW, winnerOf, type BallPhase, type Clip, type Cue, type Pose, type Side, type Spot,
} from "./stage";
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

const REF = FIGURES;
/** Rozdělaný pohyb: fáze kroku závisí na tom, kolik kdo uběhl, klouby, otočky a kamera dojíždějí plynule. */
export interface Gait {
  clip: Clip | null; t: number; now: number;
  phase: number[]; speed: number[]; dir: number[]; facing: number[]; frames: (Frame | null)[];
  tags: { alpha: number; drop: number }[];
  referee: Point; shot: Shot;
}
export const newGait = (): Gait => {
  const each = <T,>(make: (figure: number) => T) => Array.from({ length: FIGURES + 1 }, (_, i) => make(i)), start = (i: number) => (i === REF ? 1 : direction(sideOfFigure(i)));
  return { clip: null, t: 0, now: 0, phase: each((i) => i * 1.3), speed: each(() => 0), dir: each(start), facing: each(start), frames: each(() => null), tags: each(() => ({ alpha: 0, drop: 0 })), referee: { x: COURT.midX, y: COURT.top - 0.8 }, shot: WIDE };
};

/** Klus za hrou a sprint k faulu. */
const REFEREE_SPEED = { jog: 21, sprint: 38 } as const;
/** Při otočce se postava zúží jen napůl, jinak by z ní na okamžik byl proužek. */
const turned = (facing: number) => (facing < 0 ? -1 : 1) * (0.55 + 0.45 * Math.min(1, Math.abs(facing)));
/** Míč, kterého si hráč všímá: při rozcvičce jsou dva. */
const nearestBall = (balls: Spot[], x: number) => balls.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));

function step(gait: Gait, i: number, at: Point, before: Point, after: Point, balls: Spot[], legs: number, dt: number) {
  const speed = distance(before, after) / 0.16, vx = after.x - before.x;
  gait.speed[i] = speed;
  gait.phase[i] += Math.min(1.4, (speed * dt * 2.4) / legs);
  if (speed > 4 && Math.abs(vx) > 0.25) gait.dir[i] = Math.sign(vx);
  else if (speed <= 4) { const ahead = nearestBall(balls, at.x).x - at.x; if (Math.abs(ahead) > 2) gait.dir[i] = Math.sign(ahead); }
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

function drawBall(ctx: Ctx, clip: Clip, t: number, phases: BallPhase[]) {
  const b = ballAt(clip, t, phases), before = ballAt(clip, Math.max(0, t - 0.05), phases), phase = phases.findLast((p) => p.from <= t);
  const speed = Math.hypot(b.x - before.x, b.y - before.y, b.h - before.h) / 0.05;
  if (speed > 45 && phase?.kind === "fly" && typeof phase.end !== "number") ballTrail(ctx, clip, t, phases, true); else if (speed > 70) ballTrail(ctx, clip, t, phases, false);
  ctx.fillStyle = "rgba(20,12,4,0.3)"; ctx.beginPath(); ctx.ellipse(b.x, b.y + 0.1, Math.max(0.6, 1.2 - b.h * 0.02), 0.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.translate(b.x, b.y - b.h - 1); ctx.rotate((b.x + b.y) * 0.55);
  ctx.fillStyle = "#fff"; ctx.strokeStyle = "#1d1d1d"; ctx.lineWidth = 0.24; ctx.beginPath(); ctx.arc(0, 0, 1.15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#1d1d1d"; ctx.beginPath(); ctx.arc(0, 0, 0.42, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(Math.cos(i * 2.1) * 0.92, Math.sin(i * 2.1) * 0.92, 0.24, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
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

/** Drobnosti kolem postavy: hvězdičky nad ležícím, pot, pára od úst a písek od kopaček. */
function drawAura(ctx: Ctx, venue: HallVenue, at: Point, i: number, person: HallPerson, frame: Frame, gait: Gait, scale: number, pose: Pose | null, now: number, t: number) {
  const body = bodyOf(person), d = gait.dir[i], run = Math.min(1, gait.speed[i] / 17);
  if (pose === "down" || (pose === "slip" && frame.lie > 0.8)) for (let k = 0; k < 3; k++) { const a = t * 4 + k * 2.1; star(ctx, at.x - d * (body.torso + body.head) * scale + Math.cos(a) * 2.6, at.y - 4.4 * scale + Math.sin(a) * 0.9, 0.75, a, "#FFD34D"); }
  if (body.heavy > 0.45 && run > 0.55) for (let k = 0; k < 2; k++) { const drip = (t * 2.3 + k * 0.5 + i * 0.21) % 1; ctx.fillStyle = `rgba(120,200,240,${0.9 * (1 - drip)})`; ctx.beginPath(); ctx.arc(at.x - d * (1.6 + drip * 2.4 + k), at.y - (body.leg + body.torso + body.head * (1.6 - drip * 1.8)) * scale, 0.34, 0, Math.PI * 2); ctx.fill(); }
  // V nafukovačce je osm stupňů, jde pára od úst.
  if (venue === "bubble") { const puff = (now * 0.7 + i * 0.37) % 1; ctx.fillStyle = `rgba(255,255,255,${0.5 * (1 - puff)})`; ctx.beginPath(); ctx.arc(at.x + d * (2.2 + puff * 3), at.y - (body.leg + body.torso + body.head + puff * 1.6) * scale, 0.5 + puff * 1.3, 0, Math.PI * 2); ctx.fill(); }
  if (venue === "riding_hall" && run > 0.45) for (let k = 0; k < 3; k++) { const puff = (t * 2.6 + k / 3 + i * 0.17) % 1; ctx.fillStyle = `rgba(226,203,156,${0.55 * (1 - puff)})`; ctx.beginPath(); ctx.arc(at.x - d * (1 + puff * 4), at.y - puff * 1.3, 0.5 + puff * 1.1, 0, Math.PI * 2); ctx.fill(); }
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

interface Tag { figure: number; name: string; at: Point; strong: boolean; color: string }
/** Malé bílé příjmení pod nohama. Kdyby se dvě překrývala, jedno klesne o řádek, nebo na chvíli zmizí. */
function drawTags(ctx: Ctx, tags: Tag[], gait: Gait, pixel: number, share: number) {
  const { zoom } = gait.shot, middle = gait.shot.x, seen = VIEW.width / 2 / zoom, edge = (SIDE_STRIP * pixel) / zoom;
  const size = clamp(VIEW.width / pixel / 52, 10, 13.5) * pixel * zoom ** -0.55, placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  for (const { figure, name, at, strong, color } of tags) {
    const px = strong ? size * 1.22 : size, state = gait.tags[figure];
    ctx.font = `${strong ? 800 : 600} ${px}px ${headingFont()}, sans-serif`;
    const half = ctx.measureText(name).width / 2 + size * (strong ? 0.5 : 0.15), inView = Math.abs(at.x - middle) < seen + 1, x = inView ? clamp(at.x, middle - seen + edge + half, middle + seen - edge - half) : at.x, top = at.y + 1.1;
    const boxAt = (drop: number) => ({ x0: x - half, x1: x + half, y0: top + drop, y1: top + drop + px * 1.05 });
    const free = (drop: number) => { const box = boxAt(drop); return placed.every((o) => box.x1 < o.x0 || box.x0 > o.x1 || box.y1 < o.y0 || box.y0 > o.y1); };
    const drop = [0, px].find(free);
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
  /** Kamera stojí (uživatel nechce pohyb na obrazovce). */
  still: boolean;
  /** Kolik jednotek obrázku má jeden bod obrazovky: písmo je tak na mobilu stejně velké jako na počítači. */
  pixel: number;
}

const COMPACT_WIDTH = 520;

function lookOf(p: Picture, figure: number, person: HallPerson, pose: Pose | null): Look {
  const n = figure, skin = person.skin ?? SKINS[n % SKINS.length], hair = person.hair === undefined ? HAIRS[n % HAIRS.length] : person.hair;
  const common = { skin, hair, hairStyle: person.hairStyle, beard: person.beard, glasses: person.glasses, mood: pose ? MOODS[pose] ?? "calm" : "calm", shoes: SHOES[Math.floor(hashOf(person.id) * SHOES.length)] } as const;
  if (p.clip.kids || !p.kits) return { ...common, shirt: KID_SHIRTS[n % KID_SHIRTS.length], secondary: "#fff", pattern: n % 3 ? "solid" : "hoops", shorts: "#33507F", socks: "#fff", keeper: false, santa: n % 2 === 0 };
  const side = sideOfFigure(figure), kit = p.kits[side], santa = p.scorers.has(person.id);
  return slotOfFigure(figure) === 0
    ? { ...common, shirt: p.keepers[side], secondary: p.keepers[side], pattern: "solid", shorts: "#1F2937", socks: "#1F2937", keeper: true, santa }
    : { ...common, shirt: kit.shirt, secondary: kit.secondary, pattern: kit.pattern, shorts: kit.shorts, socks: kit.socks, keeper: false, santa };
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
  const spots = Array.from({ length: FIGURES }, (_, i) => figureAt(clip, i, t)), people = spots.map((_, i) => personAt(clip, i, t));
  const phases = clip.secondBall ? [clip.ball, clip.secondBall] : [clip.ball], balls = phases.map((x) => ballAt(clip, t, x));

  const target = refereeTarget(cue, spots, balls[0]);
  const from = jumped ? target : gait.referee, gap = distance(from, target), urgent = cue?.kind === "suspension" || cue?.kind === "injury";
  const way = gap > 0.01 ? Math.min(1, (Math.min(urgent ? REFEREE_SPEED.sprint : REFEREE_SPEED.jog, gap * (urgent ? 5 : 2.4)) * dt) / gap) : 1;
  gait.referee = { x: lerp(from.x, target.x, way), y: lerp(from.y, target.y, way) };

  const poses = spots.map((at, i) => {
    const person = people[i];
    if (!person) { gait.frames[i] = null; gait.tags[i].alpha = 0; return null; }
    const body = bodyOf(person), pose = poseAt(clip, i, t), strike = strikeAt(clip, i, t), guard = isGuarding(clip, i, t);
    step(gait, i, at, figureAt(clip, i, Math.max(0, t - 0.08)), figureAt(clip, i, t + 0.08), balls, body.leg, dt);
    const holding = guard && balls.some((b) => b.h === 5 && Math.abs(b.x - at.x) < 2.6 && Math.abs(b.y - at.y) < 1.5);
    const motion: Motion = {
      run: Math.min(1, gait.speed[i] / 17), phase: gait.phase[i], pose: pose?.pose ?? null, since: pose ? t - pose.from : 0, clock: t, luck: hashOf(person.id),
      party: celebrationOf(person, goalCue?.figure === i), strike: strike ? t - strike.at : null, thrown: strike?.thrown ?? false, guard, holding, reach: pose?.pose === "dive" ? clamp(ballAt(clip, pose.from + 0.32).h / GOAL.height, 0, 1) : 0,
    };
    let goal = frameOf(motion, body);
    // V čele mašinky se neopírá o nikoho: mává, nebo drží kapra.
    if (partying && pose?.pose === "train" && slotOfFigure(i) === 4) goal = { ...goal, armNear: 2.75, elbowNear: 0.25, armFar: 3.4, elbowFar: -0.25 };
    const old = gait.frames[i];
    gait.frames[i] = old && !jumped ? blend(old, goal, easing(stiffness(motion), dt)) : goal;
    return pose?.pose ?? null;
  });
  const refBody = bodyOf(REFEREE), back = dt > 0 ? 0.16 / dt : 0, ran = { x: gait.referee.x - (gait.referee.x - from.x) * back, y: gait.referee.y - (gait.referee.y - from.y) * back };
  step(gait, REF, gait.referee, ran, gait.referee, balls, refBody.leg, dt);
  const refFrame = frameOf({ run: Math.min(1, gait.speed[REF] / 17), phase: gait.phase[REF], pose: null, since: 0, clock: t, luck: 0, party: "jump", strike: null, thrown: false, guard: false, holding: false, reach: 0 }, refBody);
  const carded = cue?.kind === "suspension" && gap < 6;
  gait.frames[REF] = blend(gait.frames[REF] ?? refFrame, carded ? { ...refFrame, armNear: 2.95, elbowNear: 0.05 } : refFrame, jumped ? 1 : easing(16, dt));
  for (let i = 0; i <= FIGURES; i++) gait.facing[i] = jumped ? gait.dir[i] : lerp(gait.facing[i], gait.dir[i], easing(15, dt));

  const compact = VIEW.width / p.pixel < COMPACT_WIDTH, wanted = p.still ? WIDE : aim({ clip, cue, ball: balls[0], figures: spots, shootout: p.shootout, compact });
  gait.shot = gait.clip === null || p.still ? wanted : glide(gait.shot, wanted, tick);
  // Rána do tyče a gól halou otřesou.
  const quake = !p.still && cue && (cue.kind === "post" || goalCue) && t - cue.at < 0.32 && dt > 0 ? Math.sin(t * 95) * 0.55 * (1 - (t - cue.at) / 0.32) : 0;
  const shot = { ...gait.shot, y: gait.shot.y + quake }, offset = offsetOf(shot);
  gait.clip = clip; gait.t = t; gait.now = now;

  ctx.save(); ctx.translate(offset.x, offset.y); ctx.scale(shot.zoom, shot.zoom);
  for (const f of p.fans) drawFan(ctx, f, now, mood(f.side));
  drawTub(ctx, now, goalCue ? sinceGoal : partying ? now % 4 : Infinity, partying && p.trophy && winner !== null);

  const sizeAt = (y: number) => 0.94 + ((y - COURT.top) / (COURT.bottom - COURT.top)) * 0.27;
  const detailed = (1.55 * shot.zoom) / p.pixel > 3;
  const things: { depth: number; draw: () => void }[] = [];
  for (const side of SIDES) {
    const gx = side === "home" ? COURT.right : COURT.left, d = direction(side);
    const bulge = goalCue && goalCue.spot && Math.sign(goalCue.spot.x - COURT.midX) === d && sinceGoal < 0.7 ? Math.sin(sinceGoal * 12) * (0.7 - sinceGoal) * 2 : 0;
    things.push({ depth: POSTS.far, draw: () => goalFar(ctx, gx, d, bulge) }, { depth: POSTS.near, draw: () => goalNear(ctx, gx, d, bulge) });
  }
  spots.forEach((at, i) => {
    const person = people[i], frame = gait.frames[i];
    if (!person || !frame) return;
    const scale = sizeAt(at.y), body = bodyOf(person);
    things.push({ depth: at.y, draw: () => {
      if (cue?.figure === i) { ctx.strokeStyle = "#FDE047"; ctx.lineWidth = 0.55; ctx.beginPath(); ctx.ellipse(at.x, at.y + 0.2, 3.8 + body.belly * 0.4 + Math.sin(now * 7) * 0.25, 1.6, 0, 0, Math.PI * 2); ctx.stroke(); }
      drawFigure(ctx, at.x, at.y, scale, turned(gait.facing[i]), lookOf(p, i, person, poses[i]), body, frame, detailed);
      drawAura(ctx, p.venue, at, i, person, frame, gait, scale, poses[i], now, t);
      if (p.trophy && partying && sideOfFigure(i) === winner && slotOfFigure(i) === 4) {
        ctx.save(); ctx.translate(at.x, at.y - (hipHeight(frame, body) + frame.hop + body.torso + body.head * 2 + 3.4) * scale); ctx.rotate(Math.sin(now * 5) * 0.12); paintCarp(ctx, 0.095); ctx.restore();
      }
    } });
  });
  const ref = gait.referee, refScale = sizeAt(ref.y), standing = gait.frames[REF];
  if (!clip.kids && p.kits && standing) things.push({ depth: ref.y, draw: () => {
    drawFigure(ctx, ref.x, ref.y, refScale, turned(gait.facing[REF]), REFEREE_LOOK, refBody, standing, detailed);
    // Vyloučení na dvě minuty.
    if (carded && standing.armNear > 2.4) { ctx.fillStyle = "#2563EB"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 0.25; ctx.beginPath(); ctx.roundRect(ref.x - 1.9, ref.y - (refBody.leg + refBody.torso * 1.95) * refScale, 1.9, 2.6, 0.3); ctx.fill(); ctx.stroke(); }
  } });
  // Míč, který letí do zdi, je za hráči; v síti před zadní sítí.
  balls.forEach((at, i) => things.push({ depth: at.y + 0.3, draw: () => drawBall(ctx, clip, t, phases[i]) }));
  things.sort((a, b) => a.depth - b.depth).forEach((x) => x.draw());

  if (cue) drawImpact(ctx, cue, t - cue.at);
  if (p.kits) for (const side of SIDES) drawBench(ctx, side, p.kits[side].shirt, now, p.shoutFrom === side, mood(side));
  if (partying) spotlight(ctx);
  if (!clip.kids) {
    const owner = balls.length === 1 ? spots.reduce((best, at, i) => (people[i] && distance(at, balls[0]) < distance(spots[best], balls[0]) ? i : best), 0) : -1, names = surnames(people);
    const rank = (i: number) => (i === cue?.figure ? 1000 : i === owner ? 500 : 0) + spots[i].y;
    const tags = names.flatMap((name, i): Tag[] => (name ? [{ figure: i, name, at: spots[i], strong: i === cue?.figure, color: p.kits?.[sideOfFigure(i)].shirt ?? "#fff" }] : []));
    drawTags(ctx, tags.sort((a, b) => rank(b.figure) - rank(a.figure)), gait, p.pixel, jumped ? 1 : easing(9, tick));
  }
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
