"use client";

import { badgeColors, badgeShapes, badgeSvgMarkup, type BadgePattern, type SpecialPattern } from "./badge-markup";

export { badgeShapes, badgeSvgMarkup, type BadgePattern } from "./badge-markup";

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
}

/**
 * Nakreslí znak PŘÍMO na 2D canvas (synchronně, bez <img>/SVG → žádné tainting).
 * Stejná geometrie i barvy jako badgeSvgMarkup — používá 3D vlajka. Kreslí vycentrovaně na (cx, cy).
 */
export function drawBadgeOnCanvas(
  ctx: CanvasRenderingContext2D,
  { primary, secondary, pattern, initials, symbol, cx, cy, size }:
    { primary: string; secondary: string; pattern: BadgePattern; initials: string; symbol?: string | null; cx: number; cy: number; size: number }
) {
  const s = size;
  const half = s / 2;
  const hasSymbol = !!symbol;
  const fontSize = hasSymbol ? s * 0.2 : s * 0.28;
  const initialsY = hasSymbol ? s * 0.42 : half + fontSize * 0.35;
  const symbolY = s * 0.68;
  const symbolSize = s * 0.32;
  const { primaryLight, stroke, textFill } = badgeColors(primary, secondary);

  ctx.save();
  ctx.translate(cx - half, cy - half); // kresli v boxu 0..s
  ctx.lineJoin = "round";
  ctx.lineWidth = s * 0.04;

  // Tvar
  ctx.beginPath();
  if (pattern === "circle") {
    ctx.arc(half, half, half * 0.85, 0, Math.PI * 2);
  } else if (pattern === "oval") {
    ctx.ellipse(half, half, half * 0.82, half * 0.65, 0, 0, Math.PI * 2);
  } else if (pattern === "square") {
    roundRectPath(ctx, s * 0.1, s * 0.1, s * 0.8, s * 0.8, s * 0.12);
  }
  if (pattern === "circle" || pattern === "oval" || pattern === "square") {
    ctx.fillStyle = primary; ctx.fill();
    ctx.strokeStyle = stroke; ctx.stroke();
  } else {
    const p = new Path2D(badgeShapes(s)[pattern as Exclude<BadgePattern, SpecialPattern>]);
    ctx.fillStyle = primary; ctx.fill(p);
    ctx.strokeStyle = stroke; ctx.stroke(p);
  }

  // Iniciály
  ctx.font = `800 ${fontSize * 0.85}px Arial, Helvetica, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineWidth = s * 0.02;
  ctx.strokeStyle = primaryLight ? "rgba(0,0,0,0.15)" : "rgba(0,0,0,0.4)";
  ctx.strokeText(initials, half, initialsY);
  ctx.fillStyle = textFill;
  ctx.fillText(initials, half, initialsY);

  // Symbol
  if (symbol === "svg:crescent") {
    const cR = symbolSize * 0.42;
    const off = cR * 0.42;
    ctx.beginPath(); ctx.arc(half, symbolY, cR, 0, Math.PI * 2); ctx.fillStyle = "white"; ctx.fill();
    ctx.beginPath(); ctx.arc(half + off, symbolY, cR * 0.92, 0, Math.PI * 2); ctx.fillStyle = primary; ctx.fill();
  } else if (symbol) {
    ctx.font = `${symbolSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#000";
    ctx.fillText(symbol, half, symbolY);
  }
  ctx.restore();
}

export function BadgePreview({ primary, secondary, pattern, initials, size = 64, symbol }: { primary: string; secondary: string; pattern: BadgePattern; initials: string; size?: number; symbol?: string | null }) {
  const s = size;
  return (
    <svg
      width={s}
      height={s}
      viewBox={`0 0 ${s} ${s}`}
      style={{ verticalAlign: "middle", flexShrink: 0 }}
      dangerouslySetInnerHTML={{ __html: badgeSvgMarkup({ primary, secondary, pattern, initials, size: s, symbol }) }}
    />
  );
}
