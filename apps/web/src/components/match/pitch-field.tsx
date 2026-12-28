/**
 * Hřiště na výšku s lajnami, brankář dole. Hráče kreslí ten, kdo ho použije, jako absolutně
 * umístěné děti podle `FORMATION_SLOTS` (lib/formation-slots.ts).
 */
export function PitchField({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-pitch-400 overflow-hidden" style={{ aspectRatio: "5/6", padding: "2% 5%" }}>
      <div className="relative w-full h-full overflow-visible">
        <svg viewBox="0 0 68 100" className="absolute inset-0 w-full h-full" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          {/* Obvod */}
          <rect x="4" y="3" width="60" height="94" fill="none" stroke="white" strokeWidth="0.3" strokeOpacity="0.35" />
          {/* Půlka a kruh */}
          <line x1="4" y1="50" x2="64" y2="50" stroke="white" strokeWidth="0.3" strokeOpacity="0.35" />
          <circle cx="34" cy="50" r="8" fill="none" stroke="white" strokeWidth="0.3" strokeOpacity="0.25" />
          {/* Pokutová území */}
          <rect x="17" y="3" width="34" height="16" fill="none" stroke="white" strokeWidth="0.3" strokeOpacity="0.2" />
          <rect x="17" y="81" width="34" height="16" fill="none" stroke="white" strokeWidth="0.3" strokeOpacity="0.2" />
          {/* Malá vápna */}
          <rect x="24" y="3" width="20" height="6" fill="none" stroke="white" strokeWidth="0.3" strokeOpacity="0.15" />
          <rect x="24" y="91" width="20" height="6" fill="none" stroke="white" strokeWidth="0.3" strokeOpacity="0.15" />
        </svg>
        {children}
      </div>
    </div>
  );
}
