/** Geometrie nohou: z úhlů v póze, nebo z místa, kde noha opravdu stojí. Body jsou od kyčlí, `x` doprava a `y` dolů. */
import type { Body } from "./body";
import type { Foot, Step } from "./footwork";
import { hipHeight, type Frame } from "./frame";
import { clamp, DEPTH, lerp, type Point } from "./math";
import { add, axesOf, limb, nearness, OPEN, pelvisOf, project, reachTo, within, type Vec, type Vec3 } from "./rig";
import { shown } from "./turn";

/** `toe` je směr boty od kotníku ke špičce, `depth` jak blízko k divákovi noha je. */
export interface Leg { hip: Vec; knee: Vec; ankle: Vec; toe: Vec; depth: number }
/** `height` je výška kyčlí nad palubovkou. */
export interface Legs { near: Leg; far: Leg; height: number }

/** Jak daleko od středu pánve noha začíná (násobky pasu). `near` je pravá noha. */
const HIP = 0.42, SIDE = { near: 1, far: -1 } as const;
/** Od kotníku ke špičce, přes kterou se noha odvaluje. */
const SOLE = 0.9;
const smooth = (u: number) => { const s = clamp(u, 0, 1); return s * s * (3 - 2 * s); };
const finish = (hip: Vec3, knee: Vec3, ankle: Vec3, toe: Vec3): Leg => ({ hip: project(hip), knee: project(knee), ankle: project(ankle), toe: project(toe), depth: nearness(hip) + nearness(knee) + nearness(ankle) * 0.5 });

/** Nohy podle úhlů z pózy. */
export function bentLegs(f: Frame, body: Body, yaw: number): Legs {
  const half = body.leg / 2, pelvis = pelvisOf(f, yaw), level = pelvisOf(f, yaw, 0);
  const leg = (side: 1 | -1, hip: number, knee: number, splay: number): Leg => {
    const root = within(pelvis, 0, side * body.waist * HIP, 0), mid = add(root, limb(pelvis, hip, splay, side), half), end = add(mid, limb(pelvis, hip + knee, splay, side), half), pitch = f.tilt - (hip + knee) * 0.75;
    return finish(root, mid, end, within(level, Math.cos(pitch), 0, -Math.sin(pitch)));
  };
  return { near: leg(SIDE.near, f.hipNear, f.kneeNear, f.splayNear), far: leg(SIDE.far, f.hipFar, f.kneeFar, f.splayFar), height: hipHeight(f, body) + f.hop };
}

/** O kolik se kotník nadzvedne, když se noha před odrazem odvaluje přes špičku. */
const rollOf = (foot: Foot, stride: number) => (foot.stance === null ? 0 : 0.8 * stride * smooth((foot.stance - 0.5) / 0.5));

/**
 * Nohy, které stojí tam, kde opravdu došláply. `hips` je výška, ve které by hráč kyčle nesl; když na stojnou nohu
 * nedosáhne, sníží je. Koleno míří tam, kam hráč kouká, při otočce tedy projde přes diváka.
 */
export function plantedLegs(step: Step, at: Point, scale: number, yaw: number, body: Body, hips: number, hop: number, stride = 1): Legs {
  const half = body.leg / 2, reach = body.leg * 0.992, pelvis = axesOf(shown(yaw, OPEN.legs), 0, 0), { ahead } = pelvis;
  const feet = (["near", "far"] as const).map((side) => {
    const foot = step[side], roll = rollOf(foot, stride), root = within(pelvis, 0, SIDE[side] * body.waist * HIP, 0), over = SOLE * (1 - Math.cos(roll));
    return { foot, roll, root, x: (foot.x - at.x) / scale - root[0] + over * ahead[0], z: (foot.y - at.y) / scale / DEPTH - root[1] + over * ahead[1], up: foot.height / scale + SOLE * Math.sin(roll) };
  });
  const standing = feet.filter((x) => x.foot.stance !== null);
  const height = Math.max(body.leg * 0.55, Math.min(hips, ...standing.map(({ x, z, up }) => Math.sqrt(Math.max(0, reach * reach - x * x - z * z)) + up)));
  const [near, far] = feet.map(({ foot, roll, root, x, z, up }): Leg => {
    // Ve výskoku se nohy zvednou s tělem a trochu se pokrčí.
    const down = Math.max(body.leg * 0.12, height - up - hop * 0.25), { mid, end } = reachTo(root, add(root, [x, z, -down]), half, ahead);
    // Bota drží kolmo k holeni; po došlapu se položí na zem a před odrazem se zvedne na špičku.
    const shin = Math.atan2((end[0] - mid[0]) * ahead[0] + (end[1] - mid[1]) * ahead[1], Math.max(0.2, mid[2] - end[2])), loose = clamp(-shin * 0.75, -0.5, 1.1);
    const pitch = foot.stance !== null ? roll + Math.min(0, loose) * (1 - smooth(foot.stance / 0.2)) * stride : lerp(0.8 * stride, loose, smooth((foot.swing ?? 1) / 0.25));
    return finish(root, mid, end, within(pelvis, Math.cos(pitch), 0, -Math.sin(pitch)));
  });
  return { near, far, height: height + hop };
}

const between = (a: Vec, b: Vec, s: number): Vec => [lerp(a[0], b[0], s), lerp(a[1], b[1], s)];
const mix = (a: Leg, b: Leg, s: number): Leg => (s <= 0 ? a : s >= 1 ? b : { hip: between(a.hip, b.hip, s), knee: between(a.knee, b.knee, s), ankle: between(a.ankle, b.ankle, s), toe: between(a.toe, b.toe, s), depth: lerp(a.depth, b.depth, s) });
/** Přechod mezi pózou a stojícíma nohama, pro každou nohu zvlášť: při kopu jedna švihá a druhá drží. */
export const mixLegs = (posed: Legs, planted: Legs, near: number, far: number): Legs => ({ near: mix(posed.near, planted.near, near), far: mix(posed.far, planted.far, far), height: lerp(posed.height, planted.height, Math.max(near, far)) });
