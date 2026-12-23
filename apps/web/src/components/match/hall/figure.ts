/** Kreslená postava hráče: tělo podle jeho míry, klouby z `frame.ts`, hlava s účesem, vousy a brýlemi z portrétu. */
import type { Body } from "./body";
import { hipHeight, type Frame } from "./frame";

export type Ctx = CanvasRenderingContext2D;
export type Mood = "calm" | "happy" | "sad" | "hurt";
export interface Look {
  shirt: string; secondary: string; pattern: string; shorts: string; socks: string; shoes: string;
  skin: string; hair: string | null; hairStyle?: string; beard?: string; glasses?: boolean;
  /** Dlouhé rukávy a rukavice. */
  keeper: boolean; santa: boolean; mood: Mood;
}

const INK = "rgba(30,18,10,0.6)", FAR = 0.8;

const rgb = (hex: string) => { const h = hex.replace("#", ""), f = h.length === 3 ? [...h].map((c) => c + c).join("") : h; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0); };
export const colorGap = (a: string, b: string) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const shades = new Map<string, string>();
/** Tmavší odstín pro ruku a nohu na odvrácené straně. */
function shade(color: string, by: number): string {
  const key = `${color}${by}`, known = shades.get(key);
  if (known) return known;
  const mixed = `rgb(${rgb(color).map((c) => Math.round(c * by)).join(",")})`;
  shades.set(key, mixed);
  return mixed;
}

function stroke(ctx: Ctx, points: readonly (readonly [number, number])[], width: number, color: string) {
  ctx.lineWidth = width; ctx.strokeStyle = color; ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}
const between = (a: readonly [number, number], b: readonly [number, number], s: number): [number, number] => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
function dot(ctx: Ctx, x: number, y: number, r: number, color: string) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }

function leg(ctx: Ctx, body: Body, x: number, hip: number, knee: number, look: Look, far: boolean) {
  const half = body.leg / 2, width = 1.28 * body.limb, tone = (c: string) => (far ? shade(c, FAR) : c);
  const top: [number, number] = [x, 0], mid: [number, number] = [x + Math.sin(hip) * half, Math.cos(hip) * half];
  const end: [number, number] = [mid[0] + Math.sin(hip + knee) * half, mid[1] + Math.cos(hip + knee) * half];
  stroke(ctx, [top, mid, end], width + 0.5, INK);
  stroke(ctx, [top, mid, end], width, tone(look.skin));
  stroke(ctx, [between(mid, end, 0.5), end], width * 1.08, tone(look.socks));
  stroke(ctx, [top, between(top, mid, 0.5)], width * 1.62, tone(look.shorts));
  ctx.save(); ctx.translate(end[0], end[1]); ctx.rotate(-(hip + knee) * 0.75);
  ctx.fillStyle = tone(look.shoes); ctx.strokeStyle = INK; ctx.lineWidth = 0.2;
  ctx.beginPath(); ctx.ellipse(0.5, 0.05, 1.2, 0.62, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.restore();
}

function arm(ctx: Ctx, body: Body, x: number, y: number, angle: number, elbow: number, look: Look, far: boolean) {
  const half = body.torso * 0.4, width = 1.02 * body.limb, tone = (c: string) => (far ? shade(c, FAR) : c), sleeve = tone(look.pattern === "sleeves" ? look.secondary : look.shirt);
  const top: [number, number] = [x, y], mid: [number, number] = [x + Math.sin(angle) * half, y + Math.cos(angle) * half];
  const end: [number, number] = [mid[0] + Math.sin(angle + elbow) * half, mid[1] + Math.cos(angle + elbow) * half];
  stroke(ctx, [top, mid, end], width + 0.45, INK);
  stroke(ctx, [top, mid, end], width, look.keeper ? sleeve : tone(look.skin));
  stroke(ctx, [top, between(top, mid, 0.72)], width * 1.42, sleeve);
  if (look.keeper) { dot(ctx, end[0], end[1], 1.02, INK); dot(ctx, end[0], end[1], 0.84, "#fff"); }
  else dot(ctx, end[0], end[1], width * 0.6, tone(look.skin));
}

/** Obrys trupu od kyčlí ke krku, čelem doprava. Břicho přečnívá dopředu a visí přes trenky. */
function torsoPath(ctx: Ctx, body: Body, belly: number, sway: number, hem: number) {
  const { torso: t, shoulders: s, waist: w } = body, sag = sway * 0.22 * Math.min(1, belly);
  ctx.beginPath();
  ctx.moveTo(-w * 0.92, hem);
  ctx.bezierCurveTo(-w * 1.14, -t * 0.3, -s * 1.02, -t * 0.55, -s, -t * 0.78);
  ctx.quadraticCurveTo(-s * 0.94, -t * 1.01, -0.55, -t);
  ctx.lineTo(0.6, -t);
  ctx.quadraticCurveTo(s * 0.94, -t * 1.01, s, -t * 0.78);
  ctx.bezierCurveTo(s + belly * 0.35, -t * 0.62, w + belly * 1.08, -t * 0.5 + sag, w * 0.95 + belly, -t * 0.2 + sag);
  ctx.quadraticCurveTo(w * 0.92 + belly * 0.94, hem + belly * 0.12, w * 0.7 + belly * 0.3, hem);
  ctx.closePath();
}

/** Vzor dresu v rámečku trupu: `x0` záda, `x1` břicho, `y0` ramena, `y1` lem. */
function shirtPattern(ctx: Ctx, look: Look, x0: number, x1: number, y0: number, y1: number) {
  const w = x1 - x0, h = y1 - y0, at = (u: number) => x0 + w * u, down = (v: number) => y0 + h * v;
  ctx.fillStyle = look.secondary;
  switch (look.pattern) {
    case "stripes": for (const u of [0.12, 0.42, 0.72]) ctx.fillRect(at(u), y0, w * 0.16, h); break;
    case "pinstripes": for (let u = 0.08; u < 1; u += 0.17) ctx.fillRect(at(u), y0, w * 0.045, h); break;
    case "hoops": for (const v of [0.16, 0.48, 0.8]) ctx.fillRect(x0, down(v), w, h * 0.15); break;
    case "halves": ctx.fillRect(at(0.5), y0, w * 0.5, h); break;
    case "quarters": ctx.fillRect(at(0.5), y0, w * 0.5, h * 0.48); ctx.fillRect(x0, down(0.48), w * 0.5, h * 0.52); break;
    case "chest_band": ctx.fillRect(x0, down(0.28), w, h * 0.26); break;
    case "sash": ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(at(0.3), y0); ctx.lineTo(x1, down(0.78)); ctx.lineTo(x1, y1); ctx.lineTo(at(0.76), y1); ctx.lineTo(x0, down(0.24)); ctx.fill(); break;
    case "gradient": ctx.globalAlpha *= 0.6; ctx.fillRect(x0, down(0.55), w, h * 0.45); ctx.globalAlpha /= 0.6; break;
  }
}

function trunk(ctx: Ctx, body: Body, f: Frame, look: Look) {
  const belly = body.belly * (1 + f.belly * 0.16), bare = belly > 0.9 && Math.min(Math.abs(f.armNear), Math.abs(f.armFar)) > 2;
  if (bare) {
    // Dres se vyhrne a vykoukne pupek.
    torsoPath(ctx, body, belly, f.belly, 0.45); ctx.fillStyle = look.skin; ctx.fill(); ctx.lineWidth = 0.24; ctx.strokeStyle = INK; ctx.stroke();
    dot(ctx, body.waist * 0.8 + belly * 0.72, -body.torso * 0.12, 0.2, "rgba(90,40,20,0.7)");
  }
  const hem = bare ? -body.torso * 0.24 : 0.45;
  torsoPath(ctx, body, belly, f.belly, hem);
  ctx.save(); ctx.clip();
  const x0 = -Math.max(body.shoulders, body.waist) * 1.1, x1 = Math.max(body.shoulders, body.waist + belly) * 1.05, y0 = -body.torso, y1 = 0.6 + belly * 0.12;
  ctx.fillStyle = look.shirt; ctx.fillRect(x0, y0 - 0.2, x1 - x0, y1 - y0 + 0.4);
  shirtPattern(ctx, look, x0, x1, y0, y1);
  // Stín na zádech a pod břichem dává tělu objem.
  ctx.fillStyle = "rgba(0,0,0,0.14)"; ctx.fillRect(x0, y0, (x1 - x0) * 0.24, y1 - y0);
  if (belly > 0.5) { ctx.fillStyle = "rgba(0,0,0,0.12)"; ctx.beginPath(); ctx.ellipse(body.waist * 0.6 + belly * 0.5, hem, belly * 0.9 + 0.6, body.torso * 0.13, 0, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
  torsoPath(ctx, body, belly, f.belly, hem);
  ctx.lineWidth = 0.26; ctx.strokeStyle = INK; ctx.stroke();
}

// ─── Hlava: kreslí se v jednotkách poloměru hlavy, čelem doprava ────────────

/** Vlasy přilehlé k hlavě: `size` je poloměr, `nape` jak nízko sahají vzadu. */
function hairCap(ctx: Ctx, size: number, nape: number) {
  ctx.beginPath(); ctx.arc(0, -0.05, size, Math.PI * (1 - nape), Math.PI * 1.87);
  ctx.quadraticCurveTo(0.4, -0.5, -0.02, -0.36); ctx.lineTo(-0.22, 0.02); ctx.lineTo(-0.58, 0.08); ctx.closePath(); ctx.fill();
}
const polygon = (ctx: Ctx, points: readonly (readonly [number, number])[]) => { ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); };

const HAIRCUTS: Record<string, (ctx: Ctx) => void> = {
  curly: (ctx) => { hairCap(ctx, 1.06, 0.12); for (let i = 0; i < 8; i++) { const a = Math.PI * (0.92 + i * 0.13); ctx.beginPath(); ctx.arc(Math.cos(a) * 1.02, -0.05 + Math.sin(a) * 1.02, 0.34, 0, Math.PI * 2); ctx.fill(); } },
  spike4: (ctx) => { hairCap(ctx, 1.06, 0.06); polygon(ctx, Array.from({ length: 11 }, (_, i) => { const a = Math.PI * (1.08 + i * 0.077), r = i % 2 ? 1.62 : 0.95; return [Math.cos(a) * r, Math.sin(a) * r] as const; })); },
  "fauxhawk-fade": (ctx) => { hairCap(ctx, 1.03, 0.02); ctx.beginPath(); ctx.moveTo(-0.85, -0.5); ctx.quadraticCurveTo(-0.6, -1.4, 0.2, -1.5); ctx.quadraticCurveTo(0.75, -1.55, 0.95, -1.1); ctx.quadraticCurveTo(0.7, -1.05, 0.92, -0.45); ctx.closePath(); ctx.fill(); },
  "tall-fade": (ctx) => { hairCap(ctx, 1.03, 0.02); ctx.beginPath(); ctx.moveTo(-0.92, -0.45); ctx.quadraticCurveTo(-0.95, -1.2, -0.45, -1.32); ctx.quadraticCurveTo(0.3, -1.55, 0.92, -1.2); ctx.quadraticCurveTo(1.1, -0.85, 0.92, -0.42); ctx.closePath(); ctx.fill(); },
  shaggy1: (ctx) => { hairCap(ctx, 1.18, 0.2); polygon(ctx, [[-1.12, 0], [-1.2, 0.95], [-0.86, 0.62], [-0.66, 1.02], [-0.46, 0.5], [-0.3, 0.1]]); polygon(ctx, [[0, -0.9], [1.08, -0.45], [0.8, -0.2], [0.55, -0.42], [0.3, -0.22], [0.1, -0.45]]); },
  emo: (ctx) => { hairCap(ctx, 1.13, 0.2); polygon(ctx, [[-0.3, -1], [1.08, -0.6], [1.12, 0.12], [0.7, -0.12], [0.1, -0.42]]); },
};

function beard(ctx: Ctx, kind: string, color: string) {
  ctx.fillStyle = color;
  // Plnovous kolem pusy má uprostřed místo na rty.
  if (kind === "fullgoatee2") { ctx.lineWidth = 0.2; ctx.strokeStyle = color; ctx.beginPath(); ctx.ellipse(0.57, 0.58, 0.32, 0.3, 0, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath(); ctx.ellipse(0.52, 0.88, kind === "goatee6" || kind === "goatee15" || kind === "fullgoatee2" ? 0.34 : 0.24, 0.17, 0.12, 0, Math.PI * 2); ctx.fill();
  if (kind === "goatee-thin-stache" || kind === "goatee4") { ctx.lineWidth = 0.13; ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(0.3, 0.36); ctx.quadraticCurveTo(0.62, 0.24, 0.94, 0.36); ctx.stroke(); }
}

function face(ctx: Ctx, look: Look) {
  const eyes = [[0.3, -0.08], [0.78, -0.08]] as const, dark = "#22160f";
  ctx.lineWidth = 0.12; ctx.strokeStyle = dark;
  for (const [x, y] of eyes) {
    if (look.mood === "hurt") { ctx.beginPath(); ctx.moveTo(x - 0.13, y - 0.13); ctx.lineTo(x + 0.13, y + 0.13); ctx.moveTo(x + 0.13, y - 0.13); ctx.lineTo(x - 0.13, y + 0.13); ctx.stroke(); }
    else if (look.mood === "happy") { ctx.beginPath(); ctx.arc(x, y + 0.05, 0.14, Math.PI, 0); ctx.stroke(); }
    else dot(ctx, x, y, 0.12, dark);
  }
  if (look.mood === "sad") { ctx.beginPath(); ctx.moveTo(0.14, -0.3); ctx.lineTo(0.42, -0.42); ctx.moveTo(0.98, -0.3); ctx.lineTo(0.7, -0.42); ctx.stroke(); }
  dot(ctx, 1, 0.16, 0.17, shade(look.skin, 0.9));
  if (look.beard) beard(ctx, look.beard, look.hair ? shade(look.hair, 0.85) : "#5b4636");
  ctx.lineWidth = 0.11; ctx.strokeStyle = "#6d2b20";
  ctx.beginPath();
  if (look.mood === "happy") { ctx.fillStyle = "#6d1f1a"; ctx.arc(0.55, 0.42, 0.27, 0, Math.PI); ctx.closePath(); ctx.fill(); }
  else if (look.mood === "hurt") { ctx.arc(0.56, 0.54, 0.13, 0, Math.PI * 2); ctx.stroke(); }
  else if (look.mood === "sad") { ctx.arc(0.56, 0.68, 0.2, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
  else { ctx.moveTo(0.38, 0.54); ctx.lineTo(0.76, 0.5); ctx.stroke(); }
  if (look.glasses) { ctx.lineWidth = 0.09; ctx.strokeStyle = "#15181d"; for (const [x, y] of eyes) { ctx.beginPath(); ctx.arc(x, y, 0.23, 0, Math.PI * 2); ctx.fillStyle = "rgba(210,235,255,0.35)"; ctx.fill(); ctx.stroke(); } ctx.beginPath(); ctx.moveTo(0.07, -0.1); ctx.lineTo(-0.3, -0.04); ctx.stroke(); }
}

/** Čepice s bambulí; `flap` ji nechá plápolat za hráčem. */
export function santaHat(ctx: Ctx, x: number, y: number, r: number, flap = 0) {
  const tip: [number, number] = [x - r * (1.25 + flap * 0.5), y - r * (0.75 - flap * 0.45)];
  ctx.fillStyle = "#D7263D"; ctx.strokeStyle = "rgba(70,8,16,0.55)"; ctx.lineWidth = r * 0.1;
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.quadraticCurveTo(x + r * 0.7, y - r * 1.75, x - r * 0.35, y - r * 1.5); ctx.quadraticCurveTo(x - r * 1.05, y - r * 1.3, ...tip); ctx.quadraticCurveTo(x - r * 0.75, y - r * 0.7, x - r, y); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.roundRect(x - r * 1.14, y - r * 0.32, r * 2.28, r * 0.58, r * 0.29); ctx.fill();
  dot(ctx, ...tip, r * 0.34, "#fff");
}

function head(ctx: Ctx, body: Body, look: Look, detailed: boolean, flap: number) {
  ctx.scale(body.head, body.head);
  const cut = look.hair ? HAIRCUTS[look.hairStyle ?? ""] : null;
  ctx.fillStyle = look.skin; ctx.strokeStyle = INK; ctx.lineWidth = 0.17;
  ctx.beginPath(); ctx.ellipse(0, 0, 0.98, 1.06, 0, 0, Math.PI * 2);
  if (body.heavy > 0.45) ctx.ellipse(0.12, 0.5, 0.98, 0.66, 0, 0, Math.PI * 2);
  ctx.stroke(); ctx.fill();
  dot(ctx, 0.62, 0.34, 0.2, `rgba(226,86,70,${0.22 + body.heavy * 0.3})`);
  if (detailed) face(ctx, look); else { dot(ctx, 0.34, -0.06, 0.15, "#22160f"); dot(ctx, 0.8, -0.06, 0.15, "#22160f"); if (look.beard) beard(ctx, look.beard, look.hair ?? "#5b4636"); }
  if (look.hair) { ctx.fillStyle = look.hair; if (cut) cut(ctx); else hairCap(ctx, 1.07, 0.06); }
  else { ctx.fillStyle = "rgba(255,255,255,0.5)"; ctx.beginPath(); ctx.ellipse(-0.1, -0.72, 0.32, 0.14, -0.2, 0, Math.PI * 2); ctx.fill(); }
  dot(ctx, -0.36, 0.14, 0.21, shade(look.skin, 0.93));
  if (look.santa) santaHat(ctx, 0.02, -0.5, 1.12, flap);
}

/** Postava s nohama na zemi v bodě `x`, `y`. `facing` −1 až 1 dovolí plynulou otočku, `detailed` kreslí i obličej. */
export function drawFigure(ctx: Ctx, x: number, y: number, scale: number, facing: number, look: Look, body: Body, f: Frame, detailed: boolean): void {
  const turn = Math.sign(facing || 1) * Math.max(0.3, Math.abs(facing)), wide = body.waist + body.belly * 0.4 + 0.7, flat = Math.max(f.lie, Math.abs(Math.sin(f.tilt)));
  ctx.fillStyle = "rgba(20,12,4,0.3)";
  ctx.beginPath(); ctx.ellipse(x, y + 0.15, (wide + flat * 3.4) * scale, (0.95 + flat * 0.25) * scale, 0, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.translate(x, y - (hipHeight(f, body) + f.hop + 0.3) * scale);
  ctx.scale(scale * turn, scale);
  ctx.rotate(f.tilt);
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const reach = body.shoulders * 0.72, shoulderY = -body.torso * 0.85;
  const inTorso = (paint: () => void) => { ctx.save(); ctx.rotate(f.lean); paint(); ctx.restore(); };
  inTorso(() => arm(ctx, body, reach, shoulderY, f.armFar, f.elbowFar, look, true));
  leg(ctx, body, body.waist * 0.36, f.hipFar, f.kneeFar, look, true);
  ctx.fillStyle = look.shorts; ctx.strokeStyle = INK; ctx.lineWidth = 0.24;
  ctx.beginPath(); ctx.roundRect(-body.waist * 0.98, -0.75, body.waist * 1.98 + body.belly * 0.3, 1.75, 0.6); ctx.stroke(); ctx.fill();
  leg(ctx, body, -body.waist * 0.34, f.hipNear, f.kneeNear, look, false);
  inTorso(() => {
    stroke(ctx, [[0.05, -body.torso + 0.4], [0.12, -body.torso - 0.5]], 1.15 * body.limb, shade(look.skin, 0.88));
    trunk(ctx, body, f, look);
    ctx.save(); ctx.translate(0.14, -body.torso - 0.05); ctx.rotate(f.nod); ctx.translate(0.06, -body.head * 0.86); ctx.scale((f.look < 0 ? -1 : 1) * Math.max(0.4, Math.abs(f.look)), 1); head(ctx, body, look, detailed, f.flap); ctx.restore();
    arm(ctx, body, -reach, shoulderY, f.armNear, f.elbowNear, look, false);
  });
  ctx.restore();
}
