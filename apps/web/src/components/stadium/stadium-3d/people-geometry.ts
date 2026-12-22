import * as THREE from "three";

/**
 * Postava diváka jako jedna síť. Dřív ho tvořilo šest krychlí v šesti sítích; teď má kulatou hlavu,
 * ramena, ruce a boty a celý dav jedné tribuny je jedno vykreslení. Která část má jakou barvu a která
 * se u daného člověka vůbec kreslí (čepice, pivo, šála), rozhoduje shader podle čísla části.
 *
 * Postava se dívá do -Z, počátek je v bocích. Každý vrchol má polohu vsedě i vestoje, takže se
 * divák při gólu nebo mexické vlně opravdu postaví.
 */

export const PART = {
  pants: 0,
  shirt: 1,
  sleeve: 2,
  skin: 3,
  forearm: 4,
  headwear: 5,
  visor: 6,
  pompom: 7,
  beer: 8,
  foam: 9,
  scarf: 10,
  shoes: 11,
  /** Rukáv bundy od lokte k zápěstí: ohýbá se s předloktím. */
  cuff: 12,
} as const;
type Part = (typeof PART)[keyof typeof PART];

/**
 * Vlasy, kšiltovka i kulich jsou tatáž polokoule, kterou shader natáhne a nakloní:
 * poloměr, výška, náklon dozadu a poloha nad boky.
 */
export const HEADWEAR = {
  hair: { id: 0, radius: 0.119, height: 1.1, tilt: 0.72, y: 0.622 },
  cap: { id: 1, radius: 0.123, height: 1.08, tilt: 0.1, y: 0.63 },
  beanie: { id: 2, radius: 0.127, height: 1.32, tilt: 0.16, y: 0.622 },
} as const;

/** Výška ramen nad boky: kolem nich se otáčejí zvednuté ruce. */
export const SHOULDER_Y = 0.39;
/** Pravý loket vestoje (y, z): kdo nedrží pivo, tomu se od něj ruka svěsí. */
export const ELBOW_STANDING = { y: 0.15, z: 0.02 };
/** Boky nad chodidly vestoje a vsedě. Rozdíl je výška, o kterou se divák při postavení zvedne. */
export const HIP_STANDING = 0.8;
export const HIP_SEATED = 0.39;

type Point = [number, number, number];

/** Vsedě a vestoje: tatáž síť ve dvou polohách. */
interface Piece {
  seated: THREE.BufferGeometry;
  standing: THREE.BufferGeometry;
  part: Part;
}

function limb(from: Point, to: Point, r0: number, r1: number, sides: number): THREE.BufferGeometry {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const direction = b.clone().sub(a);
  const length = direction.length();
  const g = new THREE.CylinderGeometry(r1, r0, length, sides, 1, true);
  g.translate(0, length / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

function quad(width: number, height: number, at: Point, turnX: number): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(width, height).rotateX(turnX).translate(...at);
}

/**
 * Diváků jsou na velkém stadionu tisíce, proto má jeden jen kolem 230 trojúhelníků (na mobilu
 * o čtvrtinu méně) a kulatost dělají hladké normály, ne počet hran.
 *
 * @param winter zimní bunda (širší trup, dlouhé rukávy) místo trička s krátkým rukávem
 * @param lowDetail méně hran pro mobil
 */
export function createPersonGeometry(winter: boolean, lowDetail: boolean): THREE.BufferGeometry {
  const sides = lowDetail ? 3 : 4;
  const round = lowDetail ? 5 : 6;
  const pieces: Piece[] = [];
  const same = (g: THREE.BufferGeometry, part: Part) => pieces.push({ seated: g, standing: g, part });
  const posed = (seated: THREE.BufferGeometry, standing: THREE.BufferGeometry, part: Part) => pieces.push({ seated, standing, part });

  // Trup: od boků k ramenům se rozšiřuje a ke krku zužuje.
  const bulk = winter ? 1.16 : 1;
  const profile: Array<[number, number]> = winter
    ? [[0.14, -0.04], [0.182, 0.26], [0.165, 0.385], [0.085, 0.5]]
    : [[0.13, -0.03], [0.18, 0.27], [0.165, 0.385], [0.052, 0.465]];
  const torso = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r * bulk, y)), round);
  torso.scale(1, 1, 0.68);
  same(torso, PART.shirt);

  // Hlava s krkem.
  same(new THREE.SphereGeometry(0.108, round, lowDetail ? 4 : 5).scale(0.94, 1.14, 1).translate(0, 0.61, 0), PART.skin);
  if (!winter) same(limb([0, 0.44, 0], [0, 0.54, 0], 0.05, 0.046, sides), PART.skin);

  // Nohy: vsedě stehna dopředu a lýtka dolů, vestoje rovně pod boky.
  for (const s of [-1, 1]) {
    posed(
      limb([s * 0.085, 0.05, 0.05], [s * 0.1, 0.05, -0.32], 0.088, 0.074, sides),
      limb([s * 0.085, 0.05, 0], [s * 0.09, -0.36, -0.01], 0.093, 0.076, sides), PART.pants,
    );
    posed(
      limb([s * 0.1, 0.09, -0.32], [s * 0.1, -0.33, -0.33], 0.072, 0.058, sides),
      limb([s * 0.09, -0.36, -0.01], [s * 0.095, -0.75, 0], 0.074, 0.058, sides), PART.pants,
    );
  }

  // Ruce: vsedě předloktí na stehnech; vestoje levá visí a pravá drží kelímek.
  const cups: Array<[Point, Point]> = [];
  for (const s of [-1, 1]) {
    const shoulder: Point = [s * 0.185 * bulk, SHOULDER_Y, 0];
    const elbowSeated: Point = [s * 0.225 * bulk, 0.17, -0.03];
    const handSeated: Point = [s * 0.13, 0.13, -0.26];
    const elbowStanding: Point = [s * 0.225 * bulk, ELBOW_STANDING.y, ELBOW_STANDING.z];
    const handStanding: Point = s > 0 ? [0.17, 0.2, -0.25] : [s * 0.215 * bulk, -0.08, -0.05];
    const r = winter ? 1.25 : 1;
    posed(limb(shoulder, elbowSeated, 0.062 * r, 0.05 * r, sides), limb(shoulder, elbowStanding, 0.062 * r, 0.05 * r, sides), PART.sleeve);
    if (winter) {
      // Rukáv až k zápěstí a z něj vykukuje ruka.
      const wrist = (elbow: Point, hand: Point): Point => [0, 1, 2].map((k) => elbow[k] + (hand[k] - elbow[k]) * 0.78) as Point;
      const beyond = (elbow: Point, hand: Point): Point => [0, 1, 2].map((k) => elbow[k] + (hand[k] - elbow[k]) * 1.12) as Point;
      posed(limb(elbowSeated, wrist(elbowSeated, handSeated), 0.055, 0.045, sides), limb(elbowStanding, wrist(elbowStanding, handStanding), 0.055, 0.045, sides), PART.cuff);
      posed(limb(wrist(elbowSeated, handSeated), beyond(elbowSeated, handSeated), 0.038, 0.026, 3), limb(wrist(elbowStanding, handStanding), beyond(elbowStanding, handStanding), 0.038, 0.026, 3), PART.forearm);
    } else {
      posed(limb(elbowSeated, handSeated, 0.044, 0.038, sides), limb(elbowStanding, handStanding, 0.044, 0.038, sides), PART.forearm);
    }
    if (s > 0) cups.push([handSeated, handStanding]);
  }
  const bodyPieces = pieces.length;

  // Doplňky, které stín neovlivní.
  same(new THREE.SphereGeometry(1, round, 2, 0, Math.PI * 2, 0, Math.PI * 0.5), PART.headwear);
  same(quad(0.17, 0.12, [0, 0.658, -0.15], -Math.PI / 2), PART.visor);
  same(quad(0.17, 0.12, [0, 0.656, -0.15], Math.PI / 2), PART.visor);
  if (!lowDetail) same(new THREE.OctahedronGeometry(0.036, 0).translate(0, 0.8, 0.025), PART.pompom);
  for (const s of [-1, 1]) {
    posed(limb([s * 0.1, -0.35, -0.26], [s * 0.1, -0.355, -0.47], 0.058, 0.045, 3), limb([s * 0.095, -0.75, 0.06], [s * 0.095, -0.765, -0.15], 0.058, 0.045, 3), PART.shoes);
  }
  for (const [seated, standing] of cups) {
    const cup = (h: Point) => limb([h[0], h[1] - 0.005, h[2] - 0.035], [h[0], h[1] + 0.125, h[2] - 0.035], 0.04, 0.05, sides);
    const foam = (h: Point) => limb([h[0], h[1] + 0.12, h[2] - 0.035], [h[0], h[1] + 0.165, h[2] - 0.035], 0.052, 0.012, sides);
    posed(cup(seated), cup(standing), PART.beer);
    posed(foam(seated), foam(standing), PART.foam);
  }
  // Šála kolem krku s jedním koncem na prsou.
  same(limb([0, 0.43, 0], [0, 0.525, 0], 0.118, 0.092, round), PART.scarf);
  same(quad(0.08, 0.25, [0.055, 0.31, -0.138 * bulk], 0).rotateY(Math.PI).translate(0.11, 0, -0.276 * bulk), PART.scarf);

  return joinPieces(pieces, bodyPieces);
}

/** @param bodyPieces kolik prvních dílů tvoří tělo: jen ty vrhají stín (`userData.bodyVertices`) */
function joinPieces(pieces: Piece[], bodyPieces: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const standing: number[] = [];
  const standingNormals: number[] = [];
  let bodyVertices = 0;
  pieces.forEach((piece, index) => {
    const a = piece.seated.index ? piece.seated.toNonIndexed() : piece.seated;
    const b = piece.standing === piece.seated ? a : piece.standing.index ? piece.standing.toNonIndexed() : piece.standing;
    const count = a.getAttribute("position").count;
    positions.push(...a.getAttribute("position").array);
    normals.push(...a.getAttribute("normal").array);
    standingNormals.push(...b.getAttribute("normal").array);
    const standingPosition = b.getAttribute("position");
    for (let i = 0; i < count; i++) standing.push(standingPosition.getX(i), standingPosition.getY(i), standingPosition.getZ(i), piece.part);
    if (index < bodyPieces) bodyVertices += count;
    new Set([piece.seated, piece.standing, a, b]).forEach((g) => g.dispose());
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute("aStanding", new THREE.Float32BufferAttribute(standing, 4));
  g.setAttribute("aStandingNormal", new THREE.Float32BufferAttribute(standingNormals, 3));
  g.userData.bodyVertices = bodyVertices;
  return g;
}
