"use client";

import { useContext, useMemo, useRef, useEffect, useLayoutEffect } from "react";
import * as THREE from "three";
import { cheer, rise, sway } from "./crowd-motion";
import { crowdMood } from "./crowdMood";
import { seededRandom } from "./geometry-tools";
import { pickOutfit } from "./outfits";
import { CrowdContext, People, type Person, type PersonPose } from "./People";
import { HIP_SEATED, HIP_STANDING } from "./people-geometry";
import { PITCH, STAND_DIMS, type StadiumMode } from "./constants";
import {
  generateWoodTexture,
  generateConcreteTexture,
} from "./materialTextures";

type Side = "north" | "south" | "east" | "west";

interface StandProps {
  side: Side;
  level: number;
  teamColor: string;
  secondaryColor?: string;
  standColor?: string;
  seatColor?: string;
  accentColor?: string;
  reducedDetail?: boolean;
  mode?: StadiumMode;
  attendanceRatio?: number;
  /** Na které straně stojí kotel. Parta se dá přestěhovat, scéna to má ukázat. */
  ultrasSide?: "north" | "south" | "east" | "west";
  /** Klec nad kotlem 0–2. Kreslí se jen u tribuny, kde kotel opravdu stojí. */
  cageLevel?: number;
  /** Sněží: na stupních leží sníh, v tréninkový den i na prázdných sedačkách. */
  isSnow?: boolean;
  /** Konce tribuny navazující na přístavbu (lokální x): tam se nekreslí koncová stěna. */
  joinedEnds?: { left: boolean; right: boolean };
}

const STAND_GAP = 2.5;

/**
 * Mexická vlna obíhá areál proti směru hodinových ručiček: sever → východ → jih → západ.
 * Lokální +X každé tribuny míří právě tím směrem, takže vlna běží vždy od -délka/2 k +délka/2.
 * Slot říká, ve které čtvrtině oběhu je tribuna na řadě; chybějící tribuny (L1 má jen
 * sever a jih) nechají vlnu na dvě sekundy „přeskočit".
 */
const WAVE_SLOT: Record<Side, number> = { north: 0, east: 1, south: 2, west: 3 };
/** Perioda mezi vlnami (s). */
const WAVE_PERIOD = 28;
/** Doba jednoho oběhu přes všechny čtyři tribuny (s). */
const WAVE_LAP = 9;
/** Šířka čela vlny (m) a výška zdvihu. */
const WAVE_WIDTH = 4.5;

export function Stand({
  side,
  level,
  teamColor,
  secondaryColor = "#FFFFFF",
  standColor,
  seatColor,
  accentColor,
  reducedDetail = false,
  mode = "match_day",
  attendanceRatio = 0.75,
  ultrasSide = "south",
  cageLevel = 0,
  isSnow = false,
  joinedEnds,
}: StandProps) {
  if (level <= 0) return null;
  return (
    <ActiveStand
      side={side}
      level={level}
      teamColor={teamColor}
      secondaryColor={secondaryColor}
      standColor={standColor}
      seatColor={seatColor}
      accentColor={accentColor}
      reducedDetail={reducedDetail}
      mode={mode}
      attendanceRatio={attendanceRatio}
      ultrasSide={ultrasSide}
      cageLevel={cageLevel}
      isSnow={isSnow}
      joinedEnds={joinedEnds}
    />
  );
}

function ActiveStand({
  side,
  level,
  teamColor,
  secondaryColor = "#FFFFFF",
  standColor,
  seatColor,
  accentColor,
  reducedDetail = false,
  mode = "match_day",
  attendanceRatio = 0.75,
  ultrasSide = "south",
  cageLevel = 0,
  isSnow = false,
  joinedEnds,
}: StandProps) {
  const dims = STAND_DIMS[Math.min(level, 3)];
  const finalSeatColor = seatColor ?? teamColor;
  const finalPanelColor = standColor ?? teamColor;

  const isEW = side === "east" || side === "west";
  const length = isEW ? PITCH.depth : PITCH.width;
  const seatColMult = reducedDetail ? 0.7 : 1.2;

  const distance = (isEW ? PITCH.width : PITCH.depth) / 2 + STAND_GAP + dims.depth / 2;
  let position: [number, number, number];
  let rotationY: number;

  switch (side) {
    case "north": position = [0, 0, distance]; rotationY = 0; break;
    case "south": position = [0, 0, -distance]; rotationY = Math.PI; break;
    case "east":  position = [distance, 0, 0]; rotationY = Math.PI / 2; break;
    case "west":  position = [-distance, 0, 0]; rotationY = -Math.PI / 2; break;
  }

  const seatRows = dims.rows;
  const seatColumns = Math.floor(length * seatColMult);
  const seatSize = 0.7;
  const seatDepth = dims.depth / Math.max(seatRows, 1);
  const seatRise = dims.height / Math.max(seatRows, 1);

  // Procedurální textury podle úrovně tribuny
  const woodTexture = useMemo(() => generateWoodTexture(standColor ?? "#8B6F47", 4, 2), [standColor]);
  const seatWoodTexture = useMemo(() => generateWoodTexture(finalSeatColor, 6, 1), [finalSeatColor]);
  const concreteTexture = useMemo(() => generateConcreteTexture(standColor ?? "#9CA3AF", 5, 3), [standColor]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* 1. Stupňovitá základna s realistickou texturou */}
      <StepBase
        level={level}
        length={length}
        rows={seatRows}
        seatDepth={seatDepth}
        seatRise={seatRise}
        woodTexture={woodTexture}
        concreteTexture={concreteTexture}
        isSnow={isSnow}
        walls={{ left: !joinedEnds?.left, right: !joinedEnds?.right }}
      />

      {/* 2. Sedačky (lavičky pro L1/L2, tvarované pro L3) */}
      <Seats
        level={level}
        rows={seatRows}
        columns={seatColumns}
        seatSize={seatSize}
        seatDepth={seatDepth}
        seatRise={seatRise}
        length={length}
        teamColor={finalSeatColor}
        woodTexture={seatWoodTexture}
        snowOnSeats={isSnow && mode === "training_day"}
      />

      {/* 3. Diváci na tribuně (jen v zápasový den, škálovaní dle návštěvnosti) */}
      {mode !== "training_day" && (
        <Spectators
          rows={seatRows}
          columns={seatColumns}
          seatSize={seatSize}
          seatDepth={seatDepth}
          seatRise={seatRise}
          length={length}
          attendanceRatio={attendanceRatio}
          teamColor={teamColor}
          secondaryColor={secondaryColor}
          isUltrasSector={side === ultrasSide}
          waveSlot={WAVE_SLOT[side]}
          reducedDetail={reducedDetail}
        />
      )}

      {/* 3b. Klec nad kotlem — mříž a plexi mezi sektorem a hřištěm.
             Kreslí se jen tam, kde kotel opravdu stojí; jinde by to byla lež. */}
      {cageLevel > 0 && side === ultrasSide && (
        <Klec level={cageLevel} length={length} depth={dims.depth} height={dims.height} />
      )}

      {/* 5. Tunel pro nástup hráčů v přízemí (L3 uprostřed) */}
      {level >= 3 && (
        <PlayerTunnel depth={dims.depth} height={dims.height} seatDepth={seatDepth} />
      )}

      {/* 6. Čelní týmový panel / zábradlí */}
      {level >= 2 && (
        <group position={[0, 0.45, -0.05]}>
          <mesh castShadow receiveShadow>
            <boxGeometry args={[length, 0.85, 0.12]} />
            <meshStandardMaterial color={finalPanelColor} roughness={0.5} metalness={0.2} />
          </mesh>
          {/* Ochranná horní trubka */}
          <mesh position={[0, 0.45, 0]} castShadow>
            <boxGeometry args={[length + 0.1, 0.06, 0.15]} />
            <meshStandardMaterial color="#E5E7EB" metalness={0.7} roughness={0.3} />
          </mesh>
        </group>
      )}
    </group>
  );
}

/** Stupňovitá konstrukce tribuny */
function StepBase({
  level,
  length,
  rows,
  seatDepth,
  seatRise,
  woodTexture,
  concreteTexture,
  isSnow = false,
  walls = { left: true, right: true },
}: {
  level: number;
  length: number;
  rows: number;
  seatDepth: number;
  seatRise: number;
  woodTexture: any;
  concreteTexture: any;
  isSnow?: boolean;
  /** Koncové stěny tribuny; tam, kde navazuje přístavba, se nekreslí. */
  walls?: { left: boolean; right: boolean };
}) {
  if (rows === 0) return null;
  const isWood = level <= 2;
  const tex = isWood ? woodTexture : concreteTexture;

  return (
    <group>
      {Array.from({ length: rows }).map((_, r) => {
        const y = (r + 0.5) * seatRise;
        const z = (r + 0.5) * seatDepth;
        return (
          <group key={r} position={[0, y, z]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[length, seatRise, seatDepth]} />
              <meshStandardMaterial
                map={tex.map}
                bumpMap={tex.bumpMap}
                bumpScale={isWood ? 0.08 : 0.05}
                roughness={isWood ? 0.85 : 0.95}
              />
            </mesh>

            {/* Sníh na nášlapu — hrana schodu (a žlutý pruh) zůstane vidět */}
            {isSnow && (
              <mesh position={[0, seatRise / 2 + 0.02, seatDepth * 0.1]} receiveShadow>
                <boxGeometry args={[length * 0.99, 0.04, seatDepth * 0.72]} />
                <meshStandardMaterial color="#F4F7FB" roughness={0.95} />
              </mesh>
            )}

            {/* Žlutý bezpečnostní pruh na hraně schodu (L2 a L3) */}
            {level >= 2 && (
              <mesh position={[0, seatRise / 2 + 0.005, -seatDepth / 2 + 0.05]}>
                <planeGeometry args={[length, 0.08]} />
                <meshStandardMaterial color="#FACC15" roughness={0.5} />
              </mesh>
            )}
          </group>
        );
      })}

      {/* Zadní a boční stěny tribuny pro ucelený vzhled */}
      {level >= 2 && (
        <>
          {/* Zadní plášť */}
          <mesh
            position={[0, (rows * seatRise) / 2, rows * seatDepth]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[length, rows * seatRise, 0.15]} />
            <meshStandardMaterial
              map={tex.map}
              bumpMap={tex.bumpMap}
              bumpScale={0.06}
              roughness={0.9}
            />
          </mesh>
          {/* Boční štíty */}
          {[-length / 2, length / 2].filter((bx) => (bx < 0 ? walls.left : walls.right)).map((bx, i) => (
            <mesh
              key={i}
              position={[bx, (rows * seatRise) / 2, (rows * seatDepth) / 2]}
              castShadow
              receiveShadow
            >
              <boxGeometry args={[0.2, rows * seatRise, rows * seatDepth]} />
              <meshStandardMaterial
                map={tex.map}
                bumpMap={tex.bumpMap}
                bumpScale={0.06}
                roughness={0.9}
              />
            </mesh>
          ))}
        </>
      )}
    </group>
  );
}

/** Jednotlivé sedačky (dřevěné latě pro L1/L2, plastová sklápěcí sedadla pro L3) */
function Seats({
  level,
  rows,
  columns,
  seatSize,
  seatDepth,
  seatRise,
  length,
  teamColor,
  woodTexture,
  snowOnSeats = false,
  castShadows = true,
}: {
  level: number;
  rows: number;
  columns: number;
  seatSize: number;
  seatDepth: number;
  seatRise: number;
  length: number;
  teamColor: string;
  woodTexture: any;
  /** Prázdné sedačky ve sněhu mají na sobě čepici sněhu. */
  snowOnSeats?: boolean;
  /** Vržené stíny; u velkých davů v přístavbách se vypínají kvůli výkonu. */
  castShadows?: boolean;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const backRef = useRef<THREE.InstancedMesh>(null);
  const snowRef = useRef<THREE.InstancedMesh>(null);
  const total = rows * columns;
  const matrix = useMemo(() => new THREE.Matrix4(), []);

  useEffect(() => {
    if (!ref.current || total === 0) return;
    const stepX = length / columns;
    let i = 0;
    for (let r = 0; r < rows; r++) {
      const z = r * seatDepth + seatDepth * 0.55;
      const y = r * seatRise + seatRise + (level >= 3 ? 0.12 : 0.06);
      for (let c = 0; c < columns; c++) {
        // Vynecháme středový průchod u L3 pro tunel
        if (level >= 3 && r < 3 && Math.abs(c - columns / 2) < 3) {
          matrix.makeScale(0, 0, 0);
          ref.current.setMatrixAt(i, matrix);
          if (backRef.current) backRef.current.setMatrixAt(i, matrix);
          if (snowRef.current) snowRef.current.setMatrixAt(i, matrix);
        } else {
          const x = -length / 2 + stepX * c + stepX / 2;
          matrix.makeTranslation(x, y, z);
          ref.current.setMatrixAt(i, matrix);
          if (snowRef.current) {
            snowRef.current.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y + 0.07, z));
          }

          if (backRef.current && level >= 3) {
            const backMatrix = new THREE.Matrix4().makeTranslation(x, y + 0.22, z + seatSize * 0.25);
            backRef.current.setMatrixAt(i, backMatrix);
          }
        }
        i++;
      }
    }
    ref.current.instanceMatrix.needsUpdate = true;
    if (backRef.current) backRef.current.instanceMatrix.needsUpdate = true;
    if (snowRef.current) snowRef.current.instanceMatrix.needsUpdate = true;
  }, [level, rows, columns, seatDepth, seatRise, length, matrix, total, seatSize, snowOnSeats]);

  const seatSnow = snowOnSeats ? (
    <instancedMesh ref={snowRef} args={[undefined, undefined, total]}>
      <boxGeometry args={[seatSize * 0.8, 0.06, seatSize * 0.5]} />
      <meshStandardMaterial color="#F4F7FB" roughness={0.95} />
    </instancedMesh>
  ) : null;

  if (total === 0) return null;

  if (level <= 2) {
    // Dřevěné lavičkové latě
    return (
      <group>
      {seatSnow}
      <instancedMesh ref={ref} args={[undefined, undefined, total]} castShadow={castShadows}>
        <boxGeometry args={[seatSize * 0.9, 0.08, seatSize * 0.55]} />
        <meshStandardMaterial
          map={woodTexture.map}
          bumpMap={woodTexture.bumpMap}
          bumpScale={0.06}
          roughness={0.8}
        />
      </instancedMesh>
      </group>
    );
  }

  // Moderní plastová sklápěcí sedadla s opěradlem
  return (
    <group>
      {seatSnow}
      {/* Sedák */}
      <instancedMesh ref={ref} args={[undefined, undefined, total]} castShadow={castShadows}>
        <boxGeometry args={[seatSize * 0.78, 0.08, seatSize * 0.55]} />
        <meshStandardMaterial color={teamColor} roughness={0.35} metalness={0.15} />
      </instancedMesh>
      {/* Opěradlo */}
      <instancedMesh ref={backRef} args={[undefined, undefined, total]} castShadow={castShadows}>
        <boxGeometry args={[seatSize * 0.78, 0.35, 0.08]} />
        <meshStandardMaterial color={teamColor} roughness={0.35} metalness={0.15} />
      </instancedMesh>
    </group>
  );
}

/** Detailní a rozmanití diváci na tribuně se shlukováním podle procenta návštěvnosti */
function Spectators({
  rows,
  columns,
  seatSize,
  seatDepth,
  seatRise,
  length,
  attendanceRatio = 0.75,
  teamColor,
  secondaryColor = "#FFFFFF",
  isUltrasSector = false,
  waveSlot = 0,
  reducedDetail = false,
  castShadows = true,
}: {
  rows: number;
  columns: number;
  seatSize: number;
  seatDepth: number;
  seatRise: number;
  length: number;
  attendanceRatio: number;
  teamColor: string;
  secondaryColor?: string;
  isUltrasSector?: boolean;
  /** Pořadí tribuny v oběhu mexické vlny (0–3). */
  waveSlot?: number;
  reducedDetail?: boolean;
  castShadows?: boolean;
}) {
  const { cold } = useContext(CrowdContext);

  // Generování realistických skupinek (shluků fanoušků) podle návštěvnosti
  const fans = useMemo(() => {
    const rand = seededRandom(98765);
    const isSoldOut = attendanceRatio >= 0.92;
    const occupiedGrid: boolean[][] = Array.from({ length: rows }, () => Array(columns).fill(false));

    if (isSoldOut) {
      // 100% Vyprodáno — zaplnit prakticky všechna místa (96–100%)
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) occupiedGrid[r][c] = rand() < 0.98;
      }
    } else {
      // Procento návštěvnosti (25%, 50%, 75%)
      const targetFillRatio = Math.min(0.9, Math.max(0.05, attendanceRatio));

      // 1. Shluky kamarádů vedle sebe
      const clusterCount = Math.floor((rows * columns * targetFillRatio) / 2.2);
      for (let i = 0; i < clusterCount; i++) {
        const r = Math.floor(rand() * rows);
        const cStart = Math.floor(rand() * (columns - 1));
        const groupSize = 2 + Math.floor(rand() * 4); // 2 až 5 lidí
        for (let g = 0; g < groupSize; g++) {
          const c = cStart + g;
          if (c < columns && rand() < 0.95) occupiedGrid[r][c] = true;
        }
      }

      // 2. Doplnění jednotlivců pro dosažení přesného procenta
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
          if (!occupiedGrid[r][c] && rand() < targetFillRatio * 0.85) occupiedGrid[r][c] = true;
        }
      }
    }

    // 3. Kotel zápas prostojí, ostatní sedí.
    const stepX = length / columns;
    const out: Person[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        if (!occupiedGrid[r][c]) continue;
        out.push({
          x: -length / 2 + stepX * (c + 0.5),
          y: (r + 1) * seatRise + (isUltrasSector ? HIP_STANDING : HIP_SEATED),
          z: (r + (isUltrasSector ? 0.38 : 0.55)) * seatDepth,
          yaw: (rand() - 0.5) * (isUltrasSector ? 0.5 : 0.35),
          stand: isUltrasSector ? 1 : 0,
          arms: 0,
          scale: 0.94 + rand() * 0.12,
          outfit: pickOutfit(rand, { teamColor, secondaryColor }, cold, isUltrasSector),
        });
      }
    }
    return out;
  }, [rows, columns, attendanceRatio, isUltrasSector, teamColor, secondaryColor, cold, length, seatRise, seatDepth]);

  /**
   * Dav se pohupuje a natáčí za hrou, kotel skáče v rytmu chorálu a jednou za WAVE_PERIOD oběhne
   * areál mexická vlna, při níž lidé vstávají a zvedají ruce.
   */
  const motion = (pose: PersonPose, _person: Person, index: number, time: number) => {
    const mood = crowdMood.home;
    // Po inkasovaném gólu tribuna ztichne: kotel přestane skákat a vlna se nezvedá.
    const spirit = 1 + Math.min(0, mood);
    sway(pose, index, time);
    // V kotli skáče většina, zbytek jen stojí a tleská.
    if (isUltrasSector && index % 10 < 7) {
      pose.y += Math.max(0, Math.sin(time * 5.4)) * 0.2 * spirit;
      pose.arms = Math.max(pose.arms, index % 10 < 3 ? spirit * 0.85 : 0);
    }
    const local = ((time % WAVE_PERIOD) / WAVE_LAP) * 4 - waveSlot;
    if (local >= -0.15 && local <= 1.15) {
      const u = (pose.x - (local - 0.5) * length) / WAVE_WIDTH;
      if (u > -1 && u < 1) {
        const bump = Math.cos((u * Math.PI) / 2) ** 2 * spirit;
        rise(pose, bump);
        pose.arms = Math.max(pose.arms, bump);
      }
    }
    cheer(pose, index, time, mood);
  };

  // Na mobilu se šetří: dav se nehoupe, na dění v záznamu zápasu (gól, šance) ale reaguje stejně.
  return <People people={fans} castShadow={castShadows} motion={motion} isMoving={reducedDetail ? () => crowdMood.home !== 0 : undefined} />;
}

/** Vstupní tunel pro nástup hráčů */
function PlayerTunnel({
  depth,
  height,
  seatDepth,
}: {
  depth: number;
  height: number;
  seatDepth: number;
}) {
  const tunnelW = 3.6;
  const tunnelH = 1.6;
  const tunnelD = seatDepth * 4;

  return (
    <group position={[0, tunnelH / 2, tunnelD / 2 - 0.1]}>
      {/* Stěny tunelu */}
      <mesh position={[-tunnelW / 2, 0, 0]} castShadow>
        <boxGeometry args={[0.2, tunnelH, tunnelD]} />
        <meshStandardMaterial color="#1F2937" metalness={0.7} />
      </mesh>
      <mesh position={[tunnelW / 2, 0, 0]} castShadow>
        <boxGeometry args={[0.2, tunnelH, tunnelD]} />
        <meshStandardMaterial color="#1F2937" metalness={0.7} />
      </mesh>
      {/* Stříška tunelu */}
      <mesh position={[0, tunnelH / 2, 0]} castShadow>
        <boxGeometry args={[tunnelW, 0.15, tunnelD]} />
        <meshStandardMaterial color="#111827" metalness={0.8} />
      </mesh>
      {/* Červený koberec v tunelu */}
      <mesh position={[0, -tunnelH / 2 + 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[tunnelW * 0.6, tunnelD]} />
        <meshStandardMaterial color="#991B1B" roughness={0.9} />
      </mesh>
    </group>
  );
}


/**
 * Klec nad kotlem.
 *
 * L1 je mříž: svislé tyče do výšky člověka. L2 přidá plexi až nahoru, přes
 * které na trávník nepřeletí ani kelímek. Stojí na kraji tribuny u hřiště,
 * proto záporné Z (směrem k plose) a výška od země.
 */
function Klec({ level, length, depth, height }: {
  level: number; length: number; depth: number; height: number;
}) {
  // Kraj tribuny u hřiště. StepBase roste dozadu, takže přední hrana je v -depth/2.
  const z = -depth / 2 - 0.15;
  const vyskaMrize = 2.4;
  const vyskaPlexi = Math.max(3.2, height * 0.9 + 1.6);
  const pocetTyci = Math.max(6, Math.round(length / 1.2));

  return (
    <group position={[0, 0, z]}>
      {/* Svislé tyče */}
      {Array.from({ length: pocetTyci }, (_, i) => {
        const x = -length / 2 + (i + 0.5) * (length / pocetTyci);
        return (
          <mesh key={i} position={[x, vyskaMrize / 2, 0]} castShadow>
            <cylinderGeometry args={[0.035, 0.035, vyskaMrize, 6]} />
            <meshStandardMaterial color="#6B7280" metalness={0.7} roughness={0.45} />
          </mesh>
        );
      })}

      {/* Vodorovné výztuhy nahoře a v půli */}
      {[vyskaMrize, vyskaMrize * 0.55].map((y, i) => (
        <mesh key={`v${i}`} position={[0, y, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.045, 0.045, length, 6]} />
          <meshStandardMaterial color="#4B5563" metalness={0.7} roughness={0.45} />
        </mesh>
      ))}

      {/* L2: průhledné plexi až do výšky. Transparentní materiál se schválně
          nestíní, jinak by pod ním byl tmavý pruh přes celý sektor. */}
      {level >= 2 && (
        <>
          <mesh position={[0, vyskaPlexi / 2, 0.06]}>
            <planeGeometry args={[length, vyskaPlexi]} />
            <meshStandardMaterial
              color="#DCE6F0"
              transparent
              opacity={0.22}
              roughness={0.08}
              metalness={0.1}
              side={2}
            />
          </mesh>
          {/* Rám plexi nahoře, ať je poznat, kde končí. */}
          <mesh position={[0, vyskaPlexi, 0.06]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.05, 0.05, length, 6]} />
            <meshStandardMaterial color="#4B5563" metalness={0.7} roughness={0.45} />
          </mesh>
        </>
      )}
    </group>
  );
}

interface StandBlockProps {
  /** Délka podél strany (m). */
  length: number;
  rows: number;
  /** Celková hloubka a výška stupňů (m). */
  depth: number;
  height: number;
  /** Styl: do L2 dřevěné lavice a dřevo, od L3 beton a plastová sedadla. */
  level?: number;
  standColor: string;
  seatColor: string;
  teamColor: string;
  secondaryColor?: string;
  attendanceRatio?: number;
  mode?: StadiumMode;
  reducedDetail?: boolean;
  isSnow?: boolean;
  /** Čelní panel a zábradlí. */
  panel?: boolean;
  /** Koncové stěny kusu (vlevo a vpravo v lokálním x); tam, kde navazuje další kus, se nekreslí. */
  walls?: { left: boolean; right: boolean };
}

/**
 * Kus tribuny postavený ze stejných součástí jako `Stand` (stupně s texturou, sedačky, diváci).
 * Používají ho přístavby, aby vypadaly jako pokračování tribuny, ne jako cizí těleso.
 * Lokálně: x podél strany, z = 0 přední hrana, stupně stoupají do +z.
 */
export function StandBlock({
  length, rows, depth, height, level = 2, standColor, seatColor, teamColor, secondaryColor = "#FFFFFF",
  attendanceRatio = 0.6, mode = "match_day", reducedDetail = false, isSnow = false, panel = true,
  walls = { left: true, right: true },
}: StandBlockProps) {
  const seatDepth = depth / Math.max(rows, 1);
  const seatRise = height / Math.max(rows, 1);
  const columns = Math.max(1, Math.floor(length * (reducedDetail ? 0.7 : 1.2)));
  const seatSize = 0.7;
  const woodTexture = useMemo(() => generateWoodTexture(standColor, 4, 2), [standColor]);
  const seatWoodTexture = useMemo(() => generateWoodTexture(seatColor, 6, 1), [seatColor]);
  const concreteTexture = useMemo(() => generateConcreteTexture(standColor, 5, 3), [standColor]);
  return (
    <group>
      <StepBase
        level={level} length={length} rows={rows} seatDepth={seatDepth} seatRise={seatRise}
        woodTexture={woodTexture} concreteTexture={concreteTexture} isSnow={isSnow} walls={walls}
      />
      <Seats
        level={level} rows={rows} columns={columns} seatSize={seatSize} seatDepth={seatDepth} seatRise={seatRise}
        length={length} teamColor={seatColor} woodTexture={seatWoodTexture} snowOnSeats={isSnow && mode === "training_day"}
        castShadows={false}
      />
      {mode !== "training_day" && (
        <Spectators
          rows={rows} columns={columns} seatSize={seatSize} seatDepth={seatDepth} seatRise={seatRise} length={length}
          attendanceRatio={attendanceRatio} teamColor={teamColor} secondaryColor={secondaryColor}
          isUltrasSector={false} waveSlot={0} reducedDetail={reducedDetail} castShadows={false}
        />
      )}
      {panel && level >= 2 && (
        <group position={[0, 0.45, -0.05]}>
          <mesh castShadow receiveShadow>
            <boxGeometry args={[length, 0.85, 0.12]} />
            <meshStandardMaterial color={standColor} roughness={0.5} metalness={0.2} />
          </mesh>
          <mesh position={[0, 0.45, 0]} castShadow>
            <boxGeometry args={[length + 0.1, 0.06, 0.15]} />
            <meshStandardMaterial color="#E5E7EB" metalness={0.7} roughness={0.3} />
          </mesh>
        </group>
      )}
    </group>
  );
}
