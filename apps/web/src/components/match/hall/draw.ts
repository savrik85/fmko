/** Halový zápas ve 2D: postavy, míč, diváci a kapr na plátně. Čte stav z klipu, sám si pamatuje jen fázi běhu. */
import type { HallVenue, HallKit } from "./types";
import { CARP_BODY, CARP_COLORS, CARP_FINS, CARP_BELLY } from "./carp-shape";
import {
  ballAt, BENCH, COURT, direction, distance, figureAt, FIGURES, GOAL, personAt, poseAt, seededRandom, sideOfFigure, SIDES, slotOfFigure, VIEW, WALL_Y, type BallPhase, type Clip, type Cue, type HallPerson, type Pose, type Side,
} from "./stage";

type Ctx = CanvasRenderingContext2D;
const SKINS = ["#F2CFB6", "#E8BE9C", "#DDB08C"], HAIRS = ["#3A2A20", "#6E4B2F", "#A67C4A", "#2A2523"];
const COATS = ["#2C3B54", "#7C2F3B", "#3D5C46", "#6B7380", "#BD8A33", "#41709F", "#8A6D50", "#5B4B73", "#AE3D3B"];
const KID_SHIRTS = ["#E05A47", "#3F8FCF", "#F0B429", "#4FA876", "#9B6BC4", "#EF7FA5"];
const KEEPER_SHIRTS = ["#FACC15", "#22C55E", "#EC4899", "#F97316", "#A855F7"];

/** Fáze běhu figur mezi snímky: krok závisí na tom, kolik kdo uběhl, ne na hodinách. */
export interface Gait { clip: Clip | null; t: number; phase: number[]; speed: number[]; dir: number[] }
export const newGait = (): Gait => ({ clip: null, t: 0, phase: new Array(FIGURES).fill(0), speed: new Array(FIGURES).fill(0), dir: Array.from({ length: FIGURES }, (_, i) => direction(sideOfFigure(i))) });

const rgb = (hex: string) => { const h = hex.replace("#", ""); const f = h.length === 3 ? [...h].map((c) => c + c).join("") : h; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0); };
const colorGap = (a: string, b: string) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };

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

// ─── Postava ────────────────────────────────────────────────────────────────

interface Look { shirt: string; secondary: string; pattern: string; shorts: string; socks: string; skin: string; hair: string | null; longSleeves: boolean; santa: boolean }
interface Motion { run: number; phase: number; pose: Pose | null; since: number; now: number; seed: number }

function limb(ctx: Ctx, x: number, y: number, angle: number, bend: number, upper: number, lower: number, colors: [string, string], width: number, tip: string | null) {
  const kx = x + Math.sin(angle) * upper, ky = y + Math.cos(angle) * upper;
  const ex = kx + Math.sin(angle + bend) * lower, ey = ky + Math.cos(angle + bend) * lower;
  ctx.lineWidth = width;
  ctx.strokeStyle = colors[0]; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(kx, ky); ctx.stroke();
  ctx.strokeStyle = colors[1]; ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(ex, ey); ctx.stroke();
  if (tip) { ctx.fillStyle = tip; ctx.beginPath(); ctx.ellipse(ex + 0.35, ey + 0.1, 0.95, 0.55, 0, 0, Math.PI * 2); ctx.fill(); }
}

function shirtPattern(ctx: Ctx, look: Look) {
  ctx.fillStyle = look.secondary;
  switch (look.pattern) {
    case "stripes": for (const x of [-1.35, -0.15, 1.05]) ctx.fillRect(x, -9, 0.6, 4.4); break;
    case "pinstripes": for (let x = -1.5; x < 1.8; x += 0.75) ctx.fillRect(x, -9, 0.2, 4.4); break;
    case "hoops": for (const y of [-8.1, -6.7, -5.3]) ctx.fillRect(-2, y, 4, 0.65); break;
    case "halves": ctx.fillRect(0, -9, 2, 4.4); break;
    case "quarters": ctx.fillRect(0, -9, 2, 2.1); ctx.fillRect(-2, -6.9, 2, 2.3); break;
    case "chest_band": ctx.fillRect(-2, -7.8, 4, 1.1); break;
    case "sash": ctx.beginPath(); ctx.moveTo(-2, -9); ctx.lineTo(-0.7, -9); ctx.lineTo(2, -5.6); ctx.lineTo(2, -4.6); ctx.lineTo(1, -4.6); ctx.lineTo(-2, -8); ctx.fill(); break;
    case "gradient": ctx.globalAlpha *= 0.6; ctx.fillRect(-2, -6.6, 4, 2.2); ctx.globalAlpha /= 0.6; break;
  }
}

function santaHat(ctx: Ctx, x: number, y: number, r: number) {
  ctx.fillStyle = "#D7263D";
  ctx.beginPath(); ctx.moveTo(x - r, y); ctx.quadraticCurveTo(x - r * 0.4, y - r * 2, x + r * 1.5, y - r * 1.1); ctx.lineTo(x + r, y); ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.beginPath(); ctx.roundRect(x - r * 1.12, y - r * 0.32, r * 2.24, r * 0.6, r * 0.3); ctx.fill();
  ctx.beginPath(); ctx.arc(x + r * 1.55, y - r, r * 0.36, 0, Math.PI * 2); ctx.fill();
}

/** Postava s nohama v počátku, čelem doprava. Vrací, o kolik je ve výskoku. */
function drawPerson(ctx: Ctx, x: number, y: number, scale: number, dir: number, look: Look, m: Motion): void {
  const { pose, since } = m;
  const into = Math.min(1, since / 0.22);
  const hop = pose === "cheer" ? Math.abs(Math.sin(m.now * 7 + m.seed)) * 1.9 : pose === "slip" ? Math.max(0, Math.sin(Math.min(1, since / 0.4) * Math.PI)) * 2.4 : pose === "dive" ? Math.sin(into * Math.PI) * 1.4 : Math.abs(Math.sin(m.phase)) * 0.4 * m.run;
  const lying = pose === "down" || (pose === "slip" && since > 0.38);
  ctx.fillStyle = "rgba(20,12,4,0.28)";
  ctx.beginPath(); ctx.ellipse(x, y + 0.2, (lying || pose === "dive" ? 4.4 : 2.3) * scale, 0.95 * scale, 0, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.translate(x, y - hop * scale);
  ctx.scale(scale * dir, scale);
  if (pose === "dive") { ctx.translate(0, -1.2 * into); ctx.rotate(1.15 * into); }
  else if (pose === "down") { ctx.translate(-4.5, -1); ctx.rotate(-Math.PI / 2 + 0.08); ctx.translate(0, 9); }
  else if (pose === "slip") { const k = Math.min(1, since / 0.38); ctx.translate(0, -1.2 * k); ctx.rotate(-1.42 * k); }
  else ctx.rotate(m.run * 0.16 + (pose === "limp" ? Math.sin(m.now * 9) * 0.12 : 0));
  ctx.lineCap = "round";
  const armsUp = pose === "cheer" || pose === "dive", loose = pose === "slip";
  const swing = Math.sin(m.phase) * 0.95 * m.run;
  const leg = (sign: number) => {
    const angle = loose ? 0.7 * sign + 0.5 : pose === "dive" ? 0.25 * sign : pose === "limp" && sign > 0 ? 0.1 : swing * sign;
    const bend = -Math.max(0, m.run * (0.3 + 0.8 * Math.max(0, -Math.sin(m.phase + 0.9) * sign)));
    limb(ctx, 0.55 * sign * 0.7, -4.2, angle, bend, 2, 2, [look.skin, look.socks], 1.25, "#2B2B2B");
  };
  const arm = (sign: number) => {
    const angle = armsUp ? Math.PI - 0.35 * sign + (pose === "cheer" ? Math.sin(m.now * 10 + m.seed) * 0.2 : 0) : loose ? 2.2 * sign : -swing * sign * 0.9 + 0.12 * sign;
    limb(ctx, 1.35 * sign * 0.8, -8.1, angle, armsUp ? 0 : m.run * 0.9 + 0.15, 1.6, 1.6, [look.pattern === "sleeves" ? look.secondary : look.shirt, look.longSleeves ? look.shirt : look.skin], 1.05, null);
    if (look.longSleeves) { ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(1.35 * sign * 0.8 + Math.sin(angle) * 3.3, -8.1 + Math.cos(angle) * 3.3, 0.72, 0, Math.PI * 2); ctx.fill(); }
  };
  leg(-1); arm(-1);
  ctx.fillStyle = look.shorts;
  ctx.beginPath(); ctx.roundRect(-1.7, -5.3, 3.4, 2.1, 0.5); ctx.fill();
  leg(1);
  ctx.fillStyle = look.shorts;
  ctx.beginPath(); ctx.roundRect(-1.2, -5.3, 2.9, 1.7, 0.5); ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.roundRect(-1.8, -9, 3.6, 4.4, 1); ctx.clip();
  ctx.fillStyle = look.shirt; ctx.fillRect(-2, -9, 4, 4.4);
  shirtPattern(ctx, look);
  ctx.restore();
  ctx.lineWidth = 0.22; ctx.strokeStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath(); ctx.roundRect(-1.8, -9, 3.6, 4.4, 1); ctx.stroke();
  ctx.fillStyle = look.skin; ctx.beginPath(); ctx.arc(0.1, -10.5, 1.55, 0, Math.PI * 2); ctx.fill();
  if (look.hair) { ctx.fillStyle = look.hair; ctx.beginPath(); ctx.arc(0, -10.75, 1.62, Math.PI * 0.86, Math.PI * 1.93); ctx.quadraticCurveTo(-0.4, -10.9, -1.5, -9.9); ctx.fill(); }
  ctx.fillStyle = "#1d1d1d"; ctx.beginPath(); ctx.arc(0.85, -10.45, 0.2, 0, Math.PI * 2); ctx.fill();
  if (look.santa) santaHat(ctx, -0.05, -11.4, 1.55);
  arm(1);
  ctx.restore();
}

// ─── Branky, míč, diváci ────────────────────────────────────────────────────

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

function drawBall(ctx: Ctx, clip: Clip, t: number, phases: BallPhase[]) {
  const b = ballAt(clip, t, phases), before = ballAt(clip, Math.max(0, t - 0.05), phases);
  const speed = Math.hypot(b.x - before.x, b.y - before.y, b.h - before.h) / 0.05;
  if (speed > 70) for (let i = 4; i > 0; i--) {
    const p = ballAt(clip, Math.max(0, t - i * 0.028), phases);
    ctx.fillStyle = `rgba(255,255,255,${0.32 - i * 0.06})`; ctx.beginPath(); ctx.arc(p.x, p.y - p.h - 1, 1.05, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = "rgba(20,12,4,0.3)"; ctx.beginPath(); ctx.ellipse(b.x, b.y + 0.1, Math.max(0.6, 1.2 - b.h * 0.02), 0.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.translate(b.x, b.y - b.h - 1); ctx.rotate((b.x + b.y) * 0.55);
  ctx.fillStyle = "#fff"; ctx.strokeStyle = "#1d1d1d"; ctx.lineWidth = 0.24; ctx.beginPath(); ctx.arc(0, 0, 1.15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#1d1d1d"; ctx.beginPath(); ctx.arc(0, 0, 0.42, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(Math.cos(i * 2.1) * 0.92, Math.sin(i * 2.1) * 0.92, 0.24, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

interface Fan { x: number; y: number; scale: number; coat: string; skin: string; hair: string; hat: "santa" | "beanie" | null; hatColor: string; keen: number; side: Side }
/** Kdo sedí na tribuně. Ve velké hale jsou řady nad sebou, jinde jen lavice u zdi. */
export function seatFans(venue: HallVenue, matchId: string, colors: Record<Side, string>): Fan[] {
  const random = seededRandom(`${matchId}:fans`);
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length) % items.length];
  const rows = venue === "main_hall" ? [{ y: 24, scale: 0.62 }, { y: 31, scale: 0.7 }, { y: 39, scale: 0.8 }] : [{ y: 39.5, scale: 0.8 }];
  const free = (x: number) => (x < 64 || x > 96) && !(venue === "riding_hall" && x > 114 && x < 138) && !(venue === "school_gym" && x > 124);
  return rows.flatMap(({ y, scale }, row) => {
    const fans: Fan[] = [];
    for (let x = 24 + row * 1.5; x < 137; x += 4.6 + random() * 1.6) {
      if ((venue !== "main_hall" || row === 2) && !free(x)) continue;
      if (venue === "main_hall" && row < 2 && x > 65 && x < 95 && y < 28) continue;
      const side: Side = x < COURT.midX ? "home" : "away", hat = random();
      fans.push({
        x, y: y + random() * 0.6, scale: scale * (0.92 + random() * 0.14), coat: random() < 0.42 ? colors[side] : pick(COATS), skin: pick(SKINS), hair: pick(HAIRS),
        hat: hat < 0.34 ? "santa" : hat < 0.62 ? "beanie" : null, hatColor: random() < 0.5 ? colors[side] : pick(COATS), keen: random(), side,
      });
    }
    return fans;
  });
}

function drawFan(ctx: Ctx, f: Fan, now: number, mood: number) {
  const lift = Math.min(1, Math.max(0, (Math.abs(mood) - f.keen * 0.55) * 2.4)) * (mood > 0 ? 1 : 0);
  const y = f.y - lift * (1.2 + Math.abs(Math.sin(now * 7 + f.keen * 20)) * 2.2);
  ctx.save(); ctx.translate(f.x + Math.sin(now * 0.9 + f.keen * 9) * 0.18, y); ctx.scale(f.scale, f.scale);
  ctx.fillStyle = f.coat;
  ctx.beginPath(); ctx.roundRect(-2.3, -6.4, 4.6, 6.4, 1.5); ctx.fill();
  ctx.lineCap = "round"; ctx.lineWidth = 1.3; ctx.strokeStyle = f.coat;
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(1.9 * s, -5.4); if (lift > 0.3) ctx.lineTo(3 * s, -9.6 - Math.sin(now * 9 + f.keen * 8 + s) * 0.7); else ctx.lineTo(2.2 * s, -2.4); ctx.stroke(); }
  ctx.fillStyle = f.skin; ctx.beginPath(); ctx.arc(0, -8, 1.75, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#2a2018"; for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(0.6 * s, -8, 0.2, 0, Math.PI * 2); ctx.fill(); }
  if (lift > 0.3) { ctx.beginPath(); ctx.arc(0, -7.2, 0.5, 0, Math.PI * 2); ctx.fill(); }
  if (f.hat === "santa") santaHat(ctx, 0, -9, 1.75);
  else if (f.hat === "beanie") { ctx.fillStyle = f.hatColor; ctx.beginPath(); ctx.arc(0, -8.5, 1.9, Math.PI, 0); ctx.fill(); ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(0, -10.6, 0.55, 0, Math.PI * 2); ctx.fill(); }
  else { ctx.fillStyle = f.hair; ctx.beginPath(); ctx.arc(0, -8.4, 1.85, Math.PI * 0.95, Math.PI * 2.05); ctx.fill(); }
  ctx.restore();
}

const carp = typeof Path2D === "undefined" ? null : { body: new Path2D(CARP_BODY), belly: new Path2D(CARP_BELLY), fins: CARP_FINS.map((d) => new Path2D(d)) };
/** Vana se zlatým kaprem pod časomírou. Po gólu vyskočí. */
function drawCarp(ctx: Ctx, now: number, sinceGoal: number) {
  const x = 80, y = 43.4, jump = sinceGoal < 1.5 ? Math.sin((sinceGoal / 1.5) * Math.PI) : 0;
  const water = () => { ctx.fillStyle = "#5DA9C9"; ctx.beginPath(); ctx.ellipse(x, y - 4, 7.2, 1.3, 0, 0, Math.PI * 2); ctx.fill(); };
  ctx.fillStyle = "rgba(20,12,4,0.25)"; ctx.beginPath(); ctx.ellipse(x, y + 0.3, 8, 1, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#DDE5E8"; ctx.beginPath(); ctx.ellipse(x, y - 4, 8, 1.7, 0, 0, Math.PI * 2); ctx.fill();
  water();
  if (carp) {
    ctx.save();
    ctx.translate(x + Math.sin(now * 0.8) * 1.6 * (1 - jump), y - 4.2 - jump * 11);
    ctx.rotate(Math.sin(now * 1.6) * 0.08 + (jump > 0 ? (sinceGoal / 1.5 - 0.5) * 1.5 : 0));
    ctx.scale(0.075, 0.075);
    ctx.translate(-80, -45);
    ctx.fillStyle = CARP_COLORS.fin; for (const f of carp.fins) ctx.fill(f);
    ctx.fillStyle = CARP_COLORS.body; ctx.fill(carp.body);
    ctx.fillStyle = CARP_COLORS.belly; ctx.fill(carp.belly);
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(26, 41, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#1c1c1c"; ctx.beginPath(); ctx.arc(25, 41, 3.4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // Přední stěna vany zakryje spodek ryby.
  ctx.fillStyle = "#F4F8F9"; ctx.beginPath(); ctx.moveTo(x - 8, y - 4); ctx.quadraticCurveTo(x - 7.6, y, x - 5, y); ctx.lineTo(x + 5, y); ctx.quadraticCurveTo(x + 7.6, y, x + 8, y - 4); ctx.ellipse(x, y - 4, 8, 1.7, 0, 0, Math.PI); ctx.fill();
  ctx.strokeStyle = "#B8C6CB"; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.ellipse(x, y - 4, 8, 1.7, 0, 0, Math.PI); ctx.stroke();
  if (jump > 0) for (let i = 0; i < 6; i++) { ctx.fillStyle = "rgba(120,190,215,0.85)"; ctx.beginPath(); ctx.arc(x + (i - 2.5) * 2.4, y - 5 - Math.sin(Math.min(1, sinceGoal / 0.8) * Math.PI) * (3 + (i % 3) * 2), 0.45, 0, Math.PI * 2); ctx.fill(); }
}

/** Střídačka v popředí: záda trenéra a náhradníků. */
function drawBench(ctx: Ctx, side: Side, color: string, now: number, shouting: boolean, seed: number) {
  const x = BENCH[side], d = direction(side);
  [-14, -9, 9, 14].forEach((dx, i) => {
    ctx.fillStyle = i % 2 ? "#374151" : color; ctx.beginPath(); ctx.roundRect(x + dx - 2.4, 97.6, 4.8, 6, 1.6); ctx.fill();
    ctx.fillStyle = HAIRS[(i + seed) % HAIRS.length]; ctx.beginPath(); ctx.arc(x + dx, 96.3 + Math.sin(now * 1.1 + i) * 0.2, 1.6, 0, Math.PI * 2); ctx.fill();
  });
  const cx = x - d * 20, bob = shouting ? Math.abs(Math.sin(now * 8)) * 0.7 : 0;
  ctx.strokeStyle = "#1F2937"; ctx.lineCap = "round"; ctx.lineWidth = 1.5;
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + 2 * s, 95.6 - bob); if (shouting) ctx.lineTo(cx + 4 * s, 91 - bob - Math.sin(now * 11 + s) * 0.8); else ctx.lineTo(cx + 2.9 * s, 99); ctx.stroke(); }
  ctx.fillStyle = "#1F2937"; ctx.beginPath(); ctx.roundRect(cx - 2.7, 94.4 - bob, 5.4, 9, 1.8); ctx.fill();
  ctx.fillStyle = color; ctx.fillRect(cx - 2.7, 96.6 - bob, 5.4, 1);
  santaHat(ctx, cx, 92.4 - bob, 1.7);
  ctx.fillStyle = HAIRS[(seed + 2) % HAIRS.length]; ctx.beginPath(); ctx.arc(cx, 92.9 - bob, 1.65, 0.1, Math.PI - 0.1); ctx.fill();
}

// ─── Efekty ─────────────────────────────────────────────────────────────────

const PARTY = ["#E0A526", "#D7263D", "#2E8B57", "#FFFFFF", "#F0C869"];
function drawConfetti(ctx: Ctx, seed: number, since: number, seconds: number) {
  const random = seededRandom(`party${seed}`);
  for (let i = 0; i < 46; i++) {
    const x = random() * VIEW.width, delay = random() * 0.9, speed = 26 + random() * 24, size = 0.55 + random() * 0.7, color = PARTY[i % PARTY.length], sway = random() * 6;
    const y = -4 + (since - delay) * speed;
    if (since < delay || y > VIEW.height) continue;
    ctx.save(); ctx.translate(x + Math.sin(since * 3 + sway) * 2, y); ctx.rotate(since * 4 + sway);
    ctx.globalAlpha = Math.min(1, Math.max(0, (seconds + 0.6 - since) * 1.6)); ctx.fillStyle = color;
    if (i % 3 === 0) { ctx.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? size * 0.45 : size * 1.15; ctx.lineTo(Math.cos((k * Math.PI) / 5) * r, Math.sin((k * Math.PI) / 5) * r); } ctx.fill(); }
    else ctx.fillRect(-size / 2, -size / 2, size, size * 0.7);
    ctx.restore();
  }
}

/** Rána do něčeho: hvězdičky v místě nárazu, u stromečku spadnou dvě baňky. */
function drawImpact(ctx: Ctx, cue: Cue, since: number) {
  if (!cue.spot || cue.kind === "save" || since > 1.4) return;
  const x = cue.spot.x, y = cue.spot.y - cue.spot.h;
  if (since < 0.45) {
    ctx.strokeStyle = `rgba(255,236,150,${1 - since / 0.45})`; ctx.lineWidth = 0.6; ctx.beginPath();
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, r = 2 + since * 12; ctx.moveTo(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5); ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    ctx.stroke();
  }
  if (cue.kind === "miss" && x < 18 && cue.spot.h > 12) for (const [dx, color] of [[-3, "#D7263D"], [3.5, "#E0A526"]] as const) {
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x + dx, Math.min(41, y + 4 + 26 * since * since), 1, 0, Math.PI * 2); ctx.fill();
  }
}

function nameTag(ctx: Ctx, x: number, y: number, name: string, pixel: number, color: string) {
  const size = 11 * pixel;
  ctx.font = `800 ${size}px ${headingFont()}, sans-serif`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const width = ctx.measureText(name).width + 10 * pixel, height = 16 * pixel;
  const cx = Math.min(VIEW.width - width / 2 - 1, Math.max(width / 2 + 1, x));
  ctx.fillStyle = "rgba(10,14,20,0.82)"; ctx.beginPath(); ctx.roundRect(cx - width / 2, y - height / 2, width, height, 4 * pixel); ctx.fill();
  ctx.fillStyle = color; ctx.fillRect(cx - width / 2 + 3 * pixel, y + height / 2 - 2.6 * pixel, width - 6 * pixel, 1.6 * pixel);
  ctx.fillStyle = "#fff"; ctx.fillText(name, cx, y - 0.5 * pixel);
}
let heading = "";
const headingFont = () => (heading ||= getComputedStyle(document.body).getPropertyValue("--font-heading").trim() || "system-ui");

// ─── Snímek ─────────────────────────────────────────────────────────────────

export interface Picture {
  clip: Clip; t: number;
  /** Hodiny pro drobné pohyby (diváci, kapr), vteřiny. */
  now: number;
  venue: HallVenue; kits: Record<Side, HallKit> | null; keepers: Record<Side, string>; fans: Fan[]; cue: Cue | null; shoutFrom: "crowd" | Side | null;
  /** Kolik jednotek obrázku má jeden bod obrazovky: písmo je tak na mobilu stejně velké jako na počítači. */
  pixel: number;
}

function lookOf(p: Picture, figure: number, person: HallPerson): Look {
  const side = sideOfFigure(figure), n = figure;
  const skin = person.skin ?? SKINS[n % SKINS.length], hair = person.hair === undefined ? HAIRS[n % HAIRS.length] : person.hair;
  if (p.clip.kids || !p.kits) return { shirt: KID_SHIRTS[n % KID_SHIRTS.length], secondary: "#fff", pattern: n % 3 ? "solid" : "hoops", shorts: "#33507F", socks: "#fff", skin, hair, longSleeves: false, santa: n % 2 === 0 };
  const kit = p.kits[side], keeper = slotOfFigure(figure) === 0;
  return { ...(keeper ? { shirt: p.keepers[side], secondary: p.keepers[side], pattern: "solid", shorts: "#1F2937", socks: "#1F2937" } : kit), skin, hair, longSleeves: keeper, santa: false };
}

export function drawPicture(ctx: Ctx, p: Picture, gait: Gait): void {
  const { clip, t, now, cue } = p;
  const goalCue = cue?.kind === "goal" || cue?.kind === "scored" ? cue : null, sinceGoal = goalCue ? t - goalCue.at : Infinity;
  const partying = clip.party;
  // Na konci slaví jen tribuna vítěze; při remíze si všichni zatleskají.
  const winner = partying ? SIDES.find((side) => poseAt(clip, side === "home" ? 0 : 5, t)?.pose === "cheer") ?? null : null;
  const mood = (side: Side) => goalCue ? (goalCue.side === side ? 1 : -0.4) : cue?.kind === "chance" ? (cue.side === side ? 0.35 : 0) : cue?.kind === "save" ? (cue.side === side ? 0.45 : 0) : partying ? (winner === side ? 0.9 : winner ? -0.4 : 0.4) : 0;
  for (const f of p.fans) drawFan(ctx, f, now, mood(f.side));
  drawCarp(ctx, now, goalCue ? sinceGoal : partying ? (now % 4) : Infinity);

  // Krok: kolik kdo od minulého snímku uběhl. Po skoku na jiné místo záznamu se nepočítá.
  const jumped = gait.clip !== clip || t < gait.t || t - gait.t > 0.5;
  const dt = Math.max(0.001, t - gait.t);
  const spots = Array.from({ length: FIGURES }, (_, i) => figureAt(clip, i, t));
  const balls = (clip.secondBall ? [clip.ball, clip.secondBall] : [clip.ball]).map((phases) => ({ phases, at: ballAt(clip, t, phases) }));
  spots.forEach((at, i) => {
    const before = figureAt(clip, i, Math.max(0, t - 0.08)), after = figureAt(clip, i, t + 0.08);
    const speed = distance(before, after) / 0.16;
    if (!jumped && t !== gait.t) gait.phase[i] += Math.min(1.2, speed * dt * 0.62);
    gait.speed[i] = speed;
    const vx = after.x - before.x;
    if (speed > 4 && Math.abs(vx) > 0.25) gait.dir[i] = Math.sign(vx);
    else if (speed <= 4) {
      const ahead = balls.map((b) => b.at.x - at.x).reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
      if (Math.abs(ahead) > 2) gait.dir[i] = Math.sign(ahead);
    }
  });
  gait.clip = clip; gait.t = t;

  const things: { depth: number; draw: () => void }[] = [];
  for (const side of SIDES) {
    const gx = side === "home" ? COURT.right : COURT.left, d = direction(side);
    const bulge = goalCue && goalCue.spot && Math.sign(goalCue.spot.x - COURT.midX) === d && sinceGoal < 0.7 ? Math.sin(sinceGoal * 12) * (0.7 - sinceGoal) * 2 : 0;
    things.push({ depth: POSTS.far, draw: () => goalFar(ctx, gx, d, bulge) }, { depth: POSTS.near, draw: () => goalNear(ctx, gx, d, bulge) });
  }
  spots.forEach((at, i) => {
    const person = personAt(clip, i, t);
    if (!person) return;
    const scale = (0.88 + ((at.y - COURT.top) / (COURT.bottom - COURT.top)) * 0.26) * (clip.kids ? 0.7 : 1);
    const span = poseAt(clip, i, t);
    things.push({ depth: at.y, draw: () => {
      if (cue?.figure === i) {
        ctx.strokeStyle = "#FDE047"; ctx.lineWidth = 0.55; ctx.beginPath(); ctx.ellipse(at.x, at.y + 0.2, 3.6 + Math.sin(now * 7) * 0.25, 1.5, 0, 0, Math.PI * 2); ctx.stroke();
      }
      drawPerson(ctx, at.x, at.y, scale, gait.dir[i], lookOf(p, i, person), { run: Math.min(1, gait.speed[i] / 17), phase: gait.phase[i], pose: span?.pose ?? null, since: span ? t - span.from : 0, now, seed: i * 1.7 });
      // V nafukovačce je osm stupňů, jde pára od úst.
      if (p.venue === "bubble") { const puff = (now * 0.7 + i * 0.37) % 1; ctx.fillStyle = `rgba(255,255,255,${0.5 * (1 - puff)})`; ctx.beginPath(); ctx.arc(at.x + gait.dir[i] * (2.2 + puff * 3), at.y - (10.2 + puff * 1.6) * scale, 0.5 + puff * 1.3, 0, Math.PI * 2); ctx.fill(); }
    } });
  });
  // Míč, který letí do zdi, je za hráči; v síti před zadní sítí.
  for (const { at, phases } of balls) things.push({ depth: at.y + 0.3, draw: () => drawBall(ctx, clip, t, phases) });
  things.sort((a, b) => a.depth - b.depth).forEach((x) => x.draw());

  if (cue) drawImpact(ctx, cue, t - cue.at);
  if (p.kits) for (const side of SIDES) drawBench(ctx, side, p.kits[side].shirt, now, p.shoutFrom === side, side === "home" ? 0 : 1);
  if (goalCue && goalCue.kind === "goal") drawConfetti(ctx, Math.round(goalCue.at * 10), sinceGoal, goalCue.until - goalCue.at);
  if (partying) drawConfetti(ctx, 7, now % 4.4, 4);
  if (cue?.figure != null && !clip.kids) {
    const person = personAt(clip, cue.figure, t), at = spots[cue.figure];
    if (person?.name) nameTag(ctx, at.x, Math.max(WALL_Y + 1, at.y - 15.5), person.name.split(" ").at(-1) ?? person.name, p.pixel, p.kits?.[sideOfFigure(cue.figure)].shirt ?? "#fff");
  }
}
