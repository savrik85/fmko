"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { TimeOfDay, WeatherType } from "./constants";
import { place, seededRandom, tinted, useDisposable } from "./geometry-tools";
import { generateAsphaltSurface } from "./grassTexture";
import type { Settlement } from "./scene-setting";
import type { SceneryPalette } from "./scenery-palette";
import { getSkyParams, isOvercastDusk } from "./SkyDome";
import { buildVillage, hasSideLane, settlementArea, type GroundRect } from "./village-geometry";

/**
 * Krajina za plotem areálu: pole, les, silnice, ves a hřebeny na obzoru.
 *
 * Dřív stál stadion na jednobarevné louce s pěti kostkami místo vesnice. Všechno tady
 * je statické a slité do pár geometrií (pole, les, ves = po jednom draw callu), takže
 * krajina nestojí skoro nic ani na mobilu.
 *
 * Rozvržení: areál je uprostřed (plot nejvýš ±50 × ±55 m). Okresní silnice běží podél
 * osy X na z = MAIN_ROAD_Z, ves leží na ní na severovýchodě, kam míří výchozí kamera
 * a kde zapadá slunce. Kopce jsou až za rovinou kolem silnice.
 */

export const MAIN_ROAD_Z = -88;
export const MAIN_ROAD_WIDTH = 6;
const MAIN_ROAD_HALF_LENGTH = 186;

/** Kopce v krajině: zploštělé koule se středem 2,5 m pod terénem. */
export const HILLS: Array<{ pos: [number, number]; scale: [number, number, number] }> = [
  { pos: [-140, -150], scale: [70, 9, 45] },
  { pos: [120, -160], scale: [85, 11, 48] },
  { pos: [-150, 55], scale: [60, 8, 50] },
  { pos: [130, 115], scale: [75, 10, 50] },
  { pos: [-10, -165], scale: [85, 9, 45] },
  { pos: [30, 160], scale: [80, 8, 45] },
  { pos: [-165, -30], scale: [50, 7, 45] },
  { pos: [165, -20], scale: [50, 7.5, 50] },
];
export const HILL_BASE_Y = -2.5;

/** Výška terénu v bodě (rovina = 0, na kopci výška jeho povrchu). */
export function terrainHeight(x: number, z: number): number {
  let y = 0;
  for (const h of HILLS) {
    const dx = (x - h.pos[0]) / h.scale[0];
    const dz = (z - h.pos[1]) / h.scale[2];
    const inside = 1 - dx * dx - dz * dz;
    if (inside <= 0) continue;
    y = Math.max(y, HILL_BASE_Y + h.scale[1] * Math.sqrt(inside));
  }
  return y;
}

const inside = (area: GroundRect, x: number, z: number) => x > area.minX && x < area.maxX && z > area.minZ && z < area.maxZ;

// ─────────────────────────────── Pole ───────────────────────────────

/** Jemné řádky (brázdy, pokosy), kterými se násobí barva pole. */
function createFurrowTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = "#D2D2D2";
  ctx.fillRect(0, 0, 64, 22);
  ctx.fillStyle = "#EAEAEA";
  ctx.fillRect(0, 22, 64, 8);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildFieldsGeometry(palette: SceneryPalette, village: GroundRect): THREE.BufferGeometry {
  const rand = seededRandom(2611);
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const color = new THREE.Color();
  // Celá šachovnice je pootočená, aby meze neběžely rovnoběžně s hřištěm.
  const gridYaw = 0.21;
  const cos = Math.cos(gridYaw);
  const sin = Math.sin(gridYaw);
  const cellW = 36;
  const cellD = 30;
  const balk = 1.6; // travnatá mez mezi poli

  const addField = (gx: number, gz: number, w: number, d: number) => {
    const cx = gx * cos - gz * sin;
    const cz = gx * sin + gz * cos;
    // Kolem areálu zůstává louka, pole začínají až za ní; ves a kopce pole nemají.
    if (Math.abs(cx) < 60 + w / 2 && Math.abs(cz) < 66 + d / 2) return;
    if (Math.hypot(cx, cz) > 186) return;
    if (inside(village, cx, cz)) return;
    if (terrainHeight(cx, cz) > 1.2) return;

    const roll = rand();
    const plain = 1 - (palette.accentField?.share ?? 0);
    if (palette.accentField && roll >= plain) color.set(palette.accentField.color);
    else color.set(palette.fields[Math.min(palette.fields.length - 1, Math.floor((roll / plain) * palette.fields.length))]);
    color.offsetHSL(0, 0, (rand() - 0.5) * 0.05);
    const rowsAlongWidth = rand() > 0.5;

    const hw = w / 2 - balk / 2;
    const hd = d / 2 - balk / 2;
    const corners: Array<[number, number]> = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
    const order = [0, 2, 1, 0, 3, 2];
    for (const idx of order) {
      const [lx, lz] = corners[idx];
      const wx = cx + lx * cos - lz * sin;
      const wz = cz + lx * sin + lz * cos;
      positions.push(wx, 0.05, wz);
      normals.push(0, 1, 0);
      colors.push(color.r, color.g, color.b);
      // Jeden řádek zhruba po 3 metrech, směr se pole od pole střídá.
      if (rowsAlongWidth) uvs.push(lx / 12, lz / 3);
      else uvs.push(lz / 12, lx / 3);
    }
  };

  for (let ix = -6; ix <= 6; ix++) {
    for (let iz = -7; iz <= 7; iz++) {
      const gx = ix * cellW;
      const gz = iz * cellD;
      const split = rand();
      if (split < 0.22) {
        // Rozdělená parcela: dva užší pruhy vedle sebe.
        addField(gx - cellW / 4, gz, cellW / 2, cellD);
        addField(gx + cellW / 4, gz, cellW / 2, cellD);
      } else if (split < 0.36) {
        addField(gx, gz - cellD / 4, cellW, cellD / 2);
        addField(gx, gz + cellD / 4, cellW, cellD / 2);
      } else {
        addField(gx, gz, cellW, cellD);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

function Fields({ palette, village }: { palette: SceneryPalette; village: GroundRect }) {
  const geometry = useDisposable(useMemo(() => buildFieldsGeometry(palette, village), [palette, village]));
  const furrows = useMemo(() => createFurrowTexture(), []);
  return (
    <mesh geometry={geometry} receiveShadow>
      {/* polygonOffset: pole leží 5 cm nad loukou a na mobilním 16bitovém depth bufferu
          by se s ní z dálky prala o pořadí. */}
      <meshStandardMaterial
        vertexColors
        map={furrows}
        roughness={1}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
      />
    </mesh>
  );
}

// ─────────────────────────────── Les ───────────────────────────────

/** Podíl listnáčů v lese: na podzim ho rozsvítí, v zimě zešednou. */
const BROADLEAF_SHARE = 0.3;

function buildForestGeometry(palette: SceneryPalette, density: number, village: GroundRect): THREE.BufferGeometry | null {
  const rand = seededRandom(9137);
  const cone = new THREE.ConeGeometry(1, 1, 6, 1, true);
  cone.translate(0, 0.5, 0);
  const crown = new THREE.IcosahedronGeometry(0.5, 0);
  crown.translate(0, 0.5, 0);
  const parts: THREE.BufferGeometry[] = [];

  const addTree = (x: number, z: number) => {
    if (inside(village, x, z)) return;
    const height = 6.5 + rand() * 5.5;
    const radius = 1.7 + rand() * 1.1;
    const y = terrainHeight(x, z) - 0.3;
    const yaw = rand() * Math.PI;
    const shade = rand();
    if (rand() < BROADLEAF_SHARE) {
      const color = palette.forestBroadleaf[Math.floor(shade * palette.forestBroadleaf.length)];
      // Bez listí je strom užší a řidší: zdálky šedohnědý oblak větví.
      const spread = palette.bare ? radius * 2 : radius * 2.7;
      parts.push(tinted(crown, color, place(x, y + 0.6, z, spread, height * 0.78, spread, yaw)));
      return;
    }
    parts.push(tinted(cone, palette.conifers[Math.floor(shade * palette.conifers.length)], place(x, y, z, radius, height, radius, yaw)));
  };

  // Zalesněné kopce: hustě na temeni, k úpatí les řídne a přechází v louku.
  for (const hill of HILLS) {
    const count = Math.round(((hill.scale[0] * hill.scale[2]) / 46) * density);
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand());
      const keep = rand();
      if (r > 0.86 || keep < r * 0.55) continue;
      const x = hill.pos[0] + Math.cos(a) * r * hill.scale[0];
      const z = hill.pos[1] + Math.sin(a) * r * hill.scale[2];
      if (Math.hypot(x, z) > 184) continue;
      addTree(x, z);
    }
  }

  // Remízky v rovině mezi poli.
  const groves: Array<[number, number, number, number]> = [
    [-96, 22, 13, 26],
    [78, 52, 11, 20],
    [-58, 104, 14, 28],
    [12, -122, 12, 20],
    [-112, -62, 10, 16],
    [96, -34, 9, 14],
  ];
  for (const [gx, gz, radius, count] of groves) {
    const n = Math.round(count * density);
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * radius;
      addTree(gx + Math.cos(a) * r, gz + Math.sin(a) * r * 0.7);
    }
  }

  const merged = parts.length > 0 ? mergeGeometries(parts, false) : null;
  parts.forEach((p) => p.dispose());
  cone.dispose();
  crown.dispose();
  return merged;
}

function Forest({ palette, density, village }: { palette: SceneryPalette; density: number; village: GroundRect }) {
  const geometry = useDisposable(useMemo(() => buildForestGeometry(palette, density, village), [palette, density, village]));
  if (!geometry) return null;
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial vertexColors roughness={1} flatShading />
    </mesh>
  );
}

// ─────────────────────────────── Silnice ───────────────────────────────

function MainRoad({ isSnow }: { isSnow: boolean }) {
  const length = MAIN_ROAD_HALF_LENGTH * 2;
  const surface = useMemo(() => generateAsphaltSurface(length / 4, MAIN_ROAD_WIDTH / 4), [length]);
  return (
    <group>
      <mesh position={[0, 0.07, MAIN_ROAD_Z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[length, MAIN_ROAD_WIDTH]} />
        <meshStandardMaterial
          map={surface.map}
          bumpMap={surface.bumpMap}
          bumpScale={0.04}
          color={isSnow ? "#B8C0C8" : "#FFFFFF"}
          roughness={0.95}
          polygonOffset
          polygonOffsetFactor={-4}
          polygonOffsetUnits={-4}
        />
      </mesh>
      {/* Krajnice: světlejší pruh štěrku po obou stranách */}
      {[-1, 1].map((side) => (
        <mesh
          key={side}
          position={[0, 0.065, MAIN_ROAD_Z + side * (MAIN_ROAD_WIDTH / 2 + 0.5)]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <planeGeometry args={[length, 1]} />
          <meshStandardMaterial
            color={isSnow ? "#E2E8F0" : "#9A917F"}
            roughness={1}
            polygonOffset
            polygonOffsetFactor={-3}
            polygonOffsetUnits={-3}
          />
        </mesh>
      ))}
    </group>
  );
}

// ─────────────────────────────── Ves ───────────────────────────────

function Village({ timeOfDay, isSnow, settlement }: { timeOfDay: TimeOfDay; isSnow: boolean; settlement: Settlement }) {
  const { size, population } = settlement;
  const village = useMemo(
    () => buildVillage({ size, population }, isSnow, { z: MAIN_ROAD_Z, width: MAIN_ROAD_WIDTH }, terrainHeight),
    [size, population, isSnow],
  );
  useEffect(
    () => () => {
      village.body?.dispose();
      village.litWindows?.dispose();
      village.darkWindows?.dispose();
    },
    [village],
  );
  // Za dne jsou okna tmavé sklo, za soumraku se rozsvítí první, v noci září (HDR kvůli bloomu).
  const litColor = useMemo(() => {
    if (timeOfDay === "night") return new THREE.Color("#FFD27A").multiplyScalar(1.7);
    if (timeOfDay === "sunset") return new THREE.Color("#FFC56B").multiplyScalar(1.15);
    return new THREE.Color("#33414F");
  }, [timeOfDay]);
  const laneLength = 44;
  return (
    <group>
      {village.body && (
        <mesh geometry={village.body}>
          <meshStandardMaterial vertexColors roughness={0.92} side={THREE.DoubleSide} />
        </mesh>
      )}
      {village.litWindows && (
        <mesh geometry={village.litWindows}>
          <meshBasicMaterial color={litColor} toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
      )}
      {village.darkWindows && (
        <mesh geometry={village.darkWindows}>
          <meshBasicMaterial color={timeOfDay === "night" ? "#0E1622" : "#33414F"} side={THREE.DoubleSide} />
        </mesh>
      )}
      {/* Boční ulička */}
      {hasSideLane(size) && <mesh
        position={[133.5, 0.07, MAIN_ROAD_Z - MAIN_ROAD_WIDTH / 2 - laneLength / 2]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <planeGeometry args={[4, laneLength]} />
        <meshStandardMaterial
          color={isSnow ? "#C9D1D9" : "#6F6A62"}
          roughness={1}
          polygonOffset
          polygonOffsetFactor={-4}
          polygonOffsetUnits={-4}
        />
      </mesh>}
    </group>
  );
}

// ─────────────────────────────── Hřebeny na obzoru ───────────────────────────────

const RIDGE_ROWS = 7;
const RIDGE_BASE_Y = -6;

interface RidgeColors {
  forest: THREE.Color;
  meadow: THREE.Color;
  haze: THREE.Color;
  /** Kde na obzoru stojí slunce (úhel): svahy k němu natočené jsou světlejší. */
  sunAngle: number;
  /** Jak silně slunce svahy modeluje: pod mrakem skoro vůbec. */
  relief: number;
}

/**
 * Pás hor kolem celé krajiny: zubatý horní okraj, spodek pod terénem. Lesy, louky, osvětlení svahů
 * i opar jsou v barvách vrcholů; dřív měl celý hřeben jednu šedou barvu a četl se jako kulisa z papíru.
 */
function buildRidgeGeometry(ridge: (typeof RIDGES)[number], colors: RidgeColors): THREE.BufferGeometry {
  const rand = seededRandom(ridge.seed);
  const segments = 220;
  // Součet několika vln s náhodnou fází dá hřeben bez viditelného opakování.
  const wave = (freqs: number[], amps: number[]) => {
    const parts = freqs.map((freq, i) => ({ freq, amp: amps[i], phase: rand() * Math.PI * 2 }));
    return (a: number) => parts.reduce((sum, p) => sum + Math.sin(a * p.freq + p.phase) * p.amp, 0);
  };
  const skyline = wave([2, 3, 5, 9, 14, 23, 41], [0.32, 0.25, 0.2, 0.13, 0.09, 0.05, 0.025]);
  const patches = [wave([11, 19, 37], [0.5, 0.35, 0.25]), wave([13, 29, 53], [0.45, 0.35, 0.25])];
  const relief = wave([7, 17, 31], [0.5, 0.35, 0.2]);
  const heightAt = (a: number) => ridge.min + (ridge.max - ridge.min) * THREE.MathUtils.clamp(0.5 + skyline(a) * 0.75, 0, 1);

  const positions: number[] = [];
  const vertexColors: number[] = [];
  const indices: number[] = [];
  const color = new THREE.Color();
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const height = heightAt(a);
    const slope = (heightAt(a + 0.02) - heightAt(a - 0.02)) / (ridge.max - ridge.min);
    for (let row = 0; row < RIDGE_ROWS; row++) {
      const f = row / (RIDGE_ROWS - 1);
      positions.push(Math.cos(a) * ridge.radius, RIDGE_BASE_Y + (height - RIDGE_BASE_Y) * f, Math.sin(a) * ridge.radius);
      // Louky leží spíš v údolí, k vrcholu přibývá lesa.
      const meadow = THREE.MathUtils.smoothstep(patches[0](a + f * 0.11) + patches[1](a - f * 0.17) * 0.8 - f * 0.55, 0.02, 0.4);
      color.copy(colors.forest).lerp(colors.meadow, meadow);
      const lit = (Math.sign(Math.sin(colors.sunAngle - a)) * slope * 3 + relief(a + f * 0.06) * 0.5) * colors.relief;
      color.multiplyScalar(1 + THREE.MathUtils.clamp(lit, -0.3, 0.32));
      // Opar houstne s dálkou a v údolí.
      color.lerp(colors.haze, THREE.MathUtils.clamp(ridge.haze + (1 - f) * 0.2, 0, 1));
      vertexColors.push(color.r, color.g, color.b);
      if (i < segments && row < RIDGE_ROWS - 1) {
        const b = i * RIDGE_ROWS + row;
        indices.push(b, b + 1, b + RIDGE_ROWS, b + 1, b + RIDGE_ROWS + 1, b + RIDGE_ROWS);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(vertexColors, 3));
  g.setIndex(indices);
  return g;
}

const RIDGES = [
  { radius: 192, min: 8, max: 20, seed: 311, haze: 0.2 },
  { radius: 216, min: 16, max: 35, seed: 733, haze: 0.44 },
  { radius: 240, min: 26, max: 50, seed: 151, haze: 0.64 },
];

/** Světlo na vzdálených horách: barva spočítaná, ne nasvícená, aby hory držely s oblohou. */
const RIDGE_LIGHT: Record<TimeOfDay, THREE.Color> = {
  day: new THREE.Color(1, 1, 1),
  sunset: new THREE.Color(0.62, 0.42, 0.4),
  night: new THREE.Color(0.055, 0.075, 0.12),
};
const OVERCAST_DUSK_RIDGE_LIGHT = new THREE.Color(0.3, 0.35, 0.46);

/** Tři vrstvy hřebenů, každá dál a víc utopená v oparu: dává krajině hloubku a zakryje okraj terénu. */
function HorizonRidges({ timeOfDay, weather, palette }: { timeOfDay: TimeOfDay; weather: WeatherType; palette: SceneryPalette }) {
  const geometries = useMemo(() => {
    const sky = getSkyParams(timeOfDay, weather);
    const light = isOvercastDusk(timeOfDay, weather) ? OVERCAST_DUSK_RIDGE_LIGHT : RIDGE_LIGHT[timeOfDay];
    const clear = weather === "sunny" || weather === "wind";
    const forest = new THREE.Color(palette.ridgeForest).multiply(light);
    const colors: RidgeColors = {
      forest,
      // Pod mrakem louky s lesem skoro splynou, jinak na šedém obzoru svítí jako žluté fleky.
      meadow: new THREE.Color(palette.ridgeMeadow).multiply(light).lerp(forest, clear ? 0.3 : 0.75),
      // Opar má barvu oblohy nad obzorem, ne samotného světlého pásu: dálka pak modrá.
      haze: new THREE.Color(sky.horizon).lerp(new THREE.Color(sky.mid), timeOfDay === "night" ? 0 : 0.42),
      sunAngle: Math.atan2(sky.sunDir[2], sky.sunDir[0]),
      relief: clear ? 1 : 0.45,
    };
    return RIDGES.map((ridge) => buildRidgeGeometry(ridge, colors));
  }, [timeOfDay, weather, palette]);
  useEffect(() => () => geometries.forEach((g) => g.dispose()), [geometries]);
  return (
    <group>
      {geometries.map((geometry, i) => (
        <mesh key={RIDGES[i].radius} geometry={geometry} frustumCulled={false}>
          <meshBasicMaterial vertexColors side={THREE.DoubleSide} fog={false} />
        </mesh>
      ))}
    </group>
  );
}

// ─────────────────────────────── Celek ───────────────────────────────

interface LandscapeProps {
  timeOfDay: TimeOfDay;
  weather: WeatherType;
  palette: SceneryPalette;
  settlement: Settlement;
  /** Mobil: řidší les. */
  reduced?: boolean;
}

export function Landscape({ timeOfDay, weather, palette, settlement, reduced = false }: LandscapeProps) {
  const isSnow = weather === "snow";
  const village = useMemo(() => settlementArea(settlement.size), [settlement.size]);
  return (
    <group>
      <Fields palette={palette} village={village} />
      <Forest palette={palette} density={reduced ? 0.4 : 1} village={village} />
      <MainRoad isSnow={isSnow} />
      <Village timeOfDay={timeOfDay} isSnow={isSnow} settlement={settlement} />
      <HorizonRidges timeOfDay={timeOfDay} weather={weather} palette={palette} />
    </group>
  );
}
