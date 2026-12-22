"use client";

import { useContext, useMemo } from "react";
import type { StadiumMode } from "./constants";
import { sway } from "./crowd-motion";
import { seededRandom } from "./geometry-tools";
import { pickOutfit, type ClubColors } from "./outfits";
import { CrowdContext, People, type Person, type PersonPose } from "./People";
import { HIP_STANDING } from "./people-geometry";

type Spot = [number, number];

/**
 * Kudy a kde se lidé v areálu pohybují. Areál má dvě velikosti (bez tribun a s tribunami, viz
 * `getStadiumLayout`), každá má vlastní cesty mezi bránou, parkovištěm, budovami a občerstvením.
 */
interface CompoundPlan {
  walks: Spot[][];
  /** Hloučky, které si povídají, od nejpravděpodobnějšího. */
  chats: Spot[];
}

const SMALL_PLAN: CompoundPlan = {
  walks: [
    [[0, -44], [0, -39.5], [-14, -39.5], [-19, -34], [-27, -27], [-27.5, 0], [-27, 22]],
    [[28, -26], [27, -8], [26, 12], [25.2, 27]],
  ],
  chats: [[-6, -40.5], [30, 14], [-31, -12], [31, -8], [-30, 12]],
};
const LARGE_PLAN: CompoundPlan = {
  walks: [
    [[0, -54], [0, -49.5], [8, -49.5], [26, -49.8], [31.5, -46], [33, -38.8], [40, -35], [42, -12], [41.5, 12], [40, 35]],
    [[0, -54], [0, -49], [-24, -49], [-33, -41], [-38.4, -35], [-38.6, -6], [-38, 22]],
  ],
  chats: [[6, -47], [44.5, 24], [-12, -49.5], [-43, -24], [45, -22], [-42.5, 2], [-24, -45.5], [-43, 18], [45.5, 6]],
};

const WALK_SPEED = 1.15;
/** Kroků za sekundu: aby nohy při této rychlosti neklouzaly. */
const STRIDE_RATE = 5.6;

interface Walk { points: Spot[]; lengths: number[]; total: number }

function measure(points: Spot[]): Walk {
  const lengths = points.slice(1).map(([x, z], i) => Math.hypot(x - points[i][0], z - points[i][1]));
  return { points, lengths, total: lengths.reduce((a, b) => a + b, 0) };
}

/** Postaví člověka na cestu: `way` je ušlá vzdálenost tam a zpátky, `side` odstup od středu cesty. */
function placeOnWalk(pose: PersonPose, walk: Walk, way: number, side: number) {
  const lap = way % (walk.total * 2);
  const back = lap > walk.total;
  let rest = back ? walk.total * 2 - lap : lap;
  let i = 0;
  while (i < walk.lengths.length - 1 && rest > walk.lengths[i]) rest -= walk.lengths[i++];
  const [ax, az] = walk.points[i];
  const [bx, bz] = walk.points[i + 1];
  const k = Math.min(1, rest / walk.lengths[i]);
  const dx = (bx - ax) / walk.lengths[i];
  const dz = (bz - az) / walk.lengths[i];
  pose.x = ax + (bx - ax) * k - dz * side;
  pose.z = az + (bz - az) * k + dx * side;
  pose.yaw = back ? Math.atan2(dx, dz) : Math.atan2(-dx, -dz);
}

interface CompoundLifeProps {
  mode: StadiumMode;
  attendanceRatio: number;
  hasStands: boolean;
  /** Úroveň občerstvení: bez něj není na co stát frontu. */
  refreshmentsLevel: number;
  pubPosition: Spot;
  club: ClubColors;
  isMobile: boolean;
}

/**
 * Lidé mimo tribuny v den zápasu: chodí od brány a parkoviště k občerstvení a zpátky, stojí frontu
 * na pivo, sedí na zahrádce a postávají v hloučcích. Jejich počet se řídí návštěvou. Na mobilu stojí.
 */
export function CompoundLife({ mode, attendanceRatio, hasStands, refreshmentsLevel, pubPosition, club, isMobile }: CompoundLifeProps) {
  const { cold } = useContext(CrowdContext);
  const { teamColor, secondaryColor } = club;
  const [pubX, pubZ] = pubPosition;
  const { people, walkers } = useMemo(() => {
    const plan = hasStands ? LARGE_PLAN : SMALL_PLAN;
    const walks = plan.walks.map(measure);
    const rand = seededRandom(5023);
    const share = Math.min(1, Math.max(0, attendanceRatio)) * (isMobile ? 0.55 : 1);
    const people: Person[] = [];
    const walkers: Array<{ walk: Walk; start: number; side: number; speed: number }> = [];
    const add = (x: number, z: number, yaw: number, beer: boolean, hips = HIP_STANDING, stand = 1) => {
      const scale = 1.06 + rand() * 0.1;
      const outfit = pickOutfit(rand, { teamColor, secondaryColor }, cold);
      people.push({ x, y: stand ? hips * scale : hips, z, yaw, stand, arms: 0, scale, outfit: { ...outfit, beer } });
    };

    // Chodci: na delší cestě jich je víc.
    for (const walk of walks) {
      const count = Math.round((walk.total / 9) * share);
      for (let i = 0; i < count; i++) {
        const walker = { walk, start: ((i + rand() * 0.8) / count) * walk.total * 2, side: (rand() - 0.5) * 1.5, speed: WALK_SPEED * (0.85 + rand() * 0.3) };
        add(0, 0, 0, rand() < 0.2);
        placeOnWalk(people[people.length - 1], walk, walker.start, walker.side);
        walkers.push(walker);
      }
    }

    // Fronta před výčepem: výdejní okno míří ke hřišti (-Z).
    if (refreshmentsLevel > 0) {
      const queue = Math.round(9 * share);
      for (let i = 0; i < queue; i++) add(pubX - 0.6 + (rand() - 0.5) * 0.5, pubZ - 3.8 - i * 0.85, Math.PI + (rand() - 0.5) * 0.6, false);
      // Kdo už má nalito, stojí vedle.
      for (let i = 0; i < Math.round(3 * share); i++) add(pubX - 3 - rand() * 1.5, pubZ - 4 - i * 1.3, rand() * Math.PI * 2, true);
    }

    // Zahrádka: dvě lavice u každého stolu (polohy stolů viz BeerGarden).
    const tables: Array<[number, number, number]> = [[-1.5, -1.2, 0.06], [-1.5, 1.2, -0.05], ...(isMobile ? [] : [[1.7, 0, Math.PI / 2] as [number, number, number]])];
    for (const [tx, tz, turn] of tables) {
      for (const bench of [-1, 1]) {
        for (const seat of [-0.7, 0, 0.7]) {
          if (rand() > share * 0.85) continue;
          const lx = seat + (rand() - 0.5) * 0.15;
          const lz = bench * 0.72;
          add(
            pubX + 5.5 + tx + lx * Math.cos(turn) + lz * Math.sin(turn),
            pubZ + 0.5 + tz - lx * Math.sin(turn) + lz * Math.cos(turn),
            turn + (bench < 0 ? Math.PI : 0) + (rand() - 0.5) * 0.4, rand() < 0.7, 0.5, 0,
          );
        }
      }
    }

    // Hloučky po dvou až čtyřech, čelem k sobě.
    for (const [x, z] of plan.chats.slice(0, Math.round(plan.chats.length * share))) {
      const size = 2 + Math.floor(rand() * 3);
      const turn = rand() * Math.PI;
      for (let i = 0; i < size; i++) {
        const a = turn + (i / size) * Math.PI * 2 + (rand() - 0.5) * 0.4;
        const r = 0.6 + size * 0.09;
        add(x + Math.sin(a) * r, z + Math.cos(a) * r, a + (rand() - 0.5) * 0.4, rand() < 0.45);
      }
    }
    return { people, walkers };
  }, [hasStands, attendanceRatio, isMobile, refreshmentsLevel, pubX, pubZ, teamColor, secondaryColor, cold]);

  if (mode === "training_day") return null;
  const motion = (pose: PersonPose, person: Person, index: number, time: number) => {
    const walker = walkers[index];
    if (!walker) return sway(pose, index, time);
    placeOnWalk(pose, walker.walk, walker.start + time * walker.speed, walker.side);
    pose.stride = Math.sin(time * STRIDE_RATE + index * 1.7);
    pose.y = person.y - Math.abs(pose.stride) * 0.025;
  };
  return <People people={people} motion={isMobile ? undefined : motion} />;
}
