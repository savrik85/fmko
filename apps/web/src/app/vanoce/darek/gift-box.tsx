/** Balíček v hnědém papíru se stuhou v barvě klubu. Stav řídí animaci: zabalený, rozbaluje se, otevřený. */
import type { CSSProperties } from "react";

export type GiftBoxState = "wrapped" | "unwrapping" | "open";

export function GiftBox({ state, ribbon }: { state: GiftBoxState; ribbon: string }) {
  return (
    <svg viewBox="0 0 260 230" className="christmas-gift" data-state={state} style={{ "--ribbon": ribbon } as CSSProperties} aria-hidden="true">
      <ellipse cx="130" cy="216" rx="112" ry="10" fill="#C3D0DE" />

      {/* Záře z otevřené krabice */}
      <path className="christmas-gift-glow" d="M52 104L10 6H250L208 104Z" fill="url(#gift-glow)" />
      <defs>
        <linearGradient id="gift-glow" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#F0D060" stopOpacity="0.95" />
          <stop offset="1" stopColor="#F0D060" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect x="40" y="98" width="180" height="116" rx="4" fill="#C79B62" />
      <path d="M40 98H220V116H40Z" fill="#A97E48" opacity="0.55" />
      <path d="M62 140L92 128M176 188L204 176M60 196L80 190M182 138L206 146" stroke="#A97E48" strokeWidth="2" strokeLinecap="round" opacity="0.6" />
      <rect x="115" y="98" width="30" height="116" className="christmas-gift-ribbon" />

      <g className="christmas-gift-lid">
        <rect x="30" y="76" width="200" height="32" rx="4" fill="#D6AC74" />
        <path d="M30 104a4 4 0 0 0 4 4H226a4 4 0 0 0 4-4V100H30Z" fill="#A97E48" opacity="0.5" />
        <rect x="115" y="76" width="30" height="32" className="christmas-gift-ribbon" />
        <path d="M130 76C112 42 72 34 68 54S104 78 130 76Z" className="christmas-gift-ribbon" />
        <path d="M130 76C148 42 188 34 192 54S156 78 130 76Z" className="christmas-gift-ribbon" />
        <path d="M122 70C108 56 88 50 84 57S106 72 122 70ZM138 70C152 56 172 50 176 57S154 72 138 70Z" fill="#0B1526" opacity="0.28" />
        <rect x="118" y="62" width="24" height="20" rx="6" className="christmas-gift-ribbon" />
        <rect x="118" y="62" width="24" height="20" rx="6" fill="#fff" opacity="0.18" />
      </g>
    </svg>
  );
}
