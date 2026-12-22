import { crowdLift } from "./crowdMood";
import type { PersonPose } from "./People";
import { HIP_SEATED, HIP_STANDING } from "./people-geometry";

/** Každý člověk má svůj rytmus: zlatý úhel rozhodí sousedy tak, že se nikdy nehýbou stejně. */
const phaseOf = (index: number) => (index * 2.399963) % (Math.PI * 2);
/** Jak snadno se nechá strhnout (0–1), viz crowdLift. */
const keennessOf = (index: number) => (index * 0.618034) % 1;

/** Zvedne sedícího do stoje (0–1); kdo už stojí víc, zůstane. */
export function rise(pose: PersonPose, amount: number) {
  const stand = Math.max(pose.stand, amount);
  pose.y += (stand - pose.stand) * (HIP_STANDING - HIP_SEATED);
  pose.stand = stand;
}

/** Klidné pohupování a natáčení za hrou. */
export function sway(pose: PersonPose, index: number, time: number) {
  const phase = phaseOf(index);
  pose.y += Math.sin(time * (0.7 + keennessOf(index) * 0.9) + phase) * 0.012;
  pose.yaw += Math.sin(time * 0.6 + phase) * 0.09;
}

/** Gól a šance: kdo je prožívá, vyskočí a zvedne ruce, každý ve svém rytmu. */
export function cheer(pose: PersonPose, index: number, time: number, mood: number) {
  if (mood <= 0) return;
  const lift = crowdLift(mood, keennessOf(index));
  if (lift <= 0) return;
  rise(pose, lift);
  pose.y += lift * Math.max(0, Math.sin(time * 6.5 + phaseOf(index) * 3)) * 0.22;
  pose.arms = Math.max(pose.arms, lift);
}
