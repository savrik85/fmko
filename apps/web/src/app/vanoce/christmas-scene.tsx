/**
 * Zasněžené vesnické hřiště na Štědrý večer: v bráně chytá sněhulák, vedle svítí stromeček.
 * Kresba navazuje nahoře na noční oblohu a dole na sníh, na kterém leží dopis.
 * Důležité věci jsou uprostřed: na mobilu je z celé šířky vidět jen prostřední třetina.
 */

const SNOW = "#EDF1F5";
const WINDOW_LIGHT = "#F0D060";

const STREET = [
  { x: 60, y: 196, width: 92, wall: "#24344A" },
  { x: 232, y: 190, width: 78, wall: "#2B3D55" },
  { x: 402, y: 196, width: 88, wall: "#223147" },
  { x: 968, y: 192, width: 84, wall: "#2B3D55" },
  { x: 1150, y: 196, width: 96, wall: "#24344A" },
  { x: 1330, y: 190, width: 80, wall: "#223147" },
  { x: 1476, y: 197, width: 86, wall: "#2B3D55" },
] as const;

/** Žárovky na stromečku: souřadnice vůči špičce, barva. Blikají ve třech skupinách. */
const BULBS = [
  [-6, 38, "#F0D060"], [7, 42, "#D94032"], [-11, 70, "#D94032"], [1, 74, "#F0D060"], [13, 71, "#81C784"],
  [-19, 110, "#F0D060"], [-5, 108, "#81C784"], [9, 112, "#D94032"], [22, 109, "#F0D060"],
  [-27, 130, "#81C784"], [-12, 127, "#D94032"], [2, 131, "#F0D060"], [16, 127, "#81C784"], [28, 131, "#D94032"],
] as const;

function Cottage({ x, y, width, wall }: { x: number; y: number; width: number; wall: string }) {
  const base = 236;
  const roof = 26;
  return (
    <g>
      <rect x={x} y={y} width={width} height={base - y} fill={wall} />
      <path d={`M${x - 8} ${y + 2}L${x + 14} ${y - roof}H${x + width - 14}L${x + width + 8} ${y + 2}Z`} fill={SNOW} />
      <path d={`M${x - 8} ${y + 2}H${x + width + 8}`} stroke="#B9CBDD" strokeWidth="2" />
      <rect x={x + width - 30} y={y - roof - 12} width="9" height="16" fill={wall} />
      <rect x={x + width - 32} y={y - roof - 15} width="13" height="5" rx="2" fill={SNOW} />
      <rect x={x + 14} y={y + 12} width="13" height="14" fill={WINDOW_LIGHT} />
      <rect x={x + width - 28} y={y + 12} width="13" height="14" fill={WINDOW_LIGHT} />
    </g>
  );
}

/** Kopce, kostel, chalupy a zasněžené hřiště bez ničeho v popředí. Stojí na nich i novoroční přání. */
export function VillagePitch() {
  return (
    <>
      {/* Kopce s lesem */}
      <path d="M0 150C160 96 300 128 450 108S760 60 930 104 1260 84 1400 112 1540 120 1600 104V300H0Z" fill="#1B2B44" />
      <path d="M0 186C140 150 280 176 430 158S700 138 840 160 1120 148 1290 166 1500 150 1600 164V300H0Z" fill="#16233A" />

      {/* Kostel uprostřed vsi */}
      <rect x="566" y="150" width="34" height="86" fill="#2B3D55" />
      <path d="M562 152L583 92L604 152Z" fill={SNOW} />
      <path d="M583 92V76M577 82H589" stroke="#C4A035" strokeWidth="3" />
      <rect x="577" y="170" width="12" height="18" rx="6" fill={WINDOW_LIGHT} />
      <rect x="600" y="188" width="62" height="48" fill="#24344A" />
      <path d="M596 190L612 166H664L672 190Z" fill={SNOW} />
      <rect x="618" y="202" width="9" height="16" rx="4.5" fill={WINDOW_LIGHT} />
      <rect x="640" y="202" width="9" height="16" rx="4.5" fill={WINDOW_LIGHT} />

      {STREET.map((house) => <Cottage key={house.x} {...house} />)}

      {/* Zasněžené hřiště */}
      <path d="M0 232C200 222 420 236 640 228S1080 224 1260 232 1500 226 1600 230V301H0Z" fill="#D5E0EA" />
      <path d="M0 258C240 248 460 262 720 256S1180 250 1380 258 1540 254 1600 256V301H0Z" fill={SNOW} />
    </>
  );
}

/** Brána se sněhem na břevně. */
export function SnowyGoal() {
  return (
    <>
      <g fill="none" stroke="#8FA6BF" strokeWidth="1">
        {Array.from({ length: 13 }, (_, i) => <path key={`v${i}`} d={`M${722 + i * 13} 182V262`} />)}
        {Array.from({ length: 6 }, (_, i) => <path key={`h${i}`} d={`M716 ${194 + i * 13}H884`} />)}
      </g>
      <path d="M716 264V180H884V264" fill="none" stroke="#FFFFFF" strokeWidth="6" strokeLinejoin="round" />
      <path d="M711 178C718 168 734 172 750 169S790 166 808 170 850 166 866 170 886 170 889 178Z" fill="#FFFFFF" />
    </>
  );
}

export function SnowyBall() {
  return (
    <>
      <circle cx="690" cy="272" r="10" fill="#FFFFFF" stroke="#323A44" strokeWidth="1.6" />
      <path d="M690 266L695.500 270L693.400 276.500H686.600L684.500 270Z" fill="#323A44" />
      <path d="M672 282C680 276 700 276 710 282Z" fill={SNOW} />
    </>
  );
}

export function ChristmasScene() {
  return (
    <svg
      viewBox="0 0 1600 300"
      preserveAspectRatio="xMidYMax slice"
      className="christmas-scene block w-full"
      aria-hidden="true"
    >
      <VillagePitch />
      <SnowyGoal />

      {/* Sněhulák v brance */}
      <path d="M776 218L744 200M824 218L856 198" stroke="#5B4632" strokeWidth="4" strokeLinecap="round" />
      <circle cx="741" cy="198" r="8" fill="#D94032" />
      <circle cx="859" cy="196" r="8" fill="#D94032" />
      <circle cx="800" cy="246" r="25" fill="#FFFFFF" stroke="#B9CBDD" strokeWidth="1.5" />
      <circle cx="800" cy="214" r="19" fill="#FFFFFF" stroke="#B9CBDD" strokeWidth="1.5" />
      <circle cx="800" cy="188" r="14" fill="#FFFFFF" stroke="#B9CBDD" strokeWidth="1.5" />
      <path d="M787 200C794 206 806 206 813 200L815 206C806 212 794 212 785 206Z" fill="#2D5F2D" />
      <path d="M809 206L817 226L808 228L803 208Z" fill="#1E4A1E" />
      <circle cx="795" cy="185" r="1.9" fill="#151A20" />
      <circle cx="805" cy="185" r="1.9" fill="#151A20" />
      <path d="M800 189L814 192L800 194Z" fill="#E08A2E" />
      <circle cx="800" cy="216" r="1.9" fill="#151A20" />
      <circle cx="800" cy="224" r="1.9" fill="#151A20" />
      <path d="M787 178H813L810 164H790Z" fill="#2D5F2D" />
      <circle cx="800" cy="162" r="4.5" fill="#FFFFFF" />

      {/* Stromeček na rohu šestnáctky */}
      <g transform="translate(968 92)">
        <circle cx="0" cy="96" r="92" fill="url(#christmas-tree-glow)" />
        <rect x="-6" y="160" width="12" height="22" fill="#4A3524" />
        <path d="M0 10L24 60H13L36 100H21L50 166H-50L-21 100H-36L-13 60H-24Z" fill="#1E4A1E" />
        <path
          d="M-24 60L-17.5 46.500C-11 53 -6 47 0 53S11 47 17.5 46.500L24 60C15 55 8 63 0 57S-15 55 -24 60ZM-36 100L-26.5 83.500C-17 92 -9 84 0 91S17 85 26.5 83.500L36 100C24 94 13 103 0 96S-24 94 -36 100ZM-50 166L-38 139C-26 150 -13 140 0 148S26 141 38 139L50 166C34 157 18 169 0 160S-34 157 -50 166Z"
          fill={SNOW}
        />
        {BULBS.map(([x, y, color], i) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="4" fill={color} className="christmas-bulb" style={{ animationDelay: `${(i % 3) * -0.8}s` }} />
        ))}
        <path d="M0 -8L4.4 4.6 17.6 4.8 7 12.800 10.900 25.400 0 17.800 -10.900 25.400 -7 12.800 -17.600 4.800 -4.400 4.600Z" fill="#F0D060" />
      </g>

      <SnowyBall />

      <defs>
        <radialGradient id="christmas-tree-glow">
          <stop offset="0" stopColor="#F0D060" stopOpacity="0.34" />
          <stop offset="1" stopColor="#F0D060" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}
