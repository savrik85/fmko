"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { WINTER_THEME_EVENT } from "@/lib/winter-theme";

/**
 * Zimní výzdoba stávajícího rozhraní (prosinec až únor, k zimním barvám z globals.css):
 * sněžení jen v horní liště (na mobilu vůbec, přes obsah rušilo), rampouchy pod ní, sníh na spodní liště
 * a na širokém monitoru větev jehličí s baňkami v pravém horním rohu.
 * Všechno je jen kresba (pointer-events: none) a na rozložení nesahá.
 */

/**
 * Je zimní vzhled právě nasazený? Při prvním vykreslení vždy false
 * (server datum ani předvolbu nezná), hodnota se doplní až v prohlížeči.
 */
function useWinterTheme(): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const refresh = () => setActive(document.documentElement.dataset.season === "winter");
    refresh();
    window.addEventListener(WINTER_THEME_EVENT, refresh);
    return () => window.removeEventListener(WINTER_THEME_EVENT, refresh);
  }, []);
  return active;
}

/** Vločky jsou dané vzorcem, ne náhodou, ať se při překreslení nepřeskupí. */
const FLAKES = Array.from({ length: 28 }, (_, i) => ({
  left: (i * 37 + 3) % 100,
  size: 2 + (i % 3),
  opacity: 0.5 + (i % 3) * 0.15,
  duration: 7 + (i % 6) * 1.5,
  delay: (i * 1.7) % 15,
  drift: ((i % 5) - 2) * 7,
}));

const ICICLE_LENGTHS = [14, 7, 20, 9, 16, 6, 24, 10, 17, 8, 12, 22, 9, 15, 7, 19];
const ICICLE_WIDTH = 14;
const ICICLE_TILE = ICICLE_LENGTHS.length * ICICLE_WIDTH;

/** Spodní hrana pásu ledu s rampouchy pro jednu dlaždici vzoru (od x = 0, y = 5). */
const ICICLE_EDGE = ICICLE_LENGTHS.reduce((path, length, index) => {
  const x = index * ICICLE_WIDTH;
  const tip = 5 + length;
  return `${path}C${x + 4} 5 ${x + 6} ${5 + length * 0.45} ${x + 7} ${tip}C${x + 8} ${5 + length * 0.45} ${x + 10} 5 ${x + ICICLE_WIDTH} 5`;
}, "");
/** Výplň je uzavřený tvar, obrys jen spodní hrana: svislé okraje dlaždice by jinak dělaly švy. */
const ICICLE_FILL = `M0 -2V5${ICICLE_EDGE}V-2Z`;
const ICICLE_STROKE = `M0 5${ICICLE_EDGE}`;

interface Needle { x1: number; y1: number; x2: number; y2: number; dark: boolean }

/** Bod a směr na kvadratické křivce. */
function curvePoint(p0: [number, number], p1: [number, number], p2: [number, number], t: number) {
  const u = 1 - t;
  return {
    x: u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    y: u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    angle: Math.atan2(2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]), 2 * u * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0])),
  };
}

/** Jehličí podél větvičky: páry jehlic, ke špičce kratší. */
function needlesAlong(p0: [number, number], p1: [number, number], p2: [number, number], count: number, length: number): Needle[] {
  const needles: Needle[] = [];
  for (let i = 1; i <= count; i++) {
    const t = i / count;
    const point = curvePoint(p0, p1, p2, t);
    const reach = length * (1 - t * 0.45);
    for (const side of [-1, 1]) {
      const angle = point.angle + side * (0.85 + (i % 3) * 0.08);
      needles.push({
        x1: point.x, y1: point.y,
        x2: point.x + Math.cos(angle) * reach, y2: point.y + Math.sin(angle) * reach,
        dark: (i + (side > 0 ? 1 : 0)) % 2 === 0,
      });
    }
  }
  return needles;
}

/** Větev kreslená z levého horního rohu: hlavní prut a tři postranní větvičky. */
const TWIGS: { from: [number, number]; via: [number, number]; to: [number, number]; count: number; length: number }[] = [
  { from: [-8, -4], via: [70, 14], to: [176, 62], count: 52, length: 16 },
  { from: [34, 6], via: [52, 40], to: [58, 84], count: 26, length: 13 },
  { from: [78, 20], via: [110, 52], to: [118, 96], count: 26, length: 13 },
  { from: [64, 13], via: [104, 4], to: [150, 10], count: 24, length: 12 },
];
const NEEDLES = TWIGS.flatMap((twig) => needlesAlong(twig.from, twig.via, twig.to, twig.count, twig.length));
const needlePath = (dark: boolean) =>
  NEEDLES.filter((n) => n.dark === dark).map((n) => `M${n.x1.toFixed(1)} ${n.y1.toFixed(1)}L${n.x2.toFixed(1)} ${n.y2.toFixed(1)}`).join("");
const NEEDLES_DARK = needlePath(true);
const NEEDLES_LIGHT = needlePath(false);

function Bauble({ x, y, drop, r, color }: { x: number; y: number; drop: number; r: number; color: string }) {
  const cy = y + drop + r;
  return (
    <g>
      <path d={`M${x} ${y}V${y + drop}`} stroke="#8A7A4A" strokeWidth="0.8" />
      <rect x={x - 2} y={y + drop - 2.5} width="4" height="3.5" rx="1" fill="#C4A035" />
      <circle cx={x} cy={cy} r={r} fill={color} />
      <path d={`M${x - r * 0.55} ${cy - r * 0.2}a${r * 0.6} ${r * 0.6} 0 01${r * 0.5} -${r * 0.55}`} fill="none" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" opacity="0.6" />
    </g>
  );
}

/** Větev v pravém horním rohu obsahu; kresba je vedená zleva, proto zrcadlení. */
function SpruceBranch() {
  return (
    <svg width="260" height="169" viewBox="-8 -6 200 130" aria-hidden="true"
      className="absolute top-0 right-0 -scale-x-100">
      {TWIGS.map((twig) => (
        <path key={twig.to.join()} d={`M${twig.from.join(" ")}Q${twig.via.join(" ")} ${twig.to.join(" ")}`}
          fill="none" stroke="#5B3A29" strokeWidth="2.2" strokeLinecap="round" />
      ))}
      <path d={NEEDLES_DARK} stroke="#1B4226" strokeWidth="1.5" strokeLinecap="round" />
      <path d={NEEDLES_LIGHT} stroke="#2F6B3C" strokeWidth="1.5" strokeLinecap="round" />
      {/* Sníh napadaný na větvi */}
      <g fill="#fff" stroke="#B5C6DA" strokeWidth="0.7">
        <path d="M18 0c6 -6 16 -6 22 -1c6 -3 13 0 15 5c-12 2 -26 0 -37 -4z" />
        <path d="M84 16c5 -6 14 -6 19 -1c5 -2 10 1 11 5c-10 2 -21 0 -30 -4z" />
        <path d="M132 34c4 -5 11 -5 15 -1c4 -1 8 2 8 5c-8 1 -16 0 -23 -4z" />
        <path d="M98 0c4 -4 10 -4 14 -1c3 -1 7 1 7 4c-7 1 -14 0 -21 -3z" />
      </g>
      <Bauble x={57} y={84} drop={7} r={7.5} color="#C8362B" />
      <Bauble x={118} y={96} drop={6} r={6} color="#D4B445" />
      <Bauble x={150} y={52} drop={9} r={6.5} color="#C8362B" />
    </svg>
  );
}

/** Sněžení, rampouchy a větev. Patří do sloupce s horní lištou a obsahem (rodič `relative`). */
export function WinterAppDecor() {
  const winter = useWinterTheme();
  if (!winter) return null;
  return (
    <>
      <div className="winter-snowfall" aria-hidden="true">
        {FLAKES.map((flake, index) => (
          <span
            key={index}
            className="winter-flake"
            style={{
              left: `${flake.left}%`,
              width: flake.size,
              height: flake.size,
              animationDuration: `${flake.duration}s`,
              animationDelay: `-${flake.delay}s`,
              "--flake-opacity": flake.opacity,
              "--flake-drift": `${flake.drift}px`,
            } as CSSProperties}
          />
        ))}
      </div>
      <div className="winter-under-bar" aria-hidden="true">
        <svg width="100%" height="32" className="winter-icicles absolute inset-x-0 top-0 block">
          <defs>
            <linearGradient id="winter-ice" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff" />
              <stop offset="0.25" stopColor="#F2F7FC" />
              <stop offset="1" stopColor="#A9C6E4" />
            </linearGradient>
            <pattern id="winter-icicles" width={ICICLE_TILE} height="32" patternUnits="userSpaceOnUse">
              <path d={ICICLE_FILL} fill="url(#winter-ice)" />
              <path d={ICICLE_STROKE} fill="none" stroke="#8FAAC8" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="32" fill="url(#winter-icicles)" />
        </svg>
        <div className="hidden xl:block">
          <SpruceBranch />
        </div>
      </div>
    </>
  );
}

/** Sníh napadaný na spodní liště (mobil). Rodič musí být `relative` nebo `fixed`. */
export function WinterNavSnow() {
  const winter = useWinterTheme();
  if (!winter) return null;
  return (
    <svg aria-hidden="true" width="100%" height="10" viewBox="0 0 320 10" preserveAspectRatio="none"
      className="absolute left-3 right-3 -top-[8px] w-[calc(100%-1.5rem)] pointer-events-none">
      <path d="M2 10C4 5 14 3 26 5S52 1 70 3s30 4 46 2 30 -4 48 -2 30 4 46 2 28 -4 44 -2 30 0 36 4 4 3 2 6Z"
        fill="#fff" stroke="#B5C6DA" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
