"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { WINTER_THEME_EVENT } from "@/lib/winter-theme";

/**
 * Zimní výzdoba stávajícího rozhraní (prosinec až únor, k zimním barvám z globals.css):
 * sněžení jen v horní liště (přes obsah rušilo), rampouchy pod ní a sníh na spodní liště.
 * Nic z toho nesmí zasahovat do obsahu stránky: větev v rohu překrývala údaje v hlavičce hráče.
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

/** Sněžení a rampouchy. Patří do sloupce s horní lištou a obsahem (rodič `relative`). */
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
