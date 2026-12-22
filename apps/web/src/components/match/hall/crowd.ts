/** Kdo je kolem hřiště: diváci, střídačky, rozhodčí a zlatý kapr ve vaně. */
import { CARP_BELLY, CARP_BODY, CARP_COLORS, CARP_FINS } from "./carp-shape";
import { santaHat, type Ctx, type Look } from "./figure";
import { BENCH, COURT, direction, seededRandom, type Side } from "./stage";
import type { HallPerson, HallVenue } from "./types";

export const SKINS = ["#F2CFB6", "#E8BE9C", "#DDB08C"], HAIRS = ["#3A2A20", "#6E4B2F", "#A67C4A", "#2A2523"];
const COATS = ["#2C3B54", "#7C2F3B", "#3D5C46", "#6B7380", "#BD8A33", "#41709F", "#8A6D50", "#5B4B73", "#AE3D3B"];

/** Co má divák v ruce: prskavku pálí po gólu, z hrnku se kouří pořád. */
type Prop = "sparkler" | "mug" | "scarf" | null;
export interface Fan { x: number; y: number; scale: number; width: number; coat: string; skin: string; hair: string; hat: "santa" | "beanie" | null; hatColor: string; scarf: string; prop: Prop; keen: number; side: Side }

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
      const side: Side = x < COURT.midX ? "home" : "away", hat = random(), kid = random() < 0.16, held = random();
      fans.push({
        x, y: y + random() * 0.6, scale: scale * (kid ? 0.72 : 0.92 + random() * 0.14), width: kid ? 0.9 : 0.86 + random() * 0.42, coat: random() < 0.42 ? colors[side] : pick(COATS), skin: pick(SKINS), hair: pick(HAIRS),
        hat: hat < 0.34 ? "santa" : hat < 0.62 ? "beanie" : null, hatColor: random() < 0.5 ? colors[side] : pick(COATS), scarf: colors[side],
        prop: held < 0.24 ? "sparkler" : held < 0.44 ? "mug" : held < 0.62 ? "scarf" : null, keen: random(), side,
      });
    }
    return fans;
  });
}

function sparkler(ctx: Ctx, x: number, y: number, now: number, seed: number) {
  ctx.strokeStyle = "#9aa3ab"; ctx.lineWidth = 0.25; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.3, y - 2.6); ctx.stroke();
  ctx.lineWidth = 0.28;
  for (let i = 0; i < 9; i++) {
    const a = i * 0.7 + Math.floor(now * 18 + seed) * 1.9, r = 0.9 + ((i * 37 + Math.floor(now * 18)) % 5) * 0.42;
    ctx.strokeStyle = i % 3 ? "rgba(255,214,102,0.95)" : "rgba(255,255,255,0.95)";
    ctx.beginPath(); ctx.moveTo(x + 0.3 + Math.cos(a) * 0.4, y - 2.8 + Math.sin(a) * 0.4); ctx.lineTo(x + 0.3 + Math.cos(a) * r, y - 2.8 + Math.sin(a) * r); ctx.stroke();
  }
}

/** `mood` −1 až 1: kladná jásá, záporná se chytá za hlavu. */
export function drawFan(ctx: Ctx, f: Fan, now: number, mood: number) {
  const joy = Math.min(1, Math.max(0, (mood - f.keen * 0.55) * 2.4)), grief = mood < -0.2 && f.keen > 0.35;
  // Když se nic neděje, projde občas tribunou vlna.
  const wave = mood === 0 ? Math.max(0, Math.sin(now * 0.55 - f.x * 0.045) - 0.94) * 14 : 0, up = Math.max(joy, Math.min(1, wave));
  const y = f.y - joy * (1.2 + Math.abs(Math.sin(now * 7 + f.keen * 20)) * 2.2) - Math.min(1, wave) * 1.6;
  ctx.save(); ctx.translate(f.x + Math.sin(now * 0.9 + f.keen * 9) * 0.18, y); ctx.scale(f.scale, f.scale);
  const half = 2.3 * f.width;
  ctx.fillStyle = f.coat; ctx.beginPath(); ctx.roundRect(-half, -6.4, half * 2, 6.4, 1.5); ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,0.13)"; ctx.fillRect(-half, -5.4, half * 0.55, 5.4);
  ctx.lineCap = "round"; ctx.lineWidth = 1.3; ctx.strokeStyle = f.coat;
  const hands = [-1, 1].map((s): [number, number] => up > 0.3 ? [(half + 0.7) * s, -9.4 - Math.sin(now * 9 + f.keen * 8 + s) * 0.7] : grief ? [1.75 * s, -7.4] : f.prop === "mug" && s > 0 ? [half * 0.6, -5.2] : [(half - 0.1) * s, -2.4]);
  hands.forEach(([hx, hy], i) => { ctx.beginPath(); ctx.moveTo((half - 0.4) * (i ? 1 : -1), -5.4); ctx.lineTo(hx, hy); ctx.stroke(); });
  ctx.fillStyle = f.skin; ctx.beginPath(); ctx.arc(0, -8, 1.75, 0, Math.PI * 2); ctx.fill();
  hands.forEach(([hx, hy]) => { ctx.beginPath(); ctx.arc(hx, hy, 0.72, 0, Math.PI * 2); ctx.fill(); });
  ctx.fillStyle = "#2a2018"; for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(0.6 * s, -8, 0.2, 0, Math.PI * 2); ctx.fill(); }
  if (up > 0.3 || grief) { ctx.beginPath(); ctx.arc(0, -7.2, grief ? 0.32 : 0.5, 0, Math.PI * 2); ctx.fill(); }
  if (f.prop === "scarf" || f.prop === "mug") { ctx.fillStyle = f.scarf; ctx.fillRect(-1.6, -6.7, 3.2, 1); ctx.fillStyle = "#fff"; ctx.fillRect(-0.5, -6.7, 1, 1); }
  if (f.hat === "santa") santaHat(ctx, 0, -9, 1.75);
  else if (f.hat === "beanie") { ctx.fillStyle = f.hatColor; ctx.beginPath(); ctx.arc(0, -8.5, 1.9, Math.PI, 0); ctx.fill(); ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(0, -10.6, 0.55, 0, Math.PI * 2); ctx.fill(); }
  else { ctx.fillStyle = f.hair; ctx.beginPath(); ctx.arc(0, -8.4, 1.85, Math.PI * 0.95, Math.PI * 2.05); ctx.fill(); }
  const [hx, hy] = hands[1];
  if (up > 0.3 && f.prop === "scarf") {
    // Šála nad hlavou napjatá mezi rukama.
    const [lx, ly] = hands[0]; ctx.lineWidth = 1.2; ctx.strokeStyle = f.scarf; ctx.beginPath(); ctx.moveTo(lx, ly); ctx.quadraticCurveTo(0, Math.min(ly, hy) - 0.8, hx, hy); ctx.stroke();
    ctx.lineWidth = 0.4; ctx.strokeStyle = "#fff"; ctx.stroke();
  } else if (joy > 0.3 && f.prop === "sparkler") sparkler(ctx, hx, hy, now, f.keen * 10);
  else if (f.prop === "mug" && up <= 0.3 && !grief) {
    ctx.fillStyle = "#C5283D"; ctx.fillRect(hx - 0.3, hy - 0.9, 1.4, 1.5);
    const steam = (now * 0.6 + f.keen * 5) % 1; ctx.fillStyle = `rgba(255,255,255,${0.55 * (1 - steam)})`; ctx.beginPath(); ctx.arc(hx + 0.4 + Math.sin(steam * 6) * 0.3, hy - 1.4 - steam * 2, 0.35 + steam * 0.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

const carp = typeof Path2D === "undefined" ? null : { body: new Path2D(CARP_BODY), belly: new Path2D(CARP_BELLY), fins: CARP_FINS.map((d) => new Path2D(d)) };
/** Zlatý kapr se středem v počátku, `size` = délka zhruba 160 × size. */
export function paintCarp(ctx: Ctx, size: number) {
  if (!carp) return;
  ctx.save(); ctx.scale(size, size); ctx.translate(-80, -45);
  ctx.fillStyle = CARP_COLORS.fin; for (const f of carp.fins) ctx.fill(f);
  ctx.fillStyle = CARP_COLORS.body; ctx.fill(carp.body);
  ctx.fillStyle = CARP_COLORS.belly; ctx.fill(carp.belly);
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(26, 41, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#1c1c1c"; ctx.beginPath(); ctx.arc(25, 41, 3.4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/** Vana se zlatým kaprem pod časomírou. Po gólu vyskočí; `gone` = už ho drží vítěz nad hlavou. */
export function drawTub(ctx: Ctx, now: number, sinceGoal: number, gone: boolean) {
  const x = 80, y = 43.4, jump = sinceGoal < 1.5 ? Math.sin((sinceGoal / 1.5) * Math.PI) : 0;
  ctx.fillStyle = "rgba(20,12,4,0.25)"; ctx.beginPath(); ctx.ellipse(x, y + 0.3, 8, 1, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#DDE5E8"; ctx.beginPath(); ctx.ellipse(x, y - 4, 8, 1.7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#5DA9C9"; ctx.beginPath(); ctx.ellipse(x, y - 4, 7.2, 1.3, 0, 0, Math.PI * 2); ctx.fill();
  if (!gone) {
    ctx.save();
    ctx.translate(x + Math.sin(now * 0.8) * 1.6 * (1 - jump), y - 4.2 - jump * 11);
    ctx.rotate(Math.sin(now * 1.6) * 0.08 + (jump > 0 ? (sinceGoal / 1.5 - 0.5) * 1.5 : 0));
    paintCarp(ctx, 0.075);
    ctx.restore();
  }
  // Přední stěna vany zakryje spodek ryby.
  ctx.fillStyle = "#F4F8F9"; ctx.beginPath(); ctx.moveTo(x - 8, y - 4); ctx.quadraticCurveTo(x - 7.6, y, x - 5, y); ctx.lineTo(x + 5, y); ctx.quadraticCurveTo(x + 7.6, y, x + 8, y - 4); ctx.ellipse(x, y - 4, 8, 1.7, 0, 0, Math.PI); ctx.fill();
  ctx.strokeStyle = "#B8C6CB"; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.ellipse(x, y - 4, 8, 1.7, 0, 0, Math.PI); ctx.stroke();
  if (jump > 0) for (let i = 0; i < 6; i++) { ctx.fillStyle = "rgba(120,190,215,0.85)"; ctx.beginPath(); ctx.arc(x + (i - 2.5) * 2.4, y - 5 - Math.sin(Math.min(1, sinceGoal / 0.8) * Math.PI) * (3 + (i % 3) * 2), 0.45, 0, Math.PI * 2); ctx.fill(); }
}

/** Střídačka v popředí: záda trenéra a náhradníků. Po gólu vyskočí, když trenér mluví, máchá rukama. */
export function drawBench(ctx: Ctx, side: Side, color: string, now: number, shouting: boolean, mood: number) {
  const x = BENCH[side], d = direction(side), seed = side === "home" ? 0 : 1, joy = mood > 0.6;
  [-14, -9, 9, 14].forEach((dx, i) => {
    const hop = joy ? Math.abs(Math.sin(now * 7 + i * 1.3)) * 1.8 : 0, wide = 2.2 + ((i * 7 + seed * 3) % 4) * 0.22;
    ctx.fillStyle = i % 2 ? "#374151" : color; ctx.beginPath(); ctx.roundRect(x + dx - wide, 97.6 - hop, wide * 2, 8, 1.6); ctx.fill();
    if (joy) { ctx.strokeStyle = i % 2 ? "#374151" : color; ctx.lineCap = "round"; ctx.lineWidth = 1.3; for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x + dx + wide * 0.8 * s, 98.6 - hop); ctx.lineTo(x + dx + (wide + 0.9) * s, 94.6 - hop - Math.sin(now * 9 + i + s) * 0.6); ctx.stroke(); } }
    ctx.fillStyle = HAIRS[(i + seed) % HAIRS.length]; ctx.beginPath(); ctx.arc(x + dx, 96.3 - hop + Math.sin(now * 1.1 + i) * 0.2, 1.6, 0, Math.PI * 2); ctx.fill();
  });
  const cx = x - d * 20, busy = shouting || joy, bob = busy ? Math.abs(Math.sin(now * 8)) * 0.7 : 0;
  ctx.strokeStyle = "#1F2937"; ctx.lineCap = "round"; ctx.lineWidth = 1.5;
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + 2 * s, 95.6 - bob); if (busy) ctx.lineTo(cx + 4 * s, 91 - bob - Math.sin(now * 11 + s) * 0.8); else ctx.lineTo(cx + 2.9 * s, 99); ctx.stroke(); }
  ctx.fillStyle = "#1F2937"; ctx.beginPath(); ctx.roundRect(cx - 2.7, 94.4 - bob, 5.4, 9, 1.8); ctx.fill();
  ctx.fillStyle = color; ctx.fillRect(cx - 2.7, 96.6 - bob, 5.4, 1);
  santaHat(ctx, cx, 92.4 - bob, 1.7);
  ctx.fillStyle = HAIRS[(seed + 2) % HAIRS.length]; ctx.beginPath(); ctx.arc(cx, 92.9 - bob, 1.65, 0.1, Math.PI - 0.1); ctx.fill();
}

/** Rozhodčí: černý dres, bříško a vánoční čepice. */
export const REFEREE: HallPerson = { id: "referee", name: "", height: 174, weight: 92, age: 52 };
export const REFEREE_LOOK: Look = { shirt: "#23262B", secondary: "#FACC15", pattern: "chest_band", shorts: "#15171A", socks: "#15171A", shoes: "#F2F2F2", skin: "#E8BE9C", hair: "#8e8e8e", beard: "goatee-thin-stache", keeper: false, santa: true, mood: "calm" };
