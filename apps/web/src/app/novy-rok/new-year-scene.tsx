/**
 * Silvestrovská půlnoc na vesnickém hřišti: hráči v barvách klubu si připíjejí pod transparentem se jménem klubu.
 * Vesnice je společná s vánoční stránkou. Na mobilu je vidět jen prostřední třetina kresby, hráči proto stojí uprostřed.
 */
import { SnowyBall, SnowyGoal, VillagePitch } from "../vanoce/christmas-scene";

type Prop = "mug" | "sparkler" | "bottle";

/** Kdo co drží, barva pleti a vlasů, čepice. Krajní dva drží tyče transparentu. */
const PLAYERS: { x: number; holds: Prop; skin: string; hair: string; hat: boolean }[] = [
  { x: 714, holds: "mug", skin: "#F1C9A5", hair: "#5B3A1E", hat: true },
  { x: 757, holds: "sparkler", skin: "#EDBE96", hair: "#2B2119", hat: false },
  { x: 800, holds: "bottle", skin: "#F4D0AE", hair: "#8A5A2B", hat: true },
  { x: 843, holds: "mug", skin: "#E8B88E", hair: "#3A2A1C", hat: false },
  { x: 886, holds: "sparkler", skin: "#F1C9A5", hair: "#B5803F", hat: true },
];

const BANNER = { x: 692, y: 132, width: 216, height: 32 };

function Mug() {
  return (
    <g>
      <rect x="-5" y="-13" width="11" height="14" rx="1.5" fill="#E2A32B" stroke="#FFFFFF" strokeOpacity="0.7" />
      <path d="M6 -10H10V-2H6" fill="none" stroke="#FFFFFF" strokeOpacity="0.8" strokeWidth="1.8" />
      <path d="M-6 -12C-7 -17 -2 -18 0 -16C3 -19 8 -16 7 -12Z" fill="#FFFFFF" />
    </g>
  );
}

function Sparkler() {
  return (
    <g>
      <path d="M0 2V-17" stroke="#C9CED6" strokeWidth="1.5" />
      <g transform="translate(0 -18)">
        <circle r="13" fill="url(#new-year-spark)" />
        <path className="new-year-spark" d="M0 -10V10M-10 0H10M-7 -7L7 7M7 -7L-7 7" stroke="#FFF3B8" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    </g>
  );
}

function Bottle() {
  return (
    <g>
      <g className="new-year-spark" fill="#FFF6D6">
        <circle cx="1" cy="-29" r="2.2" /><circle cx="-6" cy="-34" r="1.8" /><circle cx="7" cy="-35" r="2" />
        <circle cx="0" cy="-40" r="1.6" /><circle cx="-11" cy="-39" r="1.4" /><circle cx="12" cy="-42" r="1.4" />
      </g>
      <path d="M-4.500 4V-11L-2 -16V-25H2V-16L4.500 -11V4Z" fill="#2F6B3A" stroke="#173D1F" />
      <rect x="-2.500" y="-25" width="5" height="6" fill="#E3C14F" />
      <rect x="-4.500" y="-8" width="9" height="8" fill="#FFF9E8" />
    </g>
  );
}

const HELD = { mug: <Mug />, sparkler: <Sparkler />, bottle: <Bottle /> };

function Player({ index, shirt, trim }: { index: number; shirt: string; trim: string }) {
  const { x, holds, skin, hair, hat } = PLAYERS[index];
  return (
    <g transform={`translate(${x} 284)`}>
      <ellipse cx="0" cy="1" rx="17" ry="3.500" fill="#B9CBDD" />
      <g className="new-year-cheer" style={{ animationDelay: `${index * -0.37}s` }}>
        {/* Nohy v teplákách a kopačky */}
        <path d="M-5.500 -30V-3M5.500 -30V-3" stroke="#1F2937" strokeWidth="9" />
        <path d="M-11 0H-2V-5H-9ZM2 0H11L9 -5H2Z" fill="#0F141B" />
        {/* Ruka kolem ramen souseda, druhá nahoře */}
        <path d="M-10 -55L-20 -44" stroke={shirt} strokeWidth="8" strokeLinecap="round" />
        <circle cx="-21" cy="-43" r="4" fill={skin} />
        <path d="M10 -55L17 -76" stroke={shirt} strokeWidth="8" strokeLinecap="round" />
        <path d="M15.500 -72L17 -77" stroke={trim} strokeWidth="8" />
        {/* Dres */}
        <path d="M-13 -57C-13 -62 -8 -63 -5 -63H5C8 -63 13 -62 13 -57L12 -27H-12Z" fill={shirt} stroke="#0B1526" strokeOpacity="0.35" />
        <path d="M-12.700 -46H12.700V-39H-12.500Z" fill={trim} />
        {/* Hlava */}
        <circle cx="0" cy="-72" r="10" fill={skin} />
        {hat ? (
          <>
            <path d="M-10.500 -74C-10 -86 10 -86 10.500 -74Z" fill={trim} stroke="#0B1526" strokeOpacity="0.25" />
            <path d="M-11 -76H11V-72.500H-11Z" fill={shirt} stroke="#0B1526" strokeOpacity="0.25" />
            <circle cx="0" cy="-85" r="3.500" fill={shirt} stroke="#0B1526" strokeOpacity="0.25" />
          </>
        ) : (
          <path d="M-10.300 -72C-12 -86 12 -86 10.300 -72C7 -78 -4 -76 -10.300 -72Z" fill={hair} />
        )}
        <circle cx="-3.500" cy="-70.500" r="1.300" fill="#151A20" />
        <circle cx="3.500" cy="-70.500" r="1.300" fill="#151A20" />
        <path d="M-4 -67.500H4C3.500 -63 -3.500 -63 -4 -67.500Z" fill="#7A2A22" />
        <g transform="translate(18 -80)">
          <circle cx="0" cy="0" r="4.200" fill={skin} />
          {HELD[holds]}
        </g>
      </g>
    </g>
  );
}

export function NewYearScene({ teamName, shirt, trim }: { teamName: string | null; shirt: string; trim: string }) {
  return (
    <svg viewBox="0 0 1600 300" preserveAspectRatio="xMidYMax slice" className="christmas-scene new-year-scene relative block w-full" aria-hidden="true">
      <VillagePitch />

      {/* Věžní hodiny ukazují půlnoc */}
      <circle cx="583" cy="160" r="9" fill="#FFF6D6" stroke="#C4A035" strokeWidth="1.500" />
      <path d="M583 160V153M583 160V155" stroke="#151A20" strokeWidth="1.600" strokeLinecap="round" />

      <g transform="translate(262 0)"><SnowyGoal /></g>
      <g transform="translate(-24 6)"><SnowyBall /></g>

      {teamName && (
        <g>
          <path d={`M${BANNER.x} 280V${BANNER.y - 5}M${BANNER.x + BANNER.width} 280V${BANNER.y - 5}`} stroke="#8A6A45" strokeWidth="4" strokeLinecap="round" />
          <rect {...BANNER} fill="#FFFEFB" />
          <path d={`M${BANNER.x} ${BANNER.y + 2}h${BANNER.width}M${BANNER.x} ${BANNER.y + BANNER.height - 2}h${BANNER.width}`} stroke={shirt} strokeWidth="4" />
          <text
            x={BANNER.x + BANNER.width / 2} y={BANNER.y + BANNER.height / 2} textAnchor="middle" dominantBaseline="central"
            fontSize={Math.min(19, (BANNER.width - 16) / (teamName.length * 0.58))} fontWeight="800" fill="#151A20" className="font-heading"
          >
            {teamName}
          </text>
        </g>
      )}

      {PLAYERS.map((player, index) => <Player key={player.x} index={index} shirt={shirt} trim={trim} />)}

      <defs>
        <radialGradient id="new-year-spark">
          <stop offset="0" stopColor="#FFE58A" stopOpacity="0.95" />
          <stop offset="1" stopColor="#FFE58A" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}
