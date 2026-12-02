"use client";

import type { CSSProperties } from "react";
import { useWinterDecor, winterGreetingText, type AdventState } from "@/lib/winter-decor";

/**
 * Zimní výzdoba: drobný sníh v horní liště, sněhová čepice na její spodní hraně
 * a adventní svíčky na Přehledu. Všechno je jen kresba (pointer-events: none),
 * na rozložení stránky nesahá a mimo zimu se nevykreslí vůbec.
 */

/** Vločky jsou pevně dané, ať lišta při každém překreslení neposkočí jinak. */
const FLAKES: { left: number; size: number; opacity: number; duration: number; delay: number; drift: number }[] = [
  { left: 4, size: 2, opacity: 0.55, duration: 9, delay: 0, drift: 10 },
  { left: 11, size: 3, opacity: 0.7, duration: 12, delay: 4, drift: -8 },
  { left: 19, size: 2, opacity: 0.45, duration: 10, delay: 7, drift: 14 },
  { left: 27, size: 2.5, opacity: 0.6, duration: 14, delay: 2, drift: -12 },
  { left: 36, size: 2, opacity: 0.5, duration: 11, delay: 9, drift: 8 },
  { left: 44, size: 3, opacity: 0.65, duration: 13, delay: 5, drift: 12 },
  { left: 53, size: 2, opacity: 0.45, duration: 9, delay: 11, drift: -10 },
  { left: 61, size: 2.5, opacity: 0.6, duration: 12, delay: 1, drift: 9 },
  { left: 69, size: 2, opacity: 0.5, duration: 15, delay: 6, drift: -14 },
  { left: 77, size: 3, opacity: 0.7, duration: 10, delay: 3, drift: 11 },
  { left: 85, size: 2, opacity: 0.5, duration: 13, delay: 8, drift: -9 },
  { left: 93, size: 2.5, opacity: 0.6, duration: 11, delay: 10, drift: 7 },
];

/** Sníh a sněhová čepice do tmavé lišty. Rodič musí mít `position: relative`. */
export function WinterBarDecor({ snowfall = true }: { snowfall?: boolean }) {
  const decor = useWinterDecor();
  if (!decor) return null;
  return (
    <div className="winter-bar" aria-hidden="true">
      {snowfall && FLAKES.map((flake) => (
        <span
          key={flake.left}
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
      <span className="winter-snowcap" />
    </div>
  );
}

const CANDLE_X = [3, 13, 23, 33];
const CANDLE_BASE_Y = 19;
const CANDLE_HEIGHT = 12;

/** Čtyři svíčky na věnci: dřív zapálená je víc ohořelá. Mimo advent a svátky nic. */
export function AdventCandles({ className = "" }: { className?: string }) {
  const decor = useWinterDecor();
  if (!decor?.advent) return null;
  return <AdventWreath advent={decor.advent} className={className} />;
}

/** Samotná kresba věnce s popiskem pro daný stav adventu. */
export function AdventWreath({ advent, className = "" }: { advent: AdventState; className?: string }) {
  const label = winterGreetingText(advent);
  return (
    <div className={`flex items-center gap-2 text-meta font-heading font-bold text-muted ${className}`}
      title={`Na adventním věnci hoří ${advent.candlesLit} ze 4 svíček`}>
      <svg width="44" height="24" viewBox="0 0 42 24" aria-hidden="true" className="shrink-0">
        {CANDLE_X.map((x, index) => {
          const lit = index < advent.candlesLit;
          const height = CANDLE_HEIGHT - (lit ? (advent.candlesLit - index) * 1.5 : 0);
          const top = CANDLE_BASE_Y - height;
          return (
            <g key={x}>
              <rect x={x} y={top} width="6" height={height} rx="1" fill="var(--color-card-red)" opacity={lit ? 1 : 0.55} />
              <path d={`M${x + 3} ${top}v-1.6`} stroke="var(--color-ink-light)" strokeWidth="0.8" strokeLinecap="round" />
              {lit && (
                <path
                  className="advent-flame"
                  style={{ animationDelay: `-${index * 0.7}s` }}
                  d={`M${x + 3} ${top - 6.4}c1.5 1.9 2 3 2 3.9a2 2 0 01-4 0c0-.9.5-2 2-3.9z`}
                  fill="var(--color-gold-400)"
                />
              )}
            </g>
          );
        })}
        {/* Věnec: pruh chvojí pod svíčkami. */}
        <rect x="0.5" y={CANDLE_BASE_Y - 1} width="41" height="4.5" rx="2.25" fill="var(--color-pitch-500)" />
        <path d="M5 20.2h4M15 20.2h4M25 20.2h4M35 20.2h3" stroke="var(--color-pitch-300)" strokeWidth="0.9" strokeLinecap="round" />
      </svg>
      <span className="whitespace-nowrap">{label}</span>
    </div>
  );
}
