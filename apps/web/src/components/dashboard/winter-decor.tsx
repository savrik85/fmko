"use client";

import type { CSSProperties } from "react";
import { useWinterDecor, winterGreetingText, type AdventState } from "@/lib/winter-decor";

/**
 * Zimní výzdoba: kreslený pruh na Domů se zasněženou vesnicí ve stylu ladovské zimy.
 * Kostelík, hospoda, pár chalup a hřiště pod sněhem se sněhulákem v brance.
 * Zbytek aplikace zůstává bez výzdoby. Mimo zimu se nevykreslí vůbec.
 *
 * Kresba má poměr 1200 × 180 a na užší obrazovce se ořízne ze stran (xMidYMax slice),
 * proto je to hlavní (kostel, hospoda, branka) uprostřed mezi x = 350 a 850.
 */

const INK = "#2A2420";
const WALL = "#F1E6CB";
const WINDOW = "#F5CF5A";
const SPRUCE = "#1F4A2A";
const FAR = "#24395A";

/** Vločky jsou dané vzorcem, ne náhodou, ať se při překreslení nepřeskupí. */
const FLAKES = Array.from({ length: 28 }, (_, i) => ({
  left: (i * 37 + 5) % 100,
  size: 2 + (i % 4),
  opacity: 0.55 + (i % 3) * 0.15,
  duration: 9 + (i % 6) * 1.6,
  delay: (i * 1.9) % 14,
  drift: ((i % 5) - 2) * 9,
}));

const STARS: [number, number, number][] = [
  [60, 22, 1.1], [150, 46, 0.9], [235, 18, 1.2], [330, 40, 0.9], [405, 14, 1], [455, 52, 0.8],
  [585, 22, 1.1], [650, 44, 0.9], [735, 16, 1.2], [800, 58, 0.8], [865, 26, 1], [1010, 20, 1.1],
  [1075, 54, 0.9], [1140, 30, 1.2], [1180, 66, 0.8],
];

/** Smrček se sněhem na větvích; `far` je jen silueta lesa v dálce. */
function Spruce({ x, y, scale = 1, far = false }: { x: number; y: number; scale?: number; far?: boolean }) {
  const tiers = [
    { tree: "0,-19 -15,0 15,0", snow: "0,-19 -8.3,-8.5 -4,-10 0,-7.5 4,-10 8.3,-8.5" },
    { tree: "0,-30 -12,-11 12,-11", snow: "0,-30 -6.6,-19.5 -3,-21 0,-18.5 3,-21 6.6,-19.5" },
    { tree: "0,-40 -9,-24 9,-24", snow: "0,-40 -5,-31 -2,-32.5 0,-30.5 2,-32.5 5,-31" },
  ];
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      {!far && <rect x="-1.5" y="-1" width="3" height="5" fill="#5B3A29" />}
      {tiers.map((tier) => (
        <g key={tier.tree}>
          <polygon points={tier.tree} fill={far ? FAR : SPRUCE} stroke={far ? "none" : INK} strokeWidth="0.8" strokeLinejoin="round" />
          {!far && <polygon points={tier.snow} fill="#fff" />}
        </g>
      ))}
    </g>
  );
}

/** Chalupa se sedlovou střechou pod sněhem. `y` je pata zdi. */
function Cottage({ x, y, width, height, windows, chimney = false }: {
  x: number; y: number; width: number; height: number; windows: number[]; chimney?: boolean;
}) {
  const top = y - height;
  const peak = top - width * 0.42;
  const chimneyX = x + width * 0.68;
  return (
    <g stroke={INK} strokeWidth="1.2" strokeLinejoin="round">
      {chimney && (
        <>
          <path d={`M${chimneyX + 4} ${peak + 2}c-5 -6 4 -10 0 -16s4 -9 1 -14`} fill="none" stroke="#DCE4EE" strokeWidth="2.6" strokeLinecap="round" opacity="0.55" />
          <rect x={chimneyX} y={peak + 4} width="8" height="14" fill="#7A4B36" />
          <rect x={chimneyX - 1.5} y={peak + 2} width="11" height="3.5" rx="1.5" fill="#fff" strokeWidth="0.8" />
        </>
      )}
      <rect x={x} y={top} width={width} height={height} fill={WALL} />
      <polygon points={`${x - 5},${top} ${x + width / 2},${peak} ${x + width + 5},${top}`} fill="#fff" />
      {windows.map((offset) => (
        <g key={offset}>
          <rect x={x + offset} y={top + 7} width="9" height="9" fill={WINDOW} strokeWidth="1" />
          <path d={`M${x + offset + 4.5} ${top + 7}v9M${x + offset} ${top + 11.5}h9`} strokeWidth="0.7" />
        </g>
      ))}
    </g>
  );
}

function Church() {
  return (
    <g stroke={INK} strokeWidth="1.2" strokeLinejoin="round">
      {/* Loď */}
      <rect x="520" y="104" width="60" height="38" fill="#F7F0DE" />
      <polygon points="515,104 550,83 585,104" fill="#fff" />
      <path d="M534 130v-11a4 4 0 018 0v11zM558 130v-11a4 4 0 018 0v11z" fill={WINDOW} strokeWidth="1" />
      {/* Věž s bání */}
      <rect x="500" y="74" width="22" height="68" fill="#F7F0DE" />
      <path d="M499 74C492 62 506 60 511 48C516 60 530 62 523 74Z" fill="#8A3B2E" />
      <path d="M504.5 63C507 58 509 54 511 48C513 54 515 58 517.5 63C514 60.5 508 60.5 504.5 63Z" fill="#fff" stroke="none" />
      <path d="M511 48v-10M507.5 41.500h7" strokeLinecap="round" />
      <path d="M507 102v-9a4 4 0 018 0v9z" fill={WINDOW} strokeWidth="1" />
      <rect x="497.5" y="72.5" width="27" height="3.5" rx="1.5" fill="#fff" strokeWidth="0.8" />
    </g>
  );
}

function Pub() {
  return (
    <g stroke={INK} strokeWidth="1.2" strokeLinejoin="round">
      <path d="M668 76c-5 -6 4 -10 0 -16s4 -9 1 -14" fill="none" stroke="#DCE4EE" strokeWidth="2.8" strokeLinecap="round" opacity="0.55" />
      <rect x="663" y="78" width="9" height="14" fill="#7A4B36" />
      <rect x="661.5" y="76" width="12" height="3.5" rx="1.5" fill="#fff" strokeWidth="0.8" />
      <rect x="604" y="110" width="84" height="32" fill="#EAD9B0" />
      <polygon points="597,110 612,90 680,90 695,110" fill="#fff" />
      {[614, 634].map((x) => (
        <g key={x}>
          <rect x={x} y="118" width="12" height="11" fill={WINDOW} strokeWidth="1" />
          <path d={`M${x + 6} 118v11M${x} 123.500h12`} strokeWidth="0.7" />
        </g>
      ))}
      <rect x="658" y="120" width="13" height="22" fill="#5B3A29" />
      {/* Lucerna nade dveřmi */}
      <circle cx="664.5" cy="115" r="9" fill={WINDOW} stroke="none" opacity="0.22" />
      <circle cx="664.5" cy="115" r="2.6" fill={WINDOW} strokeWidth="0.8" />
    </g>
  );
}

/** Branka pod sněhem a sněhulák, který v ní přes zimu chytá. */
function GoalWithSnowman() {
  const netX = [735, 745, 755, 765, 775, 785];
  const netY = [131, 140, 149, 158];
  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      <g stroke="#8DA0B8" strokeWidth="0.7" opacity="0.55">
        {netX.map((x) => <path key={x} d={`M${x} 123V166`} />)}
        {netY.map((y) => <path key={y} d={`M725 ${y}H795`} />)}
      </g>
      <path d="M725 167V122H795V167" fill="none" stroke="#3D3830" strokeWidth="2.6" />
      <rect x="722" y="116.5" width="76" height="5.5" rx="2.75" fill="#fff" stroke="#A9B8CB" strokeWidth="0.8" />

      <g stroke={INK} strokeWidth="1.2">
        <path d="M754 143.500l-13 -8.500M766 143.500l13 -8.5" stroke="#4A3526" strokeWidth="1.5" fill="none" />
        <circle cx="760" cy="157" r="9.5" fill="#fff" />
        <circle cx="760" cy="144" r="6.8" fill="#fff" />
        <circle cx="760" cy="134.2" r="4.8" fill="#fff" />
        {/* Hrnec na hlavě */}
        <path d="M755.5 130.500v-5h9v5zM753.5 130.600h13" fill={INK} />
        <path d="M754.8 139.200q5.2 3 10.4 0" fill="none" stroke="#D94032" strokeWidth="2.2" />
        <path d="M764 140.500l1.8 5.5" fill="none" stroke="#D94032" strokeWidth="2" />
        <polygon points="760,134.8 766.5,136 760,137" fill="#E07B2A" strokeWidth="0.6" />
      </g>
      <g fill={INK}>
        <circle cx="758.3" cy="133.2" r="0.75" />
        <circle cx="761.7" cy="133.2" r="0.75" />
        <circle cx="760" cy="142.5" r="0.85" />
        <circle cx="760" cy="146.5" r="0.85" />
      </g>
    </g>
  );
}

function VillageScene() {
  return (
    <svg viewBox="0 0 1200 180" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 w-full h-full" aria-hidden="true">
      <defs>
        <linearGradient id="winter-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#16233D" />
          <stop offset="1" stopColor="#3A5886" />
        </linearGradient>
      </defs>
      <rect width="1200" height="180" fill="url(#winter-sky)" />
      {STARS.map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="#fff" opacity="0.8" />)}
      <circle cx="930" cy="54" r="26" fill="#F6EDCA" opacity="0.12" />
      <circle cx="930" cy="54" r="14" fill="#F6EDCA" />

      {/* Kopce a les v dálce */}
      <path d="M0 118Q150 84 320 106T640 98T960 104T1200 88V180H0Z" fill="#B4C5DC" />
      {[30, 52, 78, 104, 250, 276, 300, 978, 1002, 1090, 1116, 1144, 1172].map((x, i) => (
        <Spruce key={x} x={x} y={112 - (i % 3) * 3} scale={0.55 + (i % 2) * 0.12} far />
      ))}
      <path d="M0 134Q200 114 420 126T800 122T1200 130V180H0Z" fill="#E3EAF3" />

      {/* Vesnice */}
      <Spruce x={66} y={144} scale={1.15} />
      <Spruce x={96} y={146} scale={0.85} />
      <Cottage x={126} y={142} width={46} height={24} windows={[8, 28]} chimney />
      <Cottage x={204} y={144} width={40} height={22} windows={[15]} />
      <Spruce x={288} y={146} scale={1} />
      <Spruce x={318} y={144} scale={1.25} />
      <Cottage x={362} y={143} width={40} height={22} windows={[8, 23]} />
      <Cottage x={420} y={142} width={48} height={26} windows={[9, 29]} chimney />
      <Church />
      <Pub />
      {/* Holý strom za hřištěm */}
      <path d="M826 142v-30M826 126l-11 -13M826 119l10 -12M826 112l-6 -10M826 112l6 -11M815 113l-6 -3M836 107l6 -2" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />
      <Cottage x={862} y={143} width={44} height={24} windows={[8, 26]} chimney />
      <Spruce x={936} y={146} scale={1.1} />
      <Cottage x={972} y={142} width={42} height={22} windows={[16]} />
      <Cottage x={1036} y={144} width={58} height={28} windows={[10, 38]} chimney />
      <Spruce x={1128} y={146} scale={1.3} />
      <Spruce x={1162} y={144} scale={0.9} />

      {/* Hřiště pod sněhem */}
      <path d="M0 146C150 136 300 140 450 142S750 134 900 140S1100 146 1200 138V180H0Z" fill="#fff" />
      <GoalWithSnowman />
      <g stroke={INK} strokeWidth="1.1" strokeLinejoin="round">
        <circle cx="702" cy="161" r="5.2" fill="#fff" />
        <polygon points="702,158.3 704.4,160.1 703.5,162.9 700.5,162.9 699.6,160.1" fill={INK} strokeWidth="0.4" />
        <path d="M840 170V146" strokeWidth="1.5" strokeLinecap="round" />
        <polygon points="840,146 852,150 840,154" fill="#D94032" />
      </g>
      <path d="M0 170C200 160 400 174 600 166S1000 172 1200 162V180H0Z" fill="#EEF2F8" />
    </svg>
  );
}

/** Pruh se zimní vesnicí na Domů. Mimo zimu a po vypnutí v Nastavení nic. */
export function WinterVillageBanner() {
  const decor = useWinterDecor();
  if (!decor) return null;
  return <WinterVillage advent={decor.advent} />;
}

/** Samotná kresba; `advent` přidá popisek (adventní týden, Vánoce, PF). */
export function WinterVillage({ advent }: { advent: AdventState | null }) {
  return (
    <div className="winter-scene relative overflow-hidden rounded-card shadow-card h-[120px] sm:h-[160px] lg:h-[176px]"
      role="img" aria-label="Zasněžená vesnice s kostelíkem, hospodou a hřištěm pod sněhem">
      <VillageScene />
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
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
      {advent && (
        <div className="winter-greeting absolute left-3 top-2.5 sm:left-5 sm:top-4 font-heading font-[800] text-white text-base sm:text-xl leading-none">
          {winterGreetingText(advent)}
        </div>
      )}
    </div>
  );
}
