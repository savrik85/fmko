import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { seededRandom } from "./geometry-tools";

/**
 * Koruna listnáče bez listí: kmen pokračuje vzhůru a větví se do dvou pater. Počátek je ve středu
 * koruny jako u olistěných tvarů, takže stromy sdílejí polohy i kývání ve větru.
 */
export function createBareCrownGeometry(seed: number): THREE.BufferGeometry {
  const rand = seededRandom(seed);
  const parts: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);

  const addBranch = (from: THREE.Vector3, direction: THREE.Vector3, length: number, radius: number): THREE.Vector3 => {
    const g = new THREE.CylinderGeometry(radius * 0.45, radius, length, 4, 1, true);
    g.translate(0, length / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, direction));
    g.translate(from.x, from.y, from.z);
    parts.push(g);
    return from.clone().addScaledVector(direction, length);
  };
  const lean = (yaw: number, pitch: number) =>
    new THREE.Vector3(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));

  const base = new THREE.Vector3(0, -1.2, 0);
  addBranch(base, up, 2.5, 0.2);
  const limbs = 6;
  for (let i = 0; i < limbs; i++) {
    const yaw = (i / limbs) * Math.PI * 2 + rand() * 0.7;
    const start = new THREE.Vector3(0, -0.95 + (i / limbs) * 1.1, 0);
    const tip = addBranch(start, lean(yaw, 0.55 + rand() * 0.3), 1.35 + rand() * 0.35, 0.11);
    for (const side of [-1, 0, 1]) {
      const from = start.clone().lerp(tip, 0.55 + rand() * 0.4);
      addBranch(from, lean(yaw + side * (0.6 + rand() * 0.4), 0.7 + rand() * 0.45), 0.75 + rand() * 0.4, 0.06);
    }
  }
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  return merged;
}
