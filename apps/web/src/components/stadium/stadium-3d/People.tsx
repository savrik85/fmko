"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Outfit } from "./outfits";
import { ELBOW_STANDING, HEADWEAR, PART, SHOULDER_Y, createPersonGeometry } from "./people-geometry";

/** Co mají všichni lidé v areálu společné: je zima (bundy, kulichy) a zda šetřit detailem (mobil). */
export const CrowdContext = createContext<{ cold: boolean; lowDetail: boolean }>({ cold: false, lowDetail: false });

/** Postoj člověka v jednom okamžiku. `y` je výška boků. */
export interface PersonPose {
  x: number;
  y: number;
  z: number;
  /** Natočení; 0 = kouká do -Z. */
  yaw: number;
  /** 0 = sedí, 1 = stojí. */
  stand: number;
  /** 0 = ruce v klidu, 1 = nad hlavou. */
  arms: number;
  /** Rozkročení při chůzi (-1 až 1). Kdo kráčí, ten zároveň stojí. */
  stride?: number;
}

export interface Person extends PersonPose {
  outfit: Outfit;
  scale?: number;
}

/** GLSL výběr hodnoty podle pokrývky hlavy (`iPose.z`). */
const byHeadwear = (key: "radius" | "height" | "tilt" | "y") =>
  `(iPose.z < 0.5 ? ${HEADWEAR.hair[key].toFixed(4)} : iPose.z < 1.5 ? ${HEADWEAR.cap[key].toFixed(4)} : ${HEADWEAR.beanie[key].toFixed(4)})`;

const VERTEX_ATTRIBUTES = /* glsl */ `
attribute vec4 aStanding;
attribute vec3 aStandingNormal;
attribute vec4 iPose; // stoj (nad 1 chůze, viz writePoses), zvednuté ruce, pokrývka hlavy, pivo + 2 * šála
attribute vec3 iShirt;
attribute vec3 iPants;
attribute vec3 iSkin;
attribute vec3 iHat;
attribute vec3 iScarf;
varying vec3 vPersonColor;
mat2 turn(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }
float standing() { return min(iPose.x, 1.0); }
float stride() { return iPose.x > 1.0 ? (iPose.x - 2.0) * 2.0 : 0.0; }
bool hasBeer() { return mod(iPose.w, 2.0) > 0.5; }
// Zvednuté ruce; při chůzi jde ruka proti noze na své straně, ruka s kelímkem se nehoupe.
float armAngle() { return iPose.y * 2.5 - (position.x < 0.0 || !hasBeer() ? sign(position.x) * stride() * 0.45 : 0.0); }
// Pravé předloktí je v síti ohnuté kvůli kelímku. Bez něj se vestoje svěsí podél těla jako levé.
float elbowAngle(float part) {
  return (part == ${PART.forearm}.0 || part == ${PART.cuff}.0) && position.x > 0.0 && !hasBeer() ? standing() * -1.46 : 0.0;
}
bool onArm(float part) { return part == ${PART.sleeve}.0 || part == ${PART.cuff}.0 || part == ${PART.forearm}.0 || part == ${PART.beer}.0 || part == ${PART.foam}.0; }
`;

const VERTEX_POSITION = /* glsl */ `
vec3 transformed = mix(position, aStanding.xyz, standing());
{
  float part = aStanding.w;
  if (part == ${PART.pants}.0 || part == ${PART.shoes}.0) transformed.yz = turn(stride() * sign(position.x) * 0.5) * transformed.yz;
  if (onArm(part)) {
    const vec2 elbow = vec2(${ELBOW_STANDING.y.toFixed(3)}, ${ELBOW_STANDING.z.toFixed(3)});
    transformed.yz = turn(elbowAngle(part)) * (transformed.yz - elbow) + elbow;
    transformed.yz = turn(armAngle()) * (transformed.yz - vec2(${SHOULDER_Y}, 0.0)) + vec2(${SHOULDER_Y}, 0.0);
  }
  if (part == ${PART.scarf}.0) {
    // Zvednutá šála se napne mezi rukama nad hlavou.
    transformed.x *= 1.0 + iPose.y * 1.6;
    transformed.y = mix(transformed.y, 0.83 + (transformed.y - 0.4) * 0.5, iPose.y);
    transformed.z = mix(transformed.z, 0.06 + transformed.z * 0.15, iPose.y);
  }
  if (part == ${PART.headwear}.0) {
    float radius = ${byHeadwear("radius")};
    transformed *= vec3(radius * 0.96, radius * ${byHeadwear("height")}, radius * 1.02);
    transformed.yz = turn(${byHeadwear("tilt")}) * transformed.yz;
    transformed.y += ${byHeadwear("y")};
  }
  bool hidden = (part == ${PART.visor}.0 && iPose.z != ${HEADWEAR.cap.id}.0)
    || (part == ${PART.pompom}.0 && iPose.z != ${HEADWEAR.beanie.id}.0)
    || ((part == ${PART.beer}.0 || part == ${PART.foam}.0) && !hasBeer())
    || (part == ${PART.scarf}.0 && iPose.w < 1.5);
  if (hidden) transformed = vec3(0.0, 0.4, 0.0);
}
`;

const VERTEX_COLOR = /* glsl */ `
{
  float part = aStanding.w;
  if (part == ${PART.pants}.0) vPersonColor = iPants;
  else if (part == ${PART.shirt}.0 || part == ${PART.sleeve}.0 || part == ${PART.cuff}.0) vPersonColor = iShirt;
  else if (part == ${PART.skin}.0 || part == ${PART.forearm}.0) vPersonColor = iSkin;
  else if (part <= ${PART.pompom}.0) vPersonColor = iHat;
  else if (part == ${PART.beer}.0) vPersonColor = vec3(0.86, 0.46, 0.06);
  else if (part == ${PART.foam}.0) vPersonColor = vec3(0.95, 0.93, 0.86);
  else if (part == ${PART.scarf}.0) vPersonColor = iScarf;
  else vPersonColor = vec3(0.045, 0.04, 0.04);
}
`;

function createPeopleMaterials() {
  const surface = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  surface.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_ATTRIBUTES}`)
      .replace(
        "#include <beginnormal_vertex>",
        `vec3 objectNormal = mix(normal, aStandingNormal, standing());
        if (onArm(aStanding.w)) objectNormal.yz = turn(armAngle() + elbowAngle(aStanding.w)) * objectNormal.yz;
        if (aStanding.w == ${PART.headwear}.0) objectNormal.yz = turn(${byHeadwear("tilt")}) * objectNormal.yz;
        ${VERTEX_COLOR}`,
      )
      .replace("#include <begin_vertex>", VERTEX_POSITION);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPersonColor;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= vPersonColor;");
  };
  // Stín se kreslí vlastním materiálem: bez něj by měli všichni stín sedícího se všemi čepicemi naráz.
  const shadow = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  shadow.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_ATTRIBUTES}`)
      .replace("#include <begin_vertex>", VERTEX_POSITION);
  };
  return { surface, shadow };
}

interface PeopleProps {
  people: Person[];
  castShadow?: boolean;
  /**
   * Pohyb jednoho člověka: dostane jeho klidový postoj v `pose` a upraví ho na místě.
   * Volá se každý snímek, proto nesmí nic vytvářet.
   */
  motion?: (pose: PersonPose, person: Person, index: number, time: number) => void;
  /** Na chvíli zastavený dav: vrací false, když se nemá nic hýbat (mobil mimo gól). */
  isMoving?: () => boolean;
}

/** Skupina lidí na jedno vykreslení. */
export function People({ people, castShadow = true, motion, isMoving }: PeopleProps) {
  const { cold, lowDetail } = useContext(CrowdContext);
  const count = people.length;
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const geometry = useMemo(() => {
    const g = createPersonGeometry(cold, lowDetail);
    const colors = (read: (o: Outfit) => string) => {
      const color = new THREE.Color();
      const data = new Float32Array(count * 3);
      people.forEach((p, i) => color.set(read(p.outfit)).toArray(data, i * 3));
      return new THREE.InstancedBufferAttribute(data, 3);
    };
    g.setAttribute("iShirt", colors((o) => o.shirt));
    g.setAttribute("iPants", colors((o) => o.pants));
    g.setAttribute("iSkin", colors((o) => o.skin));
    g.setAttribute("iHat", colors((o) => o.headwearColor));
    g.setAttribute("iScarf", colors((o) => o.scarf ?? "#000000"));
    const pose = new Float32Array(count * 4);
    people.forEach((p, i) => {
      pose[i * 4] = p.stand;
      pose[i * 4 + 1] = p.arms;
      pose[i * 4 + 2] = HEADWEAR[p.outfit.headwear].id;
      pose[i * 4 + 3] = (p.outfit.beer ? 1 : 0) + (p.outfit.scarf ? 2 : 0);
    });
    const poseAttribute = new THREE.InstancedBufferAttribute(pose, 4);
    if (motion) poseAttribute.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("iPose", poseAttribute);
    return g;
    // Pohyb nemění geometrii, jen způsob zápisu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, count, cold, lowDetail]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const materials = useMemo(createPeopleMaterials, []);
  useEffect(() => () => { materials.surface.dispose(); materials.shadow.dispose(); }, [materials]);

  const scratch = useRef<PersonPose>({ x: 0, y: 0, z: 0, yaw: 0, stand: 0, arms: 0, stride: 0 });
  const writePoses = (time: number, moving: boolean) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const matrices = mesh.instanceMatrix.array;
    const poseAttribute = geometry.getAttribute("iPose") as THREE.InstancedBufferAttribute;
    const pose = scratch.current;
    for (let i = 0; i < count; i++) {
      const person = people[i];
      pose.x = person.x;
      pose.y = person.y;
      pose.z = person.z;
      pose.yaw = person.yaw;
      pose.stand = person.stand;
      pose.arms = person.arms;
      pose.stride = person.stride ?? 0;
      if (moving && motion) motion(pose, person, i, time);
      const s = person.scale ?? 1;
      const cos = Math.cos(pose.yaw) * s;
      const sin = Math.sin(pose.yaw) * s;
      const o = i * 16;
      // Otočení kolem svislé osy, měřítko a poloha, zapsané rovnou do pole (tisíce lidí každý snímek).
      matrices[o] = cos; matrices[o + 1] = 0; matrices[o + 2] = -sin; matrices[o + 3] = 0;
      matrices[o + 4] = 0; matrices[o + 5] = s; matrices[o + 6] = 0; matrices[o + 7] = 0;
      matrices[o + 8] = sin; matrices[o + 9] = 0; matrices[o + 10] = cos; matrices[o + 11] = 0;
      matrices[o + 12] = pose.x; matrices[o + 13] = pose.y; matrices[o + 14] = pose.z; matrices[o + 15] = 1;
      // Chůze se vejde do stejného čísla: 0 až 1 je stoj, 1,5 až 2,5 rozkročení.
      poseAttribute.array[i * 4] = pose.stride ? 2 + pose.stride * 0.5 : pose.stand;
      poseAttribute.array[i * 4 + 1] = pose.arms;
    }
    mesh.instanceMatrix.needsUpdate = true;
    poseAttribute.needsUpdate = true;
  };

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    if (motion) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    writePoses(0, false);
    mesh.computeBoundingSphere();
    return () => { mesh.dispose(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry]);

  const wasMoving = useRef(false);
  useFrame(({ clock }) => {
    if (!motion) return;
    const moving = isMoving?.() ?? true;
    if (!moving && !wasMoving.current) return;
    wasMoving.current = moving;
    writePoses(clock.elapsedTime, moving);
  });

  if (count === 0) return null;
  return (
    <instancedMesh
      key={count}
      ref={meshRef}
      args={[geometry, materials.surface, count]}
      customDepthMaterial={materials.shadow}
      castShadow={castShadow}
      dispose={null}
      // Do stínu jde jen tělo, čepice a kelímky by v něm nebyly poznat.
      onBeforeShadow={() => geometry.setDrawRange(0, geometry.userData.bodyVertices)}
      onAfterShadow={() => geometry.setDrawRange(0, Infinity)}
    />
  );
}
