/** Ohňostroj nad vesnickým hřištěm. Rachejtle vybuchují postupně, pořadí je pevné, ne náhodné. */

const BURSTS = [
  { x: 300, y: 84, radius: 62, color: "#F0D060", delay: 0 },
  { x: 128, y: 70, radius: 48, color: "#D94032", delay: 1.1 },
  { x: 474, y: 64, radius: 52, color: "#81C784", delay: 0.6 },
  { x: 214, y: 122, radius: 34, color: "#FFFFFF", delay: 1.8 },
  { x: 396, y: 126, radius: 36, color: "#F0D060", delay: 2.3 },
  // Mimo šířku kresby: na mobilu jsou za okrajem, na počítači vyplní oblohu po stranách.
  { x: -110, y: 92, radius: 58, color: "#81C784", delay: 1.5 },
  { x: 716, y: 98, radius: 60, color: "#D94032", delay: 0.3 },
  { x: -330, y: 60, radius: 50, color: "#F0D060", delay: 2.6 },
  { x: 930, y: 56, radius: 48, color: "#FFFFFF", delay: 2 },
] as const;

const RAYS = Array.from({ length: 14 }, (_, i) => (i * 360) / 14);

export function Fireworks() {
  return (
    <svg viewBox="0 0 600 170" className="mt-4 block w-full overflow-visible" aria-hidden="true">
      {BURSTS.map(({ x, y, radius, color, delay }) => (
        <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
          <g className="new-year-burst" style={{ animationDelay: `${delay}s` }}>
            {RAYS.map((angle, i) => {
              // Každý druhý paprsek kratší, ať výbuch není jen kolečko.
              const reach = i % 2 ? radius * 0.72 : radius;
              return (
                <g key={angle} transform={`rotate(${angle})`}>
                  <path d={`M${reach * 0.35} 0H${reach * 0.86}`} stroke={color} strokeWidth="2.4" strokeLinecap="round" opacity="0.75" />
                  <circle cx={reach} cy="0" r="3" fill={color} />
                </g>
              );
            })}
          </g>
        </g>
      ))}
    </svg>
  );
}
