"use client";

import { memo, useId, type ReactNode } from "react";
import type { HallVenue } from "./types";
import { COURT, GOAL, VIEW, WALL_Y } from "./stage";

/** Kulisa halového zápasu: zeď, palubovka a vánoční výzdoba. Každá hala vypadá jinak, věci na zdi odpovídají PROPS ve scenes.ts. */

interface Look { wall: string; low: string; floor: string; seam: string; line: string; floorKind: "wood" | "plastic" | "sand" }
const LOOKS: Record<HallVenue, Look> = {
  sokol_hall: { wall: "#EFE3C8", low: "#6E7F5B", floor: "#C08349", seam: "#8E5A2B", line: "#FFFFFF", floorKind: "wood" },
  school_gym: { wall: "#E3EEEA", low: "#8DB9AE", floor: "#D9A866", seam: "#A97A3C", line: "#FFFFFF", floorKind: "wood" },
  bubble: { wall: "#DCEAF3", low: "#C3D8E6", floor: "#2F8577", seam: "#256B60", line: "#FFFFFF", floorKind: "plastic" },
  culture_house: { wall: "#7A4A35", low: "#5A3324", floor: "#B8712F", seam: "#7E4717", line: "#FFF3D6", floorKind: "wood" },
  riding_hall: { wall: "#9A7048", low: "#7C5633", floor: "#D2B380", seam: "#B89560", line: "#FFFFFF", floorKind: "sand" },
  main_hall: { wall: "#243447", low: "#1B2838", floor: "#3C7FB8", seam: "#2F6A9C", line: "#FFFFFF", floorKind: "plastic" },
};
const BULBS = ["#FFD34D", "#E5484D", "#4CC38A", "#5EB1EF", "#F76B15"];

/** Sníh za oknem: tečky padají pořád dokola. */
function Snow({ x, y, width, height, seed }: { x: number; y: number; width: number; height: number; seed: number }) {
  return (
    <>{Array.from({ length: 7 }, (_, i) => {
      const cx = x + ((i * 37 + seed * 13) % 100) / 100 * width, duration = 3.4 + ((i * 7 + seed) % 5) * 0.6;
      return (
        <circle key={i} cx={cx} cy={y} r={0.28 + (i % 3) * 0.09} fill="#fff">
          <animate attributeName="cy" from={y} to={y + height} dur={`${duration}s`} begin={`${-i * 0.8}s`} repeatCount="indefinite" />
        </circle>
      );
    })}</>
  );
}

function Window({ x, y, width, height, arched = false, seed }: { x: number; y: number; width: number; height: number; arched?: boolean; seed: number }) {
  const r = arched ? width / 2 : 0.6;
  const shape = `M${x} ${y + height} V${y + r} ${arched ? `A${r} ${r} 0 0 1 ${x + width} ${y + r}` : `V${y} H${x + width}`} V${y + height} Z`;
  return (
    <g>
      <path d={shape} fill="#14233F" stroke="#fff" strokeWidth="0.9" />
      <Snow x={x + 0.6} y={y + 1} width={width - 1.2} height={height - 1.4} seed={seed} />
      <path d={`M${x + width / 2} ${y} V${y + height} M${x} ${y + height * 0.55} H${x + width}`} stroke="#fff" strokeWidth="0.5" />
      <path d={`M${x} ${y + height} q${width / 4} -1.6 ${width / 2} -0.5 t${width / 2} 0.2 V${y + height} Z`} fill="#fff" />
    </g>
  );
}

function Garland() {
  const spans = [0, 32, 64, 96, 128];
  return (
    <g>
      {spans.map((x) => <path key={x} d={`M${x} 2 Q${x + 16} 9 ${x + 32} 2`} fill="none" stroke="#1F5B3A" strokeWidth="1.1" />)}
      {spans.flatMap((x, s) => [0.14, 0.32, 0.5, 0.68, 0.86].map((u, i) => (
        <circle key={`${x}-${u}`} className="christmas-bulb" style={{ animationDelay: `${((s * 5 + i) % 5) * -0.48}s` }} cx={x + 32 * u} cy={2 + 14 * u * (1 - u) + 0.9} r="0.85" fill={BULBS[(s + i) % BULBS.length]} />
      )))}
    </g>
  );
}

function Tree() {
  const lights = [[8, 33], [14, 32], [11, 29], [7, 27], [15, 27], [11, 23.5], [9, 21], [13.4, 20.4]];
  return (
    <g>
      <ellipse cx="11" cy="42.6" rx="9" ry="1.5" fill="rgba(20,12,4,0.22)" />
      <rect x="9.8" y="37" width="2.4" height="5" fill="#6B4423" />
      <path d="M11 13 L16.4 22.5 H13.9 L18.6 30 H15.6 L20.4 38.4 H1.6 L6.4 30 H3.4 L8.1 22.5 H5.6 Z" fill="#1F6B43" />
      <path d="M11 13 L16.4 22.5 H13.9 L18.6 30 H15.6 L20.4 38.4 H11 Z" fill="#185637" />
      <path d="M5 24.8 Q11 28 16.6 24 M3.6 33 Q11 36.6 18.4 32" fill="none" stroke="#F0C869" strokeWidth="0.6" />
      {lights.map(([x, y], i) => <circle key={i} className="christmas-bulb" style={{ animationDelay: `${i * -0.35}s` }} cx={x} cy={y} r="0.95" fill={BULBS[i % BULBS.length]} />)}
      <path d="M11 9.6 L12 12 L14.6 12.2 L12.6 13.9 L13.2 16.4 L11 15 L8.8 16.4 L9.4 13.9 L7.4 12.2 L10 12 Z" fill="#FFD34D" />
      <rect x="1.4" y="38.6" width="5" height="4" rx="0.4" fill="#C5283D" /><path d="M3.9 38.6 V42.6 M1.4 40.4 H6.4" stroke="#F0C869" strokeWidth="0.7" />
      <rect x="14.6" y="39.4" width="4.4" height="3.4" rx="0.4" fill="#2F6DA8" /><path d="M16.8 39.4 V42.8" stroke="#fff" strokeWidth="0.7" />
    </g>
  );
}

function Buffet() {
  return (
    <g>
      <rect x="141" y="13" width="17" height="4.6" rx="0.7" fill="#7A1F2B" />
      <text x="149.5" y="16.5" textAnchor="middle" fontSize="3.3" fontWeight="800" fill="#FFE9B8">BUFET</text>
      <rect x="141" y="18" width="17" height="11" fill="#2A1A12" />
      <rect x="143" y="22" width="5" height="5" rx="0.8" fill="#B9C2C8" /><path d="M144.2 21 q1 -1.6 0 -3 M146.4 21 q1 -1.6 0 -3" fill="none" stroke="#fff" strokeOpacity="0.75" strokeWidth="0.45"><animate attributeName="stroke-opacity" values="0.2;0.8;0.2" dur="2.4s" repeatCount="indefinite" /></path>
      <circle cx="153" cy="22.6" r="1.9" fill="#F2CFB6" /><path d="M150.9 22 a2.1 2.1 0 0 1 4.2 0 Z" fill="#fff" /><rect x="150.6" y="24.4" width="4.8" height="4" rx="1.4" fill="#fff" />
      <rect x="139.8" y="28" width="19.4" height="13" fill="#9B5B33" /><rect x="139.2" y="27.2" width="20.6" height="1.8" rx="0.5" fill="#C98B52" />
      <path d="M142 34 h5 M142 37 h5" stroke="#F4E3C1" strokeWidth="0.5" /><circle cx="153" cy="35" r="2.4" fill="#F0C869" /><path d="M151.5 35 h3 M153 33.5 v3" stroke="#9B5B33" strokeWidth="0.5" />
    </g>
  );
}

/** Stůl časomíry pod tabulí: mísa salátu, betlém a uprostřed místo na vanu s kaprem. */
function ScorersTable() {
  return (
    <g>
      <rect x="64" y="31.4" width="32" height="8.4" fill="#F7F3EA" /><path d="M64 36.6 H96" stroke="#C5283D" strokeWidth="1.1" strokeDasharray="1.6 1.2" />
      <rect x="63.2" y="30.4" width="33.6" height="1.6" rx="0.5" fill="#8B5A33" />
      <path d="M65.4 27.4 h7.4 a3.7 3.4 0 0 1 -7.4 0 Z" fill="#5EA2C8" /><ellipse cx="69.1" cy="27.4" rx="3.7" ry="1.2" fill="#F6E7A8" />
      <circle cx="67.6" cy="27.2" r="0.4" fill="#4C9A4A" /><circle cx="69.4" cy="27.6" r="0.4" fill="#E07B39" /><circle cx="70.8" cy="27.1" r="0.4" fill="#4C9A4A" />
      <path d="M86.4 30.4 V26 L91 23 L95.6 26 V30.4 Z" fill="#7B5230" /><path d="M85.6 26.4 L91 22.6 L96.4 26.4" fill="none" stroke="#C99B5B" strokeWidth="0.9" />
      <circle cx="91" cy="21.6" r="0.8" fill="#FFD34D" /><ellipse cx="91" cy="29.4" rx="1.4" ry="0.7" fill="#FCE7B2" /><circle cx="88.4" cy="28.6" r="0.9" fill="#5B7DB1" /><ellipse cx="93.8" cy="29.3" rx="1.1" ry="0.8" fill="#fff" /><circle cx="94.8" cy="28.8" r="0.45" fill="#333" />
    </g>
  );
}

function Banner({ x, y, width, text, fill, color }: { x: number; y: number; width: number; text: string; fill: string; color: string }) {
  return (
    <g>
      <rect x={x} y={y} width={width} height="5.4" rx="0.5" fill={fill} />
      <text x={x + width / 2} y={y + 3.95} textAnchor="middle" fontSize="3.5" fontWeight="800" letterSpacing="0.25" fill={color}>{text}</text>
    </g>
  );
}

const Banners = ({ y = 21 }: { y?: number }) => (
  <>
    <Banner x={26} y={y} width={34} text="O ZLATÉHO KAPRA" fill="#0F3D4C" color="#F0C869" />
    <Banner x={100} y={y} width={34} text="BLATENSKÁ RYBA" fill="#1D5FA8" color="#FFFFFF" />
  </>
);

const VENUE_WALLS: Record<HallVenue, () => ReactNode> = {
  sokol_hall: () => (
    <>
      <rect width={VIEW.width} height="4.2" fill="#6B4527" />
      {[14, 40, 66, 92, 118, 144].map((x) => <path key={x} d={`M${x} 0 h5 v5.4 h-5 Z`} fill="#54351D" />)}
      {[26, 40, 54].map((x, i) => <Window key={x} x={x} y={8} width={8} height={12} arched seed={i} />)}
      {[98, 112, 126].map((x, i) => <Window key={x} x={x} y={8} width={8} height={12} arched seed={i + 3} />)}
      <text x="73" y="25.4" textAnchor="middle" fontSize="4.2" fontWeight="800" fill="#8C2F2B" letterSpacing="0.4">TUŽME SE!</text>
      <Banners y={22.4} />
    </>
  ),
  school_gym: () => (
    <>
      <rect x="24" y="3" width="112" height="5" fill="#14233F" /><Snow x={24} y={3} width={112} height={5} seed={2} />
      {Array.from({ length: 9 }, (_, i) => <path key={i} d={`M${24 + i * 14} 3 v5`} stroke="#fff" strokeWidth="0.8" />)}
      {[24, 31.5, 39].map((x) => (
        <g key={x}><rect x={x} y="9.6" width="7" height="25" fill="#D8B483" />{Array.from({ length: 11 }, (_, i) => <path key={i} d={`M${x + 0.6} ${11 + i * 2.2} h5.8`} stroke="#8D6231" strokeWidth="0.75" />)}<path d={`M${x} 9.6 v25 M${x + 7} 9.6 v25`} stroke="#7A5128" strokeWidth="0.8" /></g>
      ))}
      {[52, 57].map((x) => <g key={x}><path d={`M${x} 3 V31`} stroke="#C9A56B" strokeWidth="0.9" /><circle cx={x} cy="31.4" r="0.9" fill="#A9824A" /></g>)}
      <rect x="112" y="9.4" width="12" height="8" rx="0.4" fill="#fff" stroke="#C5283D" strokeWidth="0.6" /><rect x="116" y="12.6" width="4" height="3" fill="none" stroke="#C5283D" strokeWidth="0.5" />
      <ellipse cx="118" cy="17.6" rx="2.6" ry="0.8" fill="none" stroke="#E5582B" strokeWidth="0.8" /><path d="M115.5 17.8 L116.6 21.6 M120.5 17.8 L119.4 21.6 M118 18.4 V21.8" stroke="#fff" strokeWidth="0.4" />
      <path d="M127 41 L128.6 30 H135.4 L137 41 Z" fill="#C28C4E" stroke="#7A5128" strokeWidth="0.5" /><path d="M127.6 37.2 h8.8 M128.2 33.6 h7.6" stroke="#7A5128" strokeWidth="0.5" /><rect x="128" y="28.6" width="8" height="2" rx="0.8" fill="#6B3B22" />
      <Banner x={98} y={23} width={27} text="BLATENSKÁ RYBA" fill="#1D5FA8" color="#FFFFFF" />
    </>
  ),
  bubble: () => (
    <>
      {[0, 20, 40, 60, 80, 100, 120, 140].map((x) => <path key={x} d={`M${x} ${WALL_Y} C${x} 14 ${x + 4} 4 ${x + 10} 0 M${x + 20} ${WALL_Y} C${x + 20} 14 ${x + 16} 4 ${x + 10} 0`} fill="none" stroke="#A9C5D8" strokeWidth="0.9" />)}
      <g opacity="0.55"><Snow x={24} y={6} width={40} height={24} seed={1} /><Snow x={96} y={6} width={42} height={24} seed={4} /></g>
      <rect x="98" y="10" width="15" height="7" rx="1" fill="#17324A" /><text x="105.5" y="15" textAnchor="middle" fontSize="4.2" fontWeight="800" fill="#8FD6FF">8 °C</text>
      <rect x="52" y="11" width="9" height="6" rx="0.8" fill="#E0733A" /><path d="M53 13 h7 M53 15 h7" stroke="#7A2F10" strokeWidth="0.6" /><path d="M51 14 q-3 1 -5 0" stroke="#F2A97F" strokeWidth="0.5" fill="none" />
      <Banners y={20.6} />
    </>
  ),
  culture_house: () => (
    <>
      <rect x="96" y="6" width="42" height="29" fill="#2A1410" />
      <path d="M96 6 h42 v4 q-3.5 3 -7 0 t-7 0 t-7 0 t-7 0 t-7 0 t-7 0 Z" fill="#A61E2D" />
      <path d="M96 8 q8 10 3 27 h-3 Z M138 8 q-8 10 -3 27 h3 Z" fill="#8E1826" />
      {[102, 108, 114, 120, 126, 132].map((x) => <path key={x} d={`M${x} 10 q1.6 12 0 25`} stroke="#6F111D" strokeWidth="2.6" fill="none" />)}
      <path d="M95 5 h44 v2 h-44 Z" fill="#D9A73A" /><path d="M94.6 5 v30 M139.4 5 v30" stroke="#D9A73A" strokeWidth="1.4" />
      <path d="M62 0 V6" stroke="#ddd" strokeWidth="0.4" /><circle cx="62" cy="9" r="3.2" fill="#D7DEE6" /><path d="M59 8 h6 M59 10 h6 M60.4 6.4 v5.2 M62 5.8 v6.4 M63.6 6.4 v5.2" stroke="#8D9AA8" strokeWidth="0.35" />
      {[[40, 26, "#FFD34D"], [84, 24, "#E98BFF"], [52, 32, "#8FD6FF"]].map(([x, y, c], i) => <circle key={i} className="christmas-bulb" style={{ animationDelay: `${i * -0.7}s` }} cx={x as number} cy={y as number} r="1.4" fill={c as string} opacity="0.6" />)}
      <rect x="26" y="8" width="11" height="12" fill="#F4E3C1" /><text x="31.5" y="12.4" textAnchor="middle" fontSize="2.3" fontWeight="800" fill="#A61E2D">HASIČSKÝ</text><text x="31.5" y="15.4" textAnchor="middle" fontSize="2.6" fontWeight="800" fill="#A61E2D">PLES</text><path d="M28.5 17.6 h6" stroke="#A61E2D" strokeWidth="0.4" />
      <Window x={42} y={7} width={9} height={12} seed={2} />
      <Banner x={26} y={22} width={34} text="O ZLATÉHO KAPRA" fill="#0F3D4C" color="#F0C869" />
      <Banner x={102} y={24.6} width={30} text="BLATENSKÁ RYBA" fill="#1D5FA8" color="#FFFFFF" />
    </>
  ),
  riding_hall: () => (
    <>
      {Array.from({ length: 27 }, (_, i) => <path key={i} d={`M${i * 6} 0 V${WALL_Y}`} stroke="#7E5933" strokeWidth="0.5" />)}
      <path d="M0 6 L40 0 M160 6 L120 0" stroke="#5F4023" strokeWidth="2.6" /><rect y="0" width={VIEW.width} height="1.6" fill="#5F4023" />
      {[26, 44].map((x, i) => <Window key={x} x={x} y={7} width={13} height={9} seed={i} />)}
      <Window x={98} y={7} width={13} height={9} seed={5} />
      <rect x="118" y="8" width="17" height="27" fill="#2B1B10" />
      <g>
        <animateTransform attributeName="transform" type="translate" values="0 0; 0 0; -1.4 1; 0 0; 0 0" dur="6s" repeatCount="indefinite" />
        <path d="M133 34 Q134 20 128.6 15.4 L127.4 11.4 L125.8 14.4 Q121.4 16.6 119.4 22.6 Q119 25.4 121.6 25.6 Q124.4 25.4 126 23 Q125.6 30 123.6 34 Z" fill="#8A5630" />
        <path d="M128.4 15 Q133.6 18 133.6 29" fill="none" stroke="#3A2213" strokeWidth="1.8" /><circle cx="125.4" cy="18.4" r="0.6" fill="#120A05" /><circle cx="120.6" cy="23.6" r="0.35" fill="#120A05" /><path d="M126 14.6 L124.8 19.6 L125.4 21" stroke="#fff" strokeWidth="0.8" fill="none" />
      </g>
      <rect x="117.4" y="26" width="18.2" height="10" fill="#A97845" /><path d="M117.4 26 L135.6 36 M135.6 26 L117.4 36" stroke="#7E5933" strokeWidth="0.9" /><rect x="117.4" y="25.2" width="18.2" height="1.5" fill="#5F4023" />
      <rect x="99" y="32" width="8" height="5" rx="0.6" fill="#E3C15B" /><path d="M99 34.4 h8 M101.6 32 v5 M104.4 32 v5" stroke="#B4933A" strokeWidth="0.4" />
      <Banner x={26} y={19} width={34} text="O ZLATÉHO KAPRA" fill="#0F3D4C" color="#F0C869" />
      <Banner x={97} y={19} width={20} text="BLATENSKÁ" fill="#1D5FA8" color="#FFFFFF" />
    </>
  ),
  main_hall: () => (
    <>
      {[[17, "#33475C"], [24, "#2C3E52"], [31, "#263648"]].map(([y, fill]) => <rect key={y as number} x="22" y={y as number} width="116" height="8" fill={fill as string} />)}
      <path d="M22 17 H138 M22 24 H138 M22 31 H138" stroke="#4B637B" strokeWidth="0.6" />
      <Banner x={24} y={8.4} width={38} text="O ZLATÉHO KAPRA" fill="#0F3D4C" color="#F0C869" />
      <Banner x={98} y={8.4} width={38} text="BLATENSKÁ RYBA" fill="#1D5FA8" color="#FFFFFF" />
      {[30, 55, 105, 130].map((x) => <path key={x} d={`M${x - 3} 0 h6 l9 34 h-24 Z`} fill="#fff" opacity="0.05" />)}
    </>
  ),
};

function Floor({ look, prefix }: { look: Look; prefix: string }) {
  return (
    <g>
      <rect y={WALL_Y} width={VIEW.width} height={VIEW.height - WALL_Y} fill={look.floor} />
      {look.floorKind === "wood" && (
        <g stroke={look.seam} strokeOpacity="0.35" strokeWidth="0.22">
          {Array.from({ length: 17 }, (_, i) => { const y = WALL_Y + (i / 16) ** 1.25 * 65; return <path key={i} d={`M0 ${y} H160`} />; })}
          {Array.from({ length: 44 }, (_, i) => { const row = i % 16, y1 = WALL_Y + (row / 16) ** 1.25 * 65, y2 = WALL_Y + ((row + 1) / 16) ** 1.25 * 65; return <path key={i} d={`M${(i * 53) % 160} ${y1} V${y2}`} />; })}
        </g>
      )}
      {look.floorKind === "sand" && Array.from({ length: 90 }, (_, i) => <ellipse key={i} cx={(i * 47) % 160} cy={WALL_Y + 3 + ((i * 31) % 62)} rx={0.5 + (i % 4) * 0.3} ry="0.28" fill={look.seam} opacity="0.6" />)}
      <rect y={WALL_Y} width={VIEW.width} height={VIEW.height - WALL_Y} fill={`url(#${prefix}shine)`} />
      <rect y={WALL_Y} width={VIEW.width} height="1.6" fill="rgba(20,12,4,0.28)" />
    </g>
  );
}

function Lines({ look, school }: { look: Look; school: boolean }) {
  const { left, right, top, bottom, midX, midY } = COURT, area = GOAL.half + 9;
  return (
    <g fill="none" strokeWidth="0.55">
      {school && (
        <g strokeWidth="0.4" opacity="0.75">
          <rect x="30" y="50" width="100" height="37" stroke="#2E8B57" /><path d="M63 50 V87 M97 50 V87" stroke="#2E8B57" />
          <rect x={left} y="59" width="22" height="19" stroke="#D9482B" /><rect x={right - 22} y="59" width="22" height="19" stroke="#D9482B" /><ellipse cx={left + 22} cy={midY} rx="8" ry="6.6" stroke="#D9482B" /><ellipse cx={right - 22} cy={midY} rx="8" ry="6.6" stroke="#D9482B" />
        </g>
      )}
      <g stroke={look.line} strokeOpacity="0.92">
        <rect x={left} y={top} width={right - left} height={bottom - top} />
        <path d={`M${midX} ${top} V${bottom}`} /><ellipse cx={midX} cy={midY} rx="11" ry="8" />
        <path d={`M${left} ${midY - area} A18 ${area} 0 0 1 ${left} ${midY + area} M${right} ${midY - area} A18 ${area} 0 0 0 ${right} ${midY + area}`} />
      </g>
      <circle cx={midX} cy={midY} r="0.7" fill={look.line} /><circle cx={left + 21} cy={midY} r="0.6" fill={look.line} /><circle cx={right - 21} cy={midY} r="0.6" fill={look.line} />
    </g>
  );
}

function BackdropView({ venue, score, clock }: { venue: HallVenue; /** Co svítí na tabuli. */ score: string; clock: string }) {
  const look = LOOKS[venue], prefix = useId().replace(/:/g, "");
  return (
    <svg viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} className="absolute inset-0 h-full w-full" fontFamily="var(--font-heading), system-ui, sans-serif" aria-hidden="true">
      <defs>
        <linearGradient id={`${prefix}shine`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity={venue === "culture_house" ? 0.34 : 0.12} /><stop offset="0.45" stopColor="#fff" stopOpacity="0.03" /><stop offset="1" stopColor="#000" stopOpacity="0.16" /></linearGradient>
      </defs>
      <rect width={VIEW.width} height={WALL_Y} fill={look.wall} />
      {venue !== "bubble" && venue !== "main_hall" && <rect y="28" width={VIEW.width} height={WALL_Y - 28} fill={look.low} />}
      {VENUE_WALLS[venue]()}
      <Floor look={look} prefix={prefix} />
      {/* Navoskované parkety se lesknou, proto se na nich klouže. */}
      {venue === "culture_house" && <g fill="#fff" opacity="0.16"><path d="M28 100 L52 35 h7 L38 100 Z" /><path d="M74 100 L92 35 h3 L80 100 Z" /><path d="M110 100 L122 35 h8 L122 100 Z" /></g>}
      <Lines look={look} school={venue === "school_gym"} />
      <path d="M22 40.2 H64 M96 40.2 H138" stroke="#7A5128" strokeWidth="1.4" />
      <Garland />
      <rect x="65" y="6.4" width="30" height="13" rx="1" fill="#0B0F14" stroke="#3B4652" strokeWidth="0.7" />
      <text x="80" y="13" textAnchor="middle" fontSize="7" fontWeight="900" fill="#FF6A4D" letterSpacing="0.4">{score}</text>
      <text x="80" y="18" textAnchor="middle" fontSize="4.6" fontWeight="800" fill="#FFC73C">{clock}</text>
      <ScorersTable />
      <Buffet />
      <Tree />
    </svg>
  );
}
export const HallBackdrop = memo(BackdropView);
