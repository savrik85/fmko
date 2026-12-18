/** Noční obloha se sněžením, nadpisem a zasněženým hřištěm. Společný vršek vánočních stránek. */
import type { CSSProperties, ReactNode } from "react";
import { ChristmasScene } from "./christmas-scene";

/** Vločky jsou dané vzorcem, ne náhodou, ať se při překreslení nepřeskupí. */
const FLAKES = Array.from({ length: 36 }, (_, i) => ({
  left: (i * 37 + 5) % 100,
  size: 2 + (i % 3),
  opacity: 0.45 + (i % 3) * 0.15,
  duration: 11 + (i % 6) * 2,
  delay: (i * 1.9) % 21,
  drift: ((i % 5) - 2) * 14,
}));

export function ChristmasSky({ children }: { children: ReactNode }) {
  return (
    <div className="christmas-sky relative overflow-hidden text-white">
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
      <div className="relative mx-auto max-w-xl px-5 pt-12 sm:pt-16 text-center">{children}</div>
      <ChristmasScene />
    </div>
  );
}
