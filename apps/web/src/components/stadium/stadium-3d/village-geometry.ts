import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { place, seededRandom, tinted } from "./geometry-tools";
import type { Settlement, SettlementSize } from "./scene-setting";

/**
 * Obec na obzoru za vzdálenou brankou. Podoba se řídí skutečnou obcí klubu: víska má pár
 * stavení a kapličku (počet podle obyvatel), vesnice kostel na návsi, město k tomu
 * druhou ulici, paneláky a věž. Všechno je slité do tří geometrií (stavby, svítící
 * a tmavá okna), takže i město stojí tři vykreslení.
 */

const WALL_COLORS = ["#F3EFEA", "#EFE6D2", "#F2E3B8", "#E6D9C2", "#F7F4EE", "#E9CFA6"];
const ROOF_COLORS = ["#A65440", "#96483A", "#A35A41", "#86483B", "#655650", "#B26549"];
const BLOCK_COLORS = ["#E7E0D2", "#D9D3C6", "#E6D2A8", "#C9D3D6", "#E2C4A8"];
const BLOCK_STRIPES = ["#C98B5A", "#7C99AE", "#B7A05A", "#8FA87A", "#B5715B"];
const BARN_WALL = "#93765A";
const SNOW_ROOF = "#F4F7FA";
const FLOOR_HEIGHT = 2.8;

interface House {
  x: number;
  z: number;
  /** Šířka štítu. */
  width: number;
  /** Délka podél hřebene. */
  length: number;
  storeys: number;
  wallHeight: number;
  roofHeight: number;
  yaw: number;
  wall: string;
  roof: string;
  lit: boolean;
  windows: boolean;
}

interface PanelBlock {
  x: number;
  z: number;
  length: number;
  floors: number;
  yaw: number;
  wall: string;
  stripe: string;
}

interface Tower {
  x: number;
  z: number;
  kind: "town_hall" | "water" | "chimney";
}

interface SettlementLayout {
  houses: House[];
  church: { x: number; z: number; yaw: number; scale: number; chapel: boolean };
  blocks: PanelBlock[];
  towers: Tower[];
}

export interface GroundRect { minX: number; maxX: number; minZ: number; maxZ: number }

/** Plocha, kterou obec zabírá: nejsou na ní pole ani les. */
export function settlementArea(size: SettlementSize): GroundRect {
  switch (size) {
    case "hamlet": return { minX: 56, maxX: 134, minZ: -112, maxZ: -70 };
    case "village": return { minX: 50, maxX: 146, minZ: -128, maxZ: -70 };
    case "town": return { minX: 4, maxX: 150, minZ: -132, maxZ: -68 };
    default: return { minX: -52, maxX: 158, minZ: -142, maxZ: -68 };
  }
}

/** Boční ulička obce: víska žádnou nemá. */
export function hasSideLane(size: SettlementSize): boolean {
  return size !== "hamlet";
}

export function layoutSettlement(settlement: Settlement, roadZ: number, roadWidth: number): SettlementLayout {
  const { size, population } = settlement;
  const rand = seededRandom(1789 + (population ?? 0) % 9973);
  const houses: House[] = [];
  const urban = size === "town" || size === "small_city" || size === "city";
  const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)];

  const addHouse = (x: number, z: number, yaw: number, kind: "house" | "barn" | "townhouse" = "house") => {
    const barn = kind === "barn";
    const storeys = kind === "townhouse" ? (size === "city" ? 3 : 2) : 1;
    const width = barn ? 7.5 + rand() * 1.5 : 6 + rand() * 1.8;
    houses.push({
      x,
      z,
      width,
      length: barn ? 13 + rand() * 4 : 8 + rand() * 4,
      storeys,
      wallHeight: barn ? 4 + rand() * 0.8 : storeys * FLOOR_HEIGHT + 0.3 + rand() * 0.8,
      roofHeight: width * (0.42 + rand() * 0.1),
      yaw,
      wall: barn ? BARN_WALL : pick(WALL_COLORS),
      roof: pick(ROOF_COLORS),
      lit: rand() > 0.35,
      windows: !barn,
    });
  };

  if (size === "hamlet") {
    // Víska: na každých zhruba čtyřicet lidí jedno stavení, u každého třetího stodola.
    const count = THREE.MathUtils.clamp(Math.round((population ?? 300) / 40), 4, 15);
    const church = { x: 82, z: roadZ - 12, yaw: Math.PI / 2, scale: 1, chapel: true };
    for (let i = 0; i < count; i++) {
      const x = 64 + Math.floor(i / 2) * 12.5 + rand() * 4;
      const north = i % 2 === 0;
      const setback = roadWidth / 2 + 6 + rand() * 6;
      if (north && Math.abs(x - church.x) < 9) {
        addHouse(x - 3, roadZ - 27, rand() * 0.3, "house");
        continue;
      }
      addHouse(x, roadZ + (north ? -setback : setback), Math.PI / 2 + (rand() - 0.5) * 0.4);
      if (i % 3 === 0) addHouse(x + 5, roadZ + (north ? -setback - 13 : setback + 11), (rand() - 0.5) * 0.3, "barn");
    }
    return { houses, church, blocks: [], towers: [] };
  }

  const church = { x: 99, z: roadZ - 17, yaw: Math.PI / 2, scale: size === "village" ? 1 : size === "town" ? 1.2 : 1.35, chapel: false };
  // Domy po obou stranách silnice, hřebenem podél ní; ve městě řadové na dvě a tři patra.
  const kind = urban ? "townhouse" : "house";
  for (let i = 0; i < 9; i++) {
    const x = 57 + i * 10.2 + rand() * 2.5;
    for (const side of [-1, 1]) {
      // Na severní straně uprostřed je náves s kostelem.
      if (side === -1 && x > church.x - 13 && x < church.x + 13) continue;
      if (!urban && rand() < 0.12) continue;
      const setback = roadWidth / 2 + 5.5 + rand() * 3;
      addHouse(x, roadZ + side * setback, Math.PI / 2 + (rand() - 0.5) * 0.14, kind);
    }
  }
  if (!urban) {
    // Statky se stodolami za humny.
    addHouse(70, roadZ + 24, 0.1, "barn");
    addHouse(112, roadZ + 25, -0.08, "barn");
    addHouse(84, roadZ - 27, 0.05, "barn");
  }
  // Boční ulička na sever, do svahu.
  for (let i = 0; i < 4; i++) {
    const z = roadZ - 22 - i * 9.5;
    addHouse(126 + (rand() - 0.5) * 2, z, (rand() - 0.5) * 0.2, kind);
    if (i % 2 === 0) addHouse(141 + (rand() - 0.5) * 2, z - 3, (rand() - 0.5) * 0.2);
  }
  if (!urban) return { houses, church, blocks: [], towers: [] };

  // Druhá ulice za náměstím a předměstí podél silnice.
  for (let i = 0; i < 6; i++) addHouse(56 + i * 11 + rand() * 2, roadZ - 33 - rand() * 3, Math.PI / 2 + (rand() - 0.5) * 0.12, i % 2 ? "house" : "townhouse");
  for (let i = 0; i < 3; i++) addHouse(14 + i * 11 + rand() * 2, roadZ - 12 - rand() * 2, Math.PI / 2 + (rand() - 0.5) * 0.16);

  const blocks: PanelBlock[] = [];
  const towers: Tower[] = [];
  const addBlock = (x: number, z: number, length: number, floors: number, yaw: number) =>
    blocks.push({ x, z, length, floors, yaw, wall: pick(BLOCK_COLORS), stripe: pick(BLOCK_STRIPES) });
  if (size === "town") {
    addBlock(18, roadZ - 30, 26, 4, 0.06);
    addBlock(42, roadZ - 38, 22, 4, -0.05);
    addBlock(84, roadZ - 46, 24, 5, 0.04);
    towers.push({ x: 64, z: roadZ - 22, kind: "town_hall" }, { x: 116, z: roadZ - 48, kind: "water" });
  } else {
    const floors = size === "city" ? 10 : 7;
    addBlock(-36, roadZ - 30, 30, floors - 2, 0.08);
    addBlock(-4, roadZ - 26, 28, floors, 0.02);
    addBlock(24, roadZ - 40, 34, floors - 1, -0.06);
    addBlock(52, roadZ - 48, 24, floors, 0.05);
    addBlock(84, roadZ - 48, 30, floors - 2, 0);
    if (size === "city") {
      addBlock(-22, roadZ - 46, 16, 13, 0.3);
      addBlock(4, roadZ - 48, 16, 12, -0.25);
      addBlock(116, roadZ - 46, 26, 9, 0.1);
    }
    towers.push({ x: 66, z: roadZ - 22, kind: "town_hall" }, { x: 146, z: roadZ - 40, kind: size === "city" ? "chimney" : "water" });
  }
  return { houses, church, blocks, towers };
}

/** Dvě šikmé plochy sedlové střechy: šířka 1 (osa X), výška 1, délka 1 (hřeben podél osy Z). */
function createRoofSlopes(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  // prettier-ignore
  g.setAttribute("position", new THREE.Float32BufferAttribute([
    0.5, 0, -0.5,   0, 1, -0.5,   0, 1, 0.5,
    0.5, 0, -0.5,   0, 1, 0.5,    0.5, 0, 0.5,
    -0.5, 0, -0.5,  0, 1, 0.5,    0, 1, -0.5,
    -0.5, 0, -0.5,  -0.5, 0, 0.5, 0, 1, 0.5,
  ], 3));
  return g;
}

/** Dva trojúhelníkové štíty pod sedlovou střechou (ve stejných jednotkách jako střecha). */
function createGables(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  // prettier-ignore
  g.setAttribute("position", new THREE.Float32BufferAttribute([
    -0.5, 0, 0.5,   0.5, 0, 0.5,   0, 1, 0.5,
    0.5, 0, -0.5,   -0.5, 0, -0.5, 0, 1, -0.5,
  ], 3));
  return g;
}

/** Okna jako prosté čtverce v jednom poli: panelák jich má přes sto a samostatné geometrie by se stavěly dlouho. */
class PaneBatch {
  private readonly positions: number[] = [];
  private readonly corner = new THREE.Vector3();

  /** Okno na stěně kolmé k ose X nebo Z domu. */
  add(world: THREE.Matrix4, normal: "x" | "z", wall: number, y: number, along: number, width: number, height: number) {
    const corners: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    for (const [a, b] of corners) {
      const s = along + (a * width) / 2;
      const h = y + (b * height) / 2;
      if (normal === "x") this.corner.set(wall, h, s);
      else this.corner.set(s, h, wall);
      this.corner.applyMatrix4(world);
      this.positions.push(this.corner.x, this.corner.y, this.corner.z);
    }
  }

  build(): THREE.BufferGeometry | null {
    if (this.positions.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    return g;
  }
}

export interface VillageGeometry {
  body: THREE.BufferGeometry | null;
  litWindows: THREE.BufferGeometry | null;
  darkWindows: THREE.BufferGeometry | null;
}

export function buildVillage(
  settlement: Settlement,
  isSnow: boolean,
  road: { z: number; width: number },
  terrainHeight: (x: number, z: number) => number,
): VillageGeometry {
  const { houses, church, blocks, towers } = layoutSettlement(settlement, road.z, road.width);
  const rand = seededRandom(4177);
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.translate(0, 0.5, 0);
  const slopes = createRoofSlopes();
  const gables = createGables();
  const spire = new THREE.ConeGeometry(1, 1, 4, 1);
  spire.rotateY(Math.PI / 4);
  spire.translate(0, 0.5, 0);
  const bulb = new THREE.SphereGeometry(1, 8, 6);
  const pipe = new THREE.CylinderGeometry(0.8, 1, 1, 10, 1);
  pipe.translate(0, 0.5, 0);

  const body: THREE.BufferGeometry[] = [];
  const lit = new PaneBatch();
  const dark = new PaneBatch();
  const local = new THREE.Matrix4();
  const add = (shape: THREE.BufferGeometry, color: string, world: THREE.Matrix4, at: THREE.Matrix4) =>
    body.push(tinted(shape, color, local.copy(world).multiply(at)));

  const addGabledBlock = (world: THREE.Matrix4, width: number, length: number, wallHeight: number, roofHeight: number, wall: string, roof: string) => {
    add(box, wall, world, place(0, 0, 0, width, wallHeight, length));
    add(gables, wall, world, place(0, wallHeight, 0, width, roofHeight, length));
    // Střecha přesahuje zdi o okap.
    add(slopes, isSnow ? SNOW_ROOF : roof, world, place(0, wallHeight - 0.05, 0, width + 0.9, roofHeight * 1.06, length + 0.8));
  };

  for (const h of houses) {
    const world = place(h.x, terrainHeight(h.x, h.z) - 0.1, h.z, 1, 1, 1, h.yaw);
    addGabledBlock(world, h.width, h.length, h.wallHeight, h.roofHeight, h.wall, h.roof);
    if (!h.windows) continue;
    add(box, "#8C5A4A", world, place(h.width * 0.16, h.wallHeight + h.roofHeight * 0.45, h.length * 0.22, 0.7, h.roofHeight * 0.85, 0.7));
    // Okna na obou podélných stěnách.
    for (const side of [-1, 1]) {
      for (let storey = 0; storey < h.storeys; storey++) {
        for (const along of [-0.28, 0.28]) {
          const batch = h.lit && (h.storeys === 1 || rand() > 0.3) ? lit : dark;
          batch.add(world, "x", side * (h.width / 2 + 0.04), h.wallHeight * ((storey + 0.56) / h.storeys), along * h.length, 1.1, 1.2);
        }
      }
    }
  }

  for (const b of blocks) {
    const depth = 11;
    const height = b.floors * FLOOR_HEIGHT + 1.2;
    const world = place(b.x, terrainHeight(b.x, b.z) - 0.3, b.z, 1, 1, 1, b.yaw);
    add(box, b.wall, world, place(0, 0, 0, b.length, height, depth));
    add(box, isSnow ? SNOW_ROOF : "#6F6C68", world, place(0, height, 0, b.length + 0.3, 0.35, depth + 0.3));
    // Barevné pásy schodišť a strojovna výtahu na střeše.
    const sections = Math.max(1, Math.round(b.length / 13));
    for (let s = 0; s < sections; s++) {
      const x = ((s + 0.5) / sections - 0.5) * b.length;
      add(box, b.stripe, world, place(x, 0, 0, 2.4, height - 0.4, depth + 0.24));
      if (b.floors >= 6) add(box, "#B9B4AA", world, place(x, height, 0, 3.2, 2.2, 4));
    }
    const columns = Math.round(b.length / 3.1);
    for (const side of [-1, 1]) {
      for (let floor = 0; floor < b.floors; floor++) {
        for (let column = 0; column < columns; column++) {
          const x = ((column + 0.5) / columns - 0.5) * b.length;
          (rand() > 0.45 ? lit : dark).add(world, "z", side * (depth / 2 + 0.15), 1.9 + floor * FLOOR_HEIGHT, x, 1.7, 1.35);
        }
      }
    }
  }

  const stone = "#EFE7D6";
  const churchRoof = "#96483A";
  const dome = isSnow ? SNOW_ROOF : "#6E4038";
  if (church.chapel) {
    // Kaplička na návsi: malá loď se zvoničkou.
    const world = place(church.x, terrainHeight(church.x, church.z) - 0.1, church.z, 1, 1, 1, church.yaw);
    addGabledBlock(world, 4, 5, 3.4, 2.2, stone, churchRoof);
    add(box, stone, world, place(0, 4.4, 1.6, 1.3, 2.4, 1.3));
    add(spire, dome, world, place(0, 6.7, 1.6, 1.25, 2.4, 1.25));
    for (const side of [-1, 1]) lit.add(world, "x", side * 2.04, 1.9, 0, 0.8, 1.6);
  } else {
    // Kostel: loď se sedlovou střechou, věž s bání a špicí.
    const s = church.scale;
    const world = place(church.x, terrainHeight(church.x, church.z) - 0.1, church.z, s, s, s, church.yaw);
    addGabledBlock(world, 8, 17, 7, 4.2, stone, churchRoof);
    add(box, stone, world, place(0, 0, 10.5, 5, 15, 5));
    add(bulb, dome, world, place(0, 16.6, 10.5, 2.9, 2.5, 2.9));
    add(spire, dome, world, place(0, 18.2, 10.5, 1.1, 5.5, 1.1));
    // Vysoká okna lodi.
    for (const side of [-1, 1]) for (const along of [-5, 0, 5]) lit.add(world, "x", side * 4.04, 4, along, 1.1, 3);
  }

  for (const t of towers) {
    const world = place(t.x, terrainHeight(t.x, t.z) - 0.2, t.z, 1, 1, 1, 0.05);
    if (t.kind === "town_hall") {
      add(box, "#EAD9B4", world, place(0, 0, 0, 14, 9.5, 10));
      add(slopes, isSnow ? SNOW_ROOF : churchRoof, world, place(0, 9.5, 0, 15, 4.5, 10.8));
      add(box, "#F0E3C6", world, place(0, 0, 4, 5, 19, 5));
      add(spire, dome, world, place(0, 19, 4, 3.9, 6.5, 3.9));
      for (const along of [-5, -2.6, 2.6, 5]) for (const y of [2.6, 6.4]) lit.add(world, "z", 5.04, y, along, 1.2, 1.7);
      lit.add(world, "z", 6.54, 16, 0, 1.9, 1.9);
    } else if (t.kind === "water") {
      add(pipe, "#C9C4B8", world, place(0, 0, 0, 1.5, 17, 1.5));
      add(bulb, isSnow ? SNOW_ROOF : "#8FA3AE", world, place(0, 19, 0, 4.4, 3.2, 4.4));
    } else {
      // Teplárna: komín s červenými pruhy.
      add(box, "#BDB6AA", world, place(-9, 0, 0, 20, 9, 13));
      for (let ring = 0; ring < 7; ring++) add(pipe, ring % 2 ? "#C65B4C" : "#E8E4DC", world, place(0, ring * 6, 0, 2.2 - ring * 0.12, 6, 2.2 - ring * 0.12));
    }
  }

  const result: VillageGeometry = { body: mergeGeometries(body, false), litWindows: lit.build(), darkWindows: dark.build() };
  [...body, box, slopes, gables, spire, bulb, pipe].forEach((g) => g.dispose());
  return result;
}
