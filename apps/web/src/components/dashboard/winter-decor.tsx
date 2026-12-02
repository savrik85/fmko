"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { WINTER_THEME_EVENT } from "@/lib/winter-theme";

/**
 * Zimní výzdoba stávajícího rozhraní (prosinec až únor, k zimním barvám z globals.css):
 * horní lišta jako zasněžená střecha (sněží jen v ní, na spodní hraně leží sníh s rampouchy)
 * a sníh na spodní liště.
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

/**
 * Sníh na okapu: horní lišta má vypadat jako zasněžená střecha. Vrstva sněhu leží přes její
 * spodní hranu, dole visí v oblých převisech a z některých míst rampouch.
 * Jedna dlaždice vzoru; kresba začíná EAVE_RISE px nad spodní hranou lišty.
 */
const EAVE_SEGMENT = 14;
/** Co visí pod každým úsekem okapu: 0 = oblý převis sněhu, jinak délka rampouchu v px. */
const EAVE_DROPS = [0, 12, 0, 0, 18, 0, 7, 0, 0, 14, 0, 0, 22, 0, 9, 0];
const EAVE_TILE = EAVE_DROPS.length * EAVE_SEGMENT;
const EAVE_RISE = 8;
const EAVE_BASE = 17;
const EAVE_HEIGHT = 44;
/**
 * Horní okraj sněhu: závěje různé výšky po 28 px. V každém bodě je tečna vodorovná
 * a první výška se rovná poslední, takže dlaždice navazují bez zlomu.
 */
const EAVE_CRESTS = [4, 1, 5, 2, 4, 0, 5, 2, 4];
const EAVE_TOP = EAVE_CRESTS.slice(1).reduce((path, height, index) => {
  const left = index * 28;
  return `${path}C${left + 14} ${EAVE_CRESTS[index]} ${left + 14} ${height} ${left + 28} ${height}`;
}, `M0 ${EAVE_CRESTS[0]}`);
/** Spodní okraj zprava doleva: převisy a rampouchy. */
const EAVE_BOTTOM = EAVE_DROPS.reduceRight((path, drop, index) => {
  const right = (index + 1) * EAVE_SEGMENT;
  const left = index * EAVE_SEGMENT;
  if (drop === 0) return `${path}Q${right - 7} ${EAVE_BASE + 5 + (index % 3) * 1.5} ${left} ${EAVE_BASE}`;
  const tip = EAVE_BASE + drop;
  const waist = EAVE_BASE + drop * 0.45;
  return `${path}C${right - 4} ${EAVE_BASE} ${right - 6} ${waist} ${right - 7} ${tip}C${right - 8} ${waist} ${right - 10} ${EAVE_BASE} ${left} ${EAVE_BASE}`;
}, "");
/** Výplň je uzavřený tvar, obrys jen spodní hrana: svislé okraje dlaždice by jinak dělaly švy. */
const EAVE_FILL = `${EAVE_TOP}V${EAVE_BASE}${EAVE_BOTTOM}Z`;
const EAVE_STROKE = `M${EAVE_TILE} ${EAVE_BASE}${EAVE_BOTTOM}`;

/** Sněžení v liště a zasněžený okap pod ní. Patří do sloupce s horní lištou a obsahem (rodič `relative`). */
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
        <svg width="100%" height={EAVE_HEIGHT} className="winter-eave absolute inset-x-0 block" style={{ top: -EAVE_RISE }}>
          <defs>
            <linearGradient id="winter-snow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff" />
              <stop offset="0.35" stopColor="#fff" />
              <stop offset="1" stopColor="#C9DCEF" />
            </linearGradient>
            <pattern id="winter-eave" width={EAVE_TILE} height={EAVE_HEIGHT} patternUnits="userSpaceOnUse">
              <path d={EAVE_FILL} fill="url(#winter-snow)" />
              <path d={EAVE_STROKE} fill="none" stroke="#9DB6D2" strokeWidth="0.9" />
            </pattern>
          </defs>
          <rect width="100%" height={EAVE_HEIGHT} fill="url(#winter-eave)" />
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
