/** Geometrie nohou: z úhlů v póze, nebo z místa, kde noha opravdu stojí. Body jsou od kyčlí, `x` doprava a `y` dolů. */
import type { Body } from "./body";
import type { Foot, Step } from "./footwork";
import { hipHeight, type Frame } from "./frame";
import { clamp, lerp, type Point } from "./math";
import { DEPTH } from "./stage";

type Vec = readonly [number, number];
/** `pitch` je sklon boty: kladný špičkou dolů. */
export interface Leg { hip: Vec; knee: Vec; ankle: Vec; pitch: number }
/** `height` je výška kyčlí nad palubovkou. */
export interface Legs { near: Leg; far: Leg; height: number }

/** Kde na pánvi noha začíná (násobky pasu). */
const HIPS = { near: -0.34, far: 0.36 } as const;
/** Od kotníku ke špičce, přes kterou se noha odvaluje. */
const SOLE = 0.9;
const smooth = (u: number) => { const s = clamp(u, 0, 1); return s * s * (3 - 2 * s); };

/** Nohy podle úhlů z pózy. `turn` je natočení postavy, −1 doleva až 1 doprava. */
export function bentLegs(f: Frame, body: Body, turn: number): Legs {
  const half = body.leg / 2, sin = Math.sin(f.tilt), cos = Math.cos(f.tilt), place = (x: number, y: number): Vec => [(x * cos - y * sin) * turn, x * sin + y * cos];
  const leg = (root: number, hip: number, knee: number): Leg => {
    const x = body.waist * root, kx = x + Math.sin(hip) * half, ky = Math.cos(hip) * half;
    return { hip: place(x, 0), knee: place(kx, ky), ankle: place(kx + Math.sin(hip + knee) * half, ky + Math.cos(hip + knee) * half), pitch: f.tilt - (hip + knee) * 0.75 };
  };
  return { near: leg(HIPS.near, f.hipNear, f.kneeNear), far: leg(HIPS.far, f.hipFar, f.kneeFar), height: hipHeight(f, body) + f.hop };
}

/** O kolik se kotník nadzvedne, když se noha před odrazem odvaluje přes špičku. */
const rollOf = (foot: Foot, stride: number) => (foot.stance === null ? 0 : 0.8 * stride * smooth((foot.stance - 0.5) / 0.5));

/**
 * Nohy, které stojí tam, kde opravdu došláply. `hips` je výška, ve které by hráč kyčle nesl; když na stojnou nohu
 * nedosáhne, sníží je. Koleno míří tam, kam hráč kouká, při otočce tedy projde přes diváka.
 */
export function plantedLegs(step: Step, at: Point, scale: number, face: number, body: Body, hips: number, hop: number, stride = 1): Legs {
  const half = body.leg / 2, reach = body.leg * 0.992, toward = Math.sqrt(Math.max(0, 1 - face * face));
  const feet = (["near", "far"] as const).map((side) => {
    const foot = step[side], roll = rollOf(foot, stride), root = body.waist * HIPS[side] * face;
    return { foot, roll, root, x: (foot.x - at.x) / scale - root + SOLE * (1 - Math.cos(roll)) * face, z: (foot.y - at.y) / scale / DEPTH, up: foot.height / scale + SOLE * Math.sin(roll) };
  });
  const standing = feet.filter((x) => x.foot.stance !== null);
  const height = Math.max(body.leg * 0.55, Math.min(hips, ...standing.map(({ x, z, up }) => Math.sqrt(Math.max(0, reach * reach - x * x - z * z)) + up)));
  const [near, far] = feet.map(({ foot, roll, root, x, z, up }): Leg => {
    // Ve výskoku se nohy zvednou s tělem a trochu se pokrčí.
    const down = Math.max(body.leg * 0.12, height - up - hop * 0.25), far3 = Math.hypot(x, down, z), fit = Math.min(1, reach / far3), a = [x * fit, down * fit, z * fit], d = far3 * fit;
    const along = (a[0] * face + a[2] * toward) / d, bend = [face - (a[0] / d) * along, -(a[1] / d) * along, toward - (a[2] / d) * along], size = Math.max(0.05, Math.hypot(...bend)), out = Math.sqrt(Math.max(0, half * half - (d / 2) ** 2)) / size;
    const show = (p: readonly number[]): Vec => [root + p[0], p[1] + p[2] * DEPTH], knee = show([0, 1, 2].map((i) => a[i] / 2 + bend[i] * out)), ankle = show(a);
    // Bota drží kolmo k holeni; po došlapu se položí na zem a před odrazem se zvedne na špičku.
    const shin = Math.atan2((ankle[0] - knee[0]) * (face < 0 ? -1 : 1), Math.max(0.2, ankle[1] - knee[1])), loose = clamp(-shin * 0.75, -0.5, 1.1);
    const pitch = foot.stance !== null ? roll + Math.min(0, loose) * (1 - smooth(foot.stance / 0.2)) * stride : lerp(0.8 * stride, loose, smooth((foot.swing ?? 1) / 0.25));
    return { hip: [root, 0], knee, ankle, pitch };
  });
  return { near, far, height: height + hop };
}

const between = (a: Vec, b: Vec, s: number): Vec => [lerp(a[0], b[0], s), lerp(a[1], b[1], s)];
const mix = (a: Leg, b: Leg, s: number): Leg => (s <= 0 ? a : s >= 1 ? b : { hip: between(a.hip, b.hip, s), knee: between(a.knee, b.knee, s), ankle: between(a.ankle, b.ankle, s), pitch: lerp(a.pitch, b.pitch, s) });
/** Přechod mezi pózou a stojícíma nohama, pro každou nohu zvlášť: při kopu jedna švihá a druhá drží. */
export const mixLegs = (posed: Legs, planted: Legs, near: number, far: number): Legs => ({ near: mix(posed.near, planted.near, near), far: mix(posed.far, planted.far, far), height: lerp(posed.height, planted.height, Math.max(near, far)) });
