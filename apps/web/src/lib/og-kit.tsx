import { badgeSvgMarkup, type BadgePattern } from "@/components/ui/badge-markup";
import { OG_BODY_FONT, OG_HEADING_FONT } from "./og-font-data";

/** Rozměr náhledu odkazu na sociálních sítích. */
export const OG_SIZE = { width: 1200, height: 630 };

function decodeFont(base64: string): ArrayBuffer {
  return Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)).buffer;
}

/** Nastavení obrázku odkazu s písmem hry. Bez něj generátor píše obecným tenkým písmem. */
export function ogImageOptions() {
  return {
    ...OG_SIZE,
    fonts: [
      { name: "Heading", data: decodeFont(OG_HEADING_FONT), weight: 800 as const, style: "normal" as const },
      { name: "Body", data: decodeFont(OG_BODY_FONT), weight: 500 as const, style: "normal" as const },
    ],
  };
}

function isLight(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 200;
}

interface OgBadgeProps { primary: string; secondary: string; pattern: string | null; initials: string; symbol: string | null; size: number }

/**
 * Skutečný klubový znak v obrázku odkazu. Text uvnitř SVG generátor neumí, proto se zkratka
 * a emoji pokládají přes tvar. Půlměsíc (`svg:crescent`) je kresba, ne text.
 */
export function OgBadge({ primary, secondary, pattern, initials, symbol, size }: OgBadgeProps) {
  const drawn = symbol?.startsWith("svg:") ? symbol : null;
  const shape = badgeSvgMarkup({ primary, secondary, pattern: (pattern ?? "shield") as BadgePattern, initials: "", size, symbol: drawn });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${shape}</svg>`;
  // Vlajka a trojúhelník se zužují, zkratka v nich musí být menší a tam, kde je tvar nejširší.
  const narrow = pattern === "pennant" ? -0.14 : pattern === "triangle" ? 0.12 : 0;
  const textSize = Math.round(size * (symbol ? 0.24 : narrow ? 0.25 : 0.32) * Math.min(1, 4 / Math.max(initials.length, 1)));
  return (
    <div style={{ display: "flex", position: "relative", width: size, height: size, flexShrink: 0 }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- generátor náhledu umí jen <img> */}
      <img src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`} alt="" width={size} height={size} style={{ position: "absolute", left: 0, top: 0 }} />
      <div style={{ position: "absolute", left: 0, top: symbol ? size * (narrow < 0 ? 0.12 : 0.2) : size * narrow, width: size, height: symbol ? size * 0.32 : size, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "Heading", fontSize: textSize, color: isLight(primary) ? "#333333" : "#ffffff" }}>
        {initials}
      </div>
      {symbol && !drawn && (
        <div style={{ position: "absolute", left: 0, top: size * 0.52, width: size, height: size * 0.32, display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.24 }}>
          {symbol}
        </div>
      )}
    </div>
  );
}
