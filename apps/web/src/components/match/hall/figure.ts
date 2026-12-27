/**
 * Kreslená postava hráče: tělo podle jeho míry, klouby z `frame.ts`, hlava s účesem, vousy a brýlemi z portrétu.
 * Trup je válec a hlava koule. Co na nich je (vzor dresu, oči, uši), má svůj úhel dokola a při otočce po nich přejede.
 */
import type { Body } from "./body";
import type { Frame } from "./frame";
import type { Leg, Legs } from "./legs";
import { clamp, lerp } from "./math";
import { add, nearness, project, upperOf, viewOf, within, type Arm, type Hold, type Vec } from "./rig";

export type Ctx = CanvasRenderingContext2D;
export type Mood = "calm" | "happy" | "sad" | "hurt";
export interface Look {
  shirt: string; secondary: string; pattern: string; shorts: string; socks: string; shoes: string;
  skin: string; hair: string | null; hairStyle?: string; beard?: string; glasses?: boolean;
  /** Dlouhé rukávy a rukavice. */
  keeper: boolean; santa: boolean; mood: Mood;
  /** Dres má přetažený přes hlavu a jde naslepo. */
  hood?: boolean;
}

const INK = "rgba(30,18,10,0.6)", FAR = 0.8;
const RIGHT = Math.PI / 2;

const rgb = (hex: string) => { const h = hex.replace("#", ""), f = h.length === 3 ? [...h].map((c) => c + c).join("") : h; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0); };
export const colorGap = (a: string, b: string) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const shades = new Map<string, string>();
/** Tmavší odstín pro ruku a nohu na odvrácené straně. */
function shade(color: string, by: number): string {
  if (by > 0.99) return color;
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

/** Jak tmavá je končetina, která je o `behind` dál od diváka než tělo. Po stupních, ať se odstíny neopakovaně nepočítají. */
const toneAt = (behind: number) => { const by = 1 - (1 - FAR) * clamp(behind / 1.6 + 0.5, 0, 1); return Math.round(by * 25) / 25; };

/** Noha se kreslí v obrazových souřadnicích, ne v natočené postavě: chodidlo tak zůstane tam, kde stojí. */
function leg(ctx: Ctx, body: Body, { hip: top, knee: mid, ankle: end, toe }: Leg, look: Look, by: number) {
  const width = 1.28 * body.limb, tone = (c: string) => shade(c, by), length = Math.hypot(...toe);
  stroke(ctx, [top, mid, end], width + 0.5, INK);
  stroke(ctx, [top, mid, end], width, tone(look.skin));
  stroke(ctx, [between(mid, end, 0.5), end], width * 1.08, tone(look.socks));
  stroke(ctx, [top, between(top, mid, 0.5)], width * 1.62, tone(look.shorts));
  // Bota mířící k divákovi nebo od něj je na obrázku kratší.
  ctx.save(); ctx.translate(end[0] + toe[0] * 0.5, end[1] + toe[1] * 0.5 + 0.05); ctx.rotate(Math.atan2(toe[1], toe[0]));
  ctx.fillStyle = tone(look.shoes); ctx.strokeStyle = INK; ctx.lineWidth = 0.2;
  ctx.beginPath(); ctx.ellipse(0, 0, 0.62 + 0.58 * length, 0.64, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.restore();
}

function arm(ctx: Ctx, body: Body, { shoulder, elbow, hand }: Arm, look: Look, by: number) {
  const width = 1.02 * body.limb, tone = (c: string) => shade(c, by), sleeve = tone(look.pattern === "sleeves" ? look.secondary : look.shirt), top = project(shoulder), mid = project(elbow), end = project(hand);
  stroke(ctx, [top, mid, end], width + 0.45, INK);
  stroke(ctx, [top, mid, end], width, look.keeper ? sleeve : tone(look.skin));
  stroke(ctx, [top, between(top, mid, 0.72)], width * 1.42, sleeve);
  if (look.keeper) { dot(ctx, end[0], end[1], 1.12, INK); dot(ctx, end[0], end[1], 0.94, tone("#ffffff")); }
  else dot(ctx, end[0], end[1], width * 0.6, tone(look.skin));
}

// ─── Trup: kreslí se od kyčlí nahoru, `turn` říká, odkud je vidět (0 z pravého boku, π/2 zepředu) ───

/** Obrys trupu při pohledu `turn`. Z boku je užší než zepředu, břicho přečnívá dopředu a visí přes trenky. */
interface Outline { shoulders: number; waist: number; belly: number; /** Na kterou stranu obrázku míří předek. */ way: 1 | -1 }
function outlineOf(body: Body, belly: number, turn: number): Outline {
  const side = Math.abs(Math.cos(turn)), front = Math.abs(Math.sin(turn));
  return { shoulders: Math.hypot(body.shoulders * 1.1 * front, body.shoulders * 0.84 * side), waist: Math.hypot(body.waist * 1.06 * front, body.waist * 0.93 * side) + belly * 0.2 * front, belly: belly * Math.min(1, side * 1.45), way: Math.cos(turn) < 0 ? -1 : 1 };
}
function torsoPath(ctx: Ctx, t: number, { shoulders: s, waist: w, belly, way }: Outline, sway: number, hem: number) {
  const sag = sway * 0.22 * Math.min(1, belly);
  ctx.save(); ctx.scale(way, 1);
  ctx.beginPath();
  ctx.moveTo(-w * 0.92, hem);
  ctx.bezierCurveTo(-w * 1.14, -t * 0.3, -s * 1.02, -t * 0.55, -s, -t * 0.78);
  ctx.quadraticCurveTo(-s * 0.94, -t * 1.01, -0.58, -t);
  ctx.lineTo(0.58, -t);
  ctx.quadraticCurveTo(s * 0.94, -t * 1.01, s, -t * 0.78);
  const round = Math.min(1, belly), tip = w * 0.97 + belly * 0.86;
  ctx.bezierCurveTo(lerp(s * 1.02, s + belly * 0.5, round), -t * lerp(0.55, 0.68, round), tip + w * 0.06, -t * lerp(0.36, 0.56, round) + sag, tip, -t * lerp(0.12, 0.26, round) + sag);
  ctx.bezierCurveTo(tip - 0.02, lerp(hem * 0.5, -t * 0.02 + sag, round), lerp(w * 0.95, w * 0.85 + belly * 0.62, round), hem + belly * 0.1, lerp(w * 0.92, w * 0.7 + belly * 0.3, round), hem);
  ctx.closePath();
  ctx.restore();
}

/** Vzor dresu obtočený kolem trupu. `across` převede úhel dokola na místo zleva doprava, `y0` jsou ramena a `y1` lem. */
function shirtPattern(ctx: Ctx, look: Look, turn: number, across: (angle: number) => number, y0: number, y1: number) {
  const h = y1 - y0, down = (v: number) => y0 + h * v, x0 = across(Math.PI), x1 = across(0);
  /** Svislý pruh od úhlu `from` do `to` (0 = střed hrudi, kladné k pravému boku); vidět je jen přivrácená část. */
  const panel = (from: number, to: number, top = y0, bottom = y1) => { for (const lap of [-2 * Math.PI, 0, 2 * Math.PI]) { const a = clamp(turn + from + lap, 0, Math.PI), b = clamp(turn + to + lap, 0, Math.PI); if (b > a) ctx.fillRect(across(b), top, across(a) - across(b), bottom - top); } };
  /** Vodorovný pruh se na bříšku prohne dolů, jako když je tělo kulaté. */
  const hoop = (v: number, size: number) => { const bend = 0.5; ctx.beginPath(); ctx.moveTo(x0, down(v)); ctx.quadraticCurveTo((x0 + x1) / 2, down(v) + bend, x1, down(v)); ctx.lineTo(x1, down(v + size)); ctx.quadraticCurveTo((x0 + x1) / 2, down(v + size) + bend, x0, down(v + size)); ctx.fill(); };
  ctx.fillStyle = look.secondary;
  switch (look.pattern) {
    case "stripes": for (let k = 0; k < 7; k++) { const a = (k * 2 * Math.PI) / 7; panel(a - 0.22, a + 0.22); } break;
    case "pinstripes": for (let k = 0; k < 14; k++) { const a = (k * Math.PI) / 7; panel(a - 0.055, a + 0.055); } break;
    case "hoops": for (const v of [0.14, 0.46, 0.78]) hoop(v, 0.15); break;
    case "halves": panel(-Math.PI, 0); break;
    case "quarters": panel(-Math.PI, 0, y0, down(0.48)); panel(0, Math.PI, down(0.48), y1); break;
    case "chest_band": hoop(0.26, 0.26); break;
    // Šerpa jde z pravého ramene k levému boku a po zádech zpátky.
    case "sash": ctx.lineWidth = h * 0.26; ctx.strokeStyle = look.secondary; for (const way of [1, -1]) { ctx.beginPath(); let drawing = false; for (let i = 0; i <= 12; i++) { const v = i / 12, angle = turn + RIGHT - way * Math.PI * v, seen = Math.sin(angle) > -0.05; if (!seen) { drawing = false; continue; } const x = across(Math.atan2(Math.max(0, Math.sin(angle)), Math.cos(angle))), y = down(0.05 + v * 0.85); if (drawing) ctx.lineTo(x, y); else ctx.moveTo(x, y); drawing = true; } ctx.stroke(); } break;
    case "gradient": ctx.globalAlpha *= 0.6; ctx.fillRect(x0, down(0.55), x1 - x0, h * 0.45); ctx.globalAlpha /= 0.6; break;
  }
}

function trunk(ctx: Ctx, body: Body, f: Frame, look: Look, turn: number) {
  const belly = body.belly * (1 + f.belly * 0.16), bare = belly > 0.9 && Math.min(Math.abs(f.armNear), Math.abs(f.armFar)) > 2, t = body.torso, outline = outlineOf(body, belly, turn), front = Math.sin(turn);
  const edge = Math.max(outline.shoulders, outline.waist) * 1.04, ahead = Math.max(outline.shoulders, outline.waist + outline.belly) * 1.04, right = outline.way > 0 ? ahead : edge, left = outline.way > 0 ? edge : ahead;
  const across = (angle: number) => { const c = Math.cos(angle); return c * (c > 0 ? right : left); };
  if (bare) {
    // Dres se vyhrne a vykoukne pupek.
    torsoPath(ctx, t, outline, f.belly, 0.45); ctx.fillStyle = look.skin; ctx.fill(); ctx.lineWidth = 0.24; ctx.strokeStyle = INK; ctx.stroke();
    if (front > 0.1) dot(ctx, across(turn) * 0.9, -t * 0.12, 0.2, "rgba(90,40,20,0.7)");
  }
  const hem = bare ? -t * 0.24 : 0.45;
  torsoPath(ctx, t, outline, f.belly, hem);
  ctx.save(); ctx.clip();
  const y0 = -t, y1 = 0.6 + belly * 0.12, wide = left + right;
  ctx.fillStyle = look.hood ? look.skin : look.shirt; ctx.fillRect(-left, y0 - 0.2, wide, y1 - y0 + 0.4);
  if (!look.hood) shirtPattern(ctx, look, turn, across, y0, y1);
  // Světlo je pořád na jednom místě v hale, stín se proto s hráčem neotáčí. Díky tomu je tělo kulaté.
  ctx.fillStyle = "rgba(0,0,0,0.09)"; ctx.fillRect(right - wide * 0.34, y0, wide * 0.34, y1 - y0); ctx.fillRect(right - wide * 0.17, y0, wide * 0.17, y1 - y0); ctx.fillRect(-left, y0, wide * 0.09, y1 - y0);
  ctx.fillStyle = "rgba(255,255,255,0.1)"; ctx.fillRect(-left + wide * 0.2, y0, wide * 0.17, y1 - y0);
  if (belly > 0.5) { ctx.fillStyle = "rgba(0,0,0,0.12)"; ctx.beginPath(); ctx.ellipse(across(turn) * 0.55, hem, outline.waist * 0.75 + outline.belly * 0.55, t * 0.13, 0, 0, Math.PI * 2); ctx.fill(); }
  // Výstřih: zepředu véčko, zezadu jen límec.
  ctx.fillStyle = shade(look.skin, 0.88);
  if (front > -0.25) { const x = Math.cos(turn) * 0.62, deep = 0.35 + 0.65 * Math.max(0, front); ctx.beginPath(); ctx.moveTo(x - 0.62, y0 - 0.1); ctx.lineTo(x * 1.35, y0 + deep); ctx.lineTo(x + 0.62, y0 - 0.1); ctx.fill(); }
  ctx.restore();
  torsoPath(ctx, t, outline, f.belly, hem);
  ctx.lineWidth = 0.26; ctx.strokeStyle = INK; ctx.stroke();
}

// ─── Hlava: kreslí se v jednotkách poloměru hlavy, `turn` stejně jako u trupu ────────────

/** Kde na kouli něco je: `x` zleva doprava a `seen` nakolik to míří k divákovi (záporné = je to vzadu). */
type Globe = (angle: number, radius?: number) => { x: number; seen: number };
const globe = (turn: number): Globe => (angle, radius = 1) => ({ x: Math.cos(turn + angle) * radius, seen: Math.sin(turn + angle) });
const polygon = (ctx: Ctx, points: readonly (readonly [number, number])[]) => { ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); };

/** Vlasy přilehlé k hlavě: `size` je poloměr, `nape` jak nízko sahají vzadu. Obličej se kreslí až přes ně. */
function hairCap(ctx: Ctx, size: number, nape: number) {
  const low = Math.asin(clamp(nape / size, -1, 1));
  ctx.beginPath(); ctx.arc(0, -0.05, size, Math.PI - low, 2 * Math.PI + low); ctx.quadraticCurveTo(0, nape + 0.22, -Math.cos(low) * size, nape - 0.05); ctx.fill();
}
interface Haircut { size: number; nape: number; /** Jak vysoko nad očima začínají vlasy. */ line: number; top?: (ctx: Ctx, on: Globe) => void; fringe?: (ctx: Ctx, on: Globe) => void }
/** Ofina z cípů přes čelo, od úhlu `from` do `to`. */
const fringe = (from: number, to: number, low: number) => (ctx: Ctx, on: Globe) => {
  const tips = Array.from({ length: 7 }, (_, i) => { const p = on(lerp(from, to, i / 6), 1.05); return { ...p, y: i % 2 ? low : low - 0.3 }; }).filter((p) => p.seen > -0.1);
  if (tips.length > 1) polygon(ctx, [[tips[0].x, -0.72], ...tips.map((p) => [p.x, p.y] as const), [tips[tips.length - 1].x, -0.72]]);
};
const PLAIN: Haircut = { size: 1.07, nape: 0.24, line: -0.44 };
const HAIRCUTS: Record<string, Haircut> = {
  curly: { size: 1.06, nape: 0.36, line: -0.4, top: (ctx) => { for (let i = 0; i < 9; i++) { const a = Math.PI * (0.96 + i * 0.135); ctx.beginPath(); ctx.arc(Math.cos(a) * 1.02, -0.05 + Math.sin(a) * 1.02, 0.34, 0, Math.PI * 2); ctx.fill(); } } },
  spike4: { size: 1.06, nape: 0.2, line: -0.46, top: (ctx) => polygon(ctx, Array.from({ length: 11 }, (_, i) => { const a = Math.PI * (1.12 + i * 0.076), r = i % 2 ? 1.62 : 0.95; return [Math.cos(a) * r, Math.sin(a) * r] as const; })) },
  // Hřeben jde od čela do týla: z boku je dlouhý, zepředu úzký a vysoký.
  "fauxhawk-fade": { size: 1.03, nape: 0.05, line: -0.5, top: (ctx, on) => { for (const [far, up, r] of [[-0.8, -0.72, 0.36], [-0.45, -1.02, 0.44], [0, -1.16, 0.48], [0.42, -1.14, 0.46], [0.76, -0.94, 0.4]] as const) { ctx.beginPath(); ctx.arc(on(0, far).x, up, r, 0, Math.PI * 2); ctx.fill(); } } },
  "tall-fade": { size: 1.03, nape: 0.05, line: -0.5, top: (ctx, on) => { const lean = on(0, 0.12).x; ctx.beginPath(); ctx.moveTo(-0.95, -0.42); ctx.quadraticCurveTo(-1.02 + lean, -1.18, -0.55 + lean, -1.38); ctx.quadraticCurveTo(lean, -1.52, 0.55 + lean, -1.38); ctx.quadraticCurveTo(1.02 + lean, -1.18, 0.95, -0.42); ctx.closePath(); ctx.fill(); } },
  shaggy1: { size: 1.18, nape: 0.82, line: -0.36, fringe: fringe(-1.1, 1.1, -0.2) },
  emo: { size: 1.13, nape: 0.6, line: -0.4, fringe: fringe(-1.25, 0.7, 0.02) },
};

/** Vousy a pusa jsou uprostřed obličeje: `x` je jejich místo a `w` nakolik je natočení zužuje. */
function beard(ctx: Ctx, kind: string, color: string, x: number, w: number) {
  ctx.fillStyle = color;
  // Plnovous kolem pusy má uprostřed místo na rty.
  if (kind === "fullgoatee2") { ctx.lineWidth = 0.2; ctx.strokeStyle = color; ctx.beginPath(); ctx.ellipse(x, 0.58, 0.32 * w, 0.3, 0, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath(); ctx.ellipse(x * 0.94, 0.88, (kind === "goatee6" || kind === "goatee15" || kind === "fullgoatee2" ? 0.34 : 0.24) * Math.max(0.6, w), 0.17, 0, 0, Math.PI * 2); ctx.fill();
  if (kind === "goatee-thin-stache" || kind === "goatee4") { ctx.lineWidth = 0.13; ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(x - 0.32 * w, 0.37); ctx.quadraticCurveTo(x, 0.24, x + 0.32 * w, 0.37); ctx.stroke(); }
}

/** Oči od středu obličeje a ucho na boku hlavy. */
const EYE = 0.42, EAR = 1.68;
function face(ctx: Ctx, look: Look, on: Globe, detailed: boolean) {
  const middle = on(0), w = clamp(middle.seen / 0.76, 0.35, 1.2), x = middle.x * 0.88, dark = "#22160f";
  for (const side of [1, -1]) { const cheek = on(side * 0.8, 0.86); if (cheek.seen > 0.2) { ctx.fillStyle = "rgba(226,86,70,0.26)"; ctx.beginPath(); ctx.ellipse(cheek.x, 0.34, 0.2 * cheek.seen, 0.2, 0, 0, Math.PI * 2); ctx.fill(); } }
  const eyes = [1, -1].map((side) => ({ side, ...on(side * EYE) })).filter((e) => e.seen > 0.12), hair = look.hair ? shade(look.hair, 0.85) : "#5b4636";
  ctx.lineWidth = 0.12; ctx.strokeStyle = dark;
  for (const { x: ex, seen, side } of eyes) {
    const y = -0.08, wide = clamp(0.35 + seen, 0.5, 1);
    if (!detailed) { dot(ctx, ex, y, 0.15, dark); continue; }
    if (look.mood === "hurt") { ctx.beginPath(); ctx.moveTo(ex - 0.13 * wide, y - 0.13); ctx.lineTo(ex + 0.13 * wide, y + 0.13); ctx.moveTo(ex + 0.13 * wide, y - 0.13); ctx.lineTo(ex - 0.13 * wide, y + 0.13); ctx.stroke(); }
    else if (look.mood === "happy") { ctx.beginPath(); ctx.ellipse(ex, y + 0.05, 0.14 * wide, 0.14, 0, Math.PI, 0); ctx.stroke(); }
    else { ctx.fillStyle = dark; ctx.beginPath(); ctx.ellipse(ex, y, 0.12 * wide, 0.13, 0, 0, Math.PI * 2); ctx.fill(); }
    if (look.mood === "sad") { const out = on(side * (EYE + 0.2)).x, into = on(side * (EYE - 0.14)).x; ctx.beginPath(); ctx.moveTo(out, -0.28); ctx.lineTo(into, -0.42); ctx.stroke(); }
  }
  if (middle.seen > 0.02) {
    if (look.beard) beard(ctx, look.beard, detailed ? hair : look.hair ?? "#5b4636", x, w);
    if (detailed) {
      ctx.lineWidth = 0.11; ctx.strokeStyle = "#6d2b20"; ctx.beginPath();
      if (look.mood === "happy") { ctx.fillStyle = "#6d1f1a"; ctx.ellipse(x, 0.42, 0.27 * w, 0.27, 0, 0, Math.PI); ctx.closePath(); ctx.fill(); }
      else if (look.mood === "hurt") { ctx.ellipse(x, 0.54, 0.13 * w, 0.13, 0, 0, Math.PI * 2); ctx.stroke(); }
      else if (look.mood === "sad") { ctx.ellipse(x, 0.68, 0.2 * w, 0.2, 0, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
      else { ctx.moveTo(x - 0.19 * w, 0.53); ctx.lineTo(x + 0.19 * w, 0.52); ctx.stroke(); }
    }
  }
  // Nos z boku vystupuje z obrysu hlavy, zepředu je uprostřed.
  if (middle.seen > -0.3) dot(ctx, middle.x * 1.05, 0.16, 0.17, shade(look.skin, 0.9));
  if (look.glasses && detailed) {
    ctx.lineWidth = 0.09; ctx.strokeStyle = "#15181d"; ctx.fillStyle = "rgba(210,235,255,0.35)";
    for (const { x: ex, seen, side } of eyes) {
      ctx.beginPath(); ctx.ellipse(ex, -0.08, 0.23 * clamp(0.35 + seen, 0.5, 1), 0.23, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const temple = on(side * EAR), rim = on(side * (EYE + 0.24)); if (temple.seen > -0.15) { ctx.beginPath(); ctx.moveTo(rim.x, -0.1); ctx.lineTo(temple.x, -0.02); ctx.stroke(); }
    }
  }
}

/** Čepice s bambulí; `flap` ji nechá plápolat za hráčem, `way` je kam hráč kouká (1 doprava, −1 doleva, 0 na diváka). */
export function santaHat(ctx: Ctx, x: number, y: number, r: number, flap = 0, way = 1) {
  const tip: [number, number] = [x - way * r * (1.25 + flap * 0.5), y - r * (lerp(1.75, 0.75, Math.abs(way)) - flap * 0.45)];
  ctx.fillStyle = "#D7263D"; ctx.strokeStyle = "rgba(70,8,16,0.55)"; ctx.lineWidth = r * 0.1;
  const at = (dx: number, dy: number): [number, number] => [x + way * r * dx, y - r * dy];
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.quadraticCurveTo(x + r * lerp(0.95, way > 0 ? 0.7 : 1.05, Math.abs(way)), y - r * lerp(1.2, way > 0 ? 1.75 : 1.3, Math.abs(way)), ...at(-0.35, 1.5));
  if (way >= 0) { ctx.quadraticCurveTo(...at(-1.05, 1.3), ...tip); ctx.quadraticCurveTo(x - r * 0.9, y - r * 0.7, x - r, y); }
  else { ctx.quadraticCurveTo(x - r * lerp(0.95, 0.7, -way), y - r * lerp(1.2, 1.75, -way), x - r, y); ctx.lineTo(x + r, y); ctx.quadraticCurveTo(x + r * 0.9, y - r * 0.7, ...tip); ctx.quadraticCurveTo(...at(-1.05, 1.3), ...at(-0.35, 1.5)); }
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.roundRect(x - r * 1.14, y - r * 0.32, r * 2.28, r * 0.58, r * 0.29); ctx.fill();
  dot(ctx, ...tip, r * 0.34, "#fff");
}

function head(ctx: Ctx, body: Body, look: Look, detailed: boolean, flap: number, turn: number) {
  ctx.scale(body.head, body.head);
  if (look.hood) {
    // Místo hlavy pytel z dresu: dole sahá na ramena, nahoře z něj trčí lem.
    ctx.beginPath(); ctx.moveTo(-1.5, 1.5); ctx.quadraticCurveTo(-1.5, -0.6, -0.75, -1.5); ctx.lineTo(-0.95, -2.15); ctx.lineTo(-0.25, -1.75); ctx.lineTo(0.35, -2.25); ctx.lineTo(0.75, -1.5); ctx.quadraticCurveTo(1.5, -0.6, 1.5, 1.5); ctx.closePath();
    ctx.fillStyle = look.shirt; ctx.fill(); ctx.save(); ctx.clip(); ctx.fillStyle = look.secondary; if (look.pattern !== "solid") ctx.fillRect(-2, 0.1, 4, 0.6); ctx.fillStyle = "rgba(0,0,0,0.12)"; ctx.fillRect(0.5, -2.4, 1.4, 4); ctx.restore();
    ctx.lineWidth = 0.17; ctx.strokeStyle = INK; ctx.stroke(); ctx.beginPath(); ctx.moveTo(-0.6, -1.3); ctx.lineTo(-0.3, -0.4); ctx.moveTo(0.5, -1.35); ctx.lineTo(0.35, -0.6); ctx.stroke();
    return;
  }
  // Obličej zabírá tenhle díl koule; z větší části za obrysem už není vidět.
  const view = turn - 2 * Math.PI * Math.floor((turn + RIGHT) / (2 * Math.PI)), on = globe(view), cut = look.hair ? HAIRCUTS[look.hairStyle ?? ""] ?? PLAIN : null, SPAN = 1.2, c = Math.cos(view);
  ctx.strokeStyle = INK; ctx.lineWidth = 0.17;
  const skull = () => { ctx.beginPath(); ctx.ellipse(0, 0, 0.98, 1.06, 0, 0, Math.PI * 2); if (body.heavy > 0.45) ctx.ellipse(c * 0.12, 0.5, 1, 0.66, 0, 0, Math.PI * 2); };
  skull(); ctx.stroke(); ctx.fillStyle = look.skin; ctx.fill();
  const x0 = Math.cos(Math.min(Math.PI, view + SPAN)), x1 = Math.cos(Math.max(0, view - SPAN)), visible = view + SPAN > 0 && view - SPAN < Math.PI && x1 - x0 > 0.1;
  if (cut) {
    ctx.fillStyle = look.hair!; hairCap(ctx, cut.size, cut.nape); cut.top?.(ctx, on);
    if (visible) {
      const line = cut.line, corner = (x: number) => lerp(0.06, line, clamp((Math.abs(x) - 0.72) / 0.26, 0, 1)), left = x0 < -0.97 ? -1.2 : x0, right = x1 > 0.97 ? 1.2 : x1, middle = (x0 + x1) / 2;
      ctx.save(); skull(); ctx.clip(); ctx.fillStyle = look.skin;
      ctx.beginPath(); ctx.moveTo(left, 1.3); ctx.lineTo(left, corner(x0)); ctx.quadraticCurveTo(lerp(left, middle, 0.25), line, middle, line - 0.06); ctx.quadraticCurveTo(lerp(right, middle, 0.25), line, right, corner(x1)); ctx.lineTo(right, 1.3); ctx.closePath(); ctx.fill();
      ctx.restore();
      if (cut.fringe) { ctx.fillStyle = look.hair!; cut.fringe(ctx, on); }
    }
  } else { ctx.fillStyle = "rgba(255,255,255,0.5)"; ctx.beginPath(); ctx.ellipse(-0.22, -0.72, 0.32, 0.14, -0.2, 0, Math.PI * 2); ctx.fill(); }
  // Stín na straně od světla; obličej je přes něj čitelný.
  if (detailed) { ctx.save(); skull(); ctx.clip(); ctx.fillStyle = "rgba(60,20,0,0.09)"; ctx.fillRect(0.5, -1.2, 0.8, 2.6); ctx.restore(); }
  face(ctx, look, on, detailed);
  for (const side of [1, -1]) { const ear = on(side * EAR, 0.98); if (ear.seen > -0.2) { ctx.fillStyle = shade(look.skin, 0.93); ctx.beginPath(); ctx.ellipse(ear.x, 0.12, 0.13 + 0.09 * Math.max(0, ear.seen), 0.23, 0, 0, Math.PI * 2); ctx.fill(); } }
  if (look.santa) santaHat(ctx, c * 0.02, -0.5, 1.12, flap, clamp(c * 1.55, -1, 1));
}

/** Postava s nohama na zemi v bodě `x`, `y`, natočená o `yaw`. `detailed` kreslí i obličej, `hold` je věc, které se drží rukama, a `item` ji nakreslí. */
export function drawFigure(ctx: Ctx, x: number, y: number, scale: number, yaw: number, look: Look, body: Body, f: Frame, legs: Legs, detailed: boolean, hold: Hold | null = null, item: (() => void) | null = null): void {
  const { chest, near, far } = upperOf(f, body, yaw, hold), { up } = chest, lying = clamp((Math.hypot(up[0], up[1]) - 0.5) * 2, 0, 1), wide = body.waist + body.belly * 0.4 + 0.7, along = project([up[0], up[1], 0]);
  // Stín leží pod tělem a protáhne se tím směrem, kterým se hráč natáhl.
  ctx.fillStyle = "rgba(20,12,4,0.3)";
  ctx.beginPath(); ctx.ellipse(x + along[0] * scale * lying, y + 0.15 + along[1] * scale * lying, (wide + Math.hypot(...along) * lying * 3) * scale, (0.95 + lying * 0.4) * scale, Math.atan(along[1] / (along[0] || 0.01)) * lying, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.translate(x, y - (legs.height + 0.3) * scale);
  ctx.scale(scale, scale);
  ctx.lineCap = "round"; ctx.lineJoin = "round";

  const turn = viewOf(chest), spine: Vec = project(up), lean = Math.atan2(spine[0], -spine[1]), tall = Math.max(0.5, Math.hypot(...spine)), middle = nearness(within(chest, 0, 0, body.torso * 0.7));
  const inTorso = (paint: () => void) => { ctx.save(); ctx.rotate(lean); ctx.scale(1, tall); paint(); ctx.restore(); };
  const arms = [near, far].map((a) => ({ a, front: nearness(add(a.elbow, a.hand)) / 2 - middle }));
  const paintArms = (front: boolean) => { for (const { a, front: by } of arms) if (by > 0 === front) arm(ctx, body, a, look, toneAt(-by)); };
  const paintLegs = () => {
    const [back, fore] = legs.near.depth < legs.far.depth ? [legs.near, legs.far] : [legs.far, legs.near], gap = fore.depth - back.depth;
    leg(ctx, body, back, look, toneAt(gap * 0.5));
    const hips = project([up[0] * 0.75 + (legs.near.hip[0] + legs.far.hip[0]) / 2, up[1] * 0.75, up[2] * 0.75]), half = body.waist * lerp(0.93, 1.04, Math.abs(Math.sin(turn)));
    ctx.save(); ctx.translate(hips[0] * 0.3, hips[1] * 0.3); ctx.rotate(lean); ctx.fillStyle = look.shorts; ctx.strokeStyle = INK; ctx.lineWidth = 0.24;
    ctx.beginPath(); ctx.roundRect(-half - (Math.cos(turn) < 0 ? body.belly * 0.22 : 0), -0.55, half * 2 + body.belly * 0.22 * Math.abs(Math.sign(Math.cos(turn))), 1.7, 0.6); ctx.stroke(); ctx.fill(); ctx.restore();
    leg(ctx, body, fore, look, toneAt(-gap * 0.5 - 0.8));
  };
  const paintHead = () => inTorso(() => {
    const c = Math.cos(turn), s = Math.sin(turn);
    ctx.translate(c * 0.14, -body.torso - 0.05); ctx.scale(1, 1 / tall); ctx.rotate(f.nod * c); ctx.translate(c * 0.06, -body.head * (0.86 - Math.max(0, f.nod) * 0.35 * Math.abs(s)));
    head(ctx, body, look, detailed, f.flap, turn + f.look);
  });
  // Hlavou k divákovi leží jinak než nohama k němu: co je blíž, kreslí se později.
  const headFirst = nearness(up) > -0.3;
  if (headFirst) paintLegs();
  paintArms(false);
  const paintItem = () => { if (!item || !hold) return; ctx.save(); ctx.translate(...project(hold.at)); ctx.scale(1 / scale, 1 / scale); item(); ctx.restore(); }, before = hold !== null && nearness(hold.at) < middle;
  if (before) paintItem();
  if (!headFirst) paintHead();
  inTorso(() => {
    const c = Math.cos(turn);
    stroke(ctx, [[c * 0.05, -body.torso + 0.4], [c * 0.12, -body.torso - 0.5]], 1.15 * body.limb, shade(look.skin, 0.88));
    trunk(ctx, body, f, look, turn);
  });
  if (headFirst) paintHead(); else paintLegs();
  if (!before) paintItem();
  paintArms(true);
  ctx.restore();
}
