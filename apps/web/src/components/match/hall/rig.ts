/** Kostra v prostoru: osy natočeného těla, promítnutí na obrázek a ohnutí ruky nebo nohy k danému bodu. */
import type { Body } from "./body";
import type { Frame } from "./frame";
import { clamp, DEPTH, lerp } from "./math";
import { shown } from "./turn";

/** Doprava, k divákovi, nahoru. */
export type Vec3 = readonly [number, number, number];
/** Bod na obrázku: doprava a dolů. */
export type Vec = readonly [number, number];
/** Kam míří předek těla, jeho pravý bok a hlava. */
export interface Axes { ahead: Vec3; right: Vec3; up: Vec3 }

/** Směr k očím diváka: kouká zepředu a trochu shora. */
const EYE = 1 / Math.hypot(1, DEPTH);
/** Jak blízko k divákovi bod je; podle toho se pozná, co se kreslí dřív. */
export const nearness = (p: Vec3) => (p[1] + p[2] * DEPTH) * EYE;
export const project = (p: Vec3): Vec => [p[0], p[1] * DEPTH - p[2]];
export const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const toward = (a: Vec3, b: Vec3, s: number): Vec3 => [lerp(a[0], b[0], s), lerp(a[1], b[1], s), lerp(a[2], b[2], s)];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Tělo natočené o `yaw`, předkloněné o `tilt` a nakloněné k pravému boku o `roll`. */
export function axesOf(yaw: number, tilt: number, roll: number): Axes {
  const c = Math.cos(yaw), s = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt), cr = Math.cos(roll), sr = Math.sin(roll);
  const place = (ahead: number, side: number, up: number): Vec3 => {
    const f = ahead * ct + up * st, u = up * ct - ahead * st, r = side * cr + u * sr;
    return [f * c - r * s, f * s + r * c, u * cr - side * sr];
  };
  return { ahead: place(1, 0, 0), right: place(0, 1, 0), up: place(0, 0, 1) };
}
/** Bod zadaný vůči tělu: dopředu, k pravému boku a k hlavě. */
export const within = ({ ahead, right, up }: Axes, f: number, r: number, u: number): Vec3 => [0, 1, 2].map((i) => ahead[i] * f + right[i] * r + up[i] * u) as unknown as Vec3;
/** Z jaké strany je tělo vidět: stejné úhly jako natočení, π/2 = zepředu. Platí i vleže a v letu. */
export const viewOf = ({ ahead, right }: Axes) => Math.atan2(nearness(ahead), nearness(right));

/** Směr končetiny: `swing` od svislice dopředu, `open` od těla do strany (`side` 1 = pravá). */
export const limb = (axes: Axes, swing: number, open: number, side: number): Vec3 => within(axes, Math.sin(swing) * Math.cos(open), Math.sin(open) * side, -Math.cos(swing) * Math.cos(open));

/** Loket nebo koleno mezi dvěma body: obě kosti mají délku `half` a ohnou se směrem `bend`. Kam nedosáhne, tam jen míří. */
export function reachTo(root: Vec3, target: Vec3, half: number, bend: Vec3): { mid: Vec3; end: Vec3 } {
  const way = add(target, root, -1), far = Math.hypot(...way) || 0.001, d = Math.min(far, half * 1.992), dir = way.map((v) => v / far) as unknown as Vec3;
  const off = add(bend, dir, -dot(bend, dir)), size = Math.max(0.05, Math.hypot(...off)), out = Math.sqrt(Math.max(0, half * half - (d / 2) ** 2)) / size;
  return { mid: add(add(root, dir, d / 2), off, out), end: add(root, dir, d) };
}

// ─── Trup a ruce ────────────────────────────────────────────────────────────

/** Nakolik se které části vytáčejí k divákovi. */
export const OPEN = { chest: 1, arms: 0.5, legs: 0.42 } as const;
/** Kde na trupu začíná rameno (násobky délky trupu a šířky ramen). */
const SHOULDER = { up: 0.85, out: 0.98 } as const;

export interface Arm { shoulder: Vec3; elbow: Vec3; hand: Vec3 }
/** Čeho se hráč drží rukama, měřeno od kyčlí. `near` a `far` je síla úchopu 0 až 1. */
export interface Hold { at: Vec3; near: number; far: number; /** Jak daleko od středu věci každá ruka je. */ apart: number }
export interface Upper { chest: Axes; near: Arm; far: Arm }

const facing = (f: Frame, yaw: number, share: number) => shown(yaw + f.spin, share * f.cheat);
/** Osy hrudníku. */
export const chestOf = (f: Frame, yaw: number): Axes => axesOf(facing(f, yaw, OPEN.chest) + f.twist, f.tilt + f.lean, f.roll);
/** Osy pánve; `tilt` se dá vynechat pro to, co se nepředklání. */
export const pelvisOf = (f: Frame, yaw: number, tilt = f.tilt): Axes => axesOf(facing(f, yaw, OPEN.legs), tilt, f.roll);

/** Hrudník a ruce v prostoru, měřeno od kyčlí. */
export function upperOf(f: Frame, body: Body, yaw: number, hold: Hold | null): Upper {
  const chest = chestOf(f, yaw), swinging = axesOf(facing(f, yaw, OPEN.arms) + f.twist, f.tilt + f.lean, f.roll), half = body.torso * 0.4;
  const arm = (side: 1 | -1, swing: number, bend: number, open: number, firm: number): Arm => {
    const shoulder = within(chest, 0, side * body.shoulders * SHOULDER.out, body.torso * SHOULDER.up);
    // Ohnutá ruka jde předloktím k tělu, natažená od něj.
    const elbow = add(shoulder, limb(swinging, swing, open, side), half), hand = add(elbow, limb(swinging, swing + bend, open * (1 - 2 * Math.abs(bend)), side), half);
    if (!hold || firm <= 0) return { shoulder, elbow, hand };
    const outward = add(within(chest, -0.5, side * 0.75, 0), [0, 0, -0.6]), held = reachTo(shoulder, add(hold.at, chest.right, side * hold.apart), half, outward), s = clamp(firm, 0, 1);
    return { shoulder, elbow: toward(elbow, held.mid, s), hand: toward(hand, held.end, s) };
  };
  return { chest, near: arm(1, f.armNear, f.elbowNear, f.openNear, hold?.near ?? 0), far: arm(-1, f.armFar, f.elbowFar, f.openFar, hold?.far ?? 0) };
}
