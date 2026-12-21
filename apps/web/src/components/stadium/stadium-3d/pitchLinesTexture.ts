import * as THREE from "three";
import { PITCH } from "./constants";

/** Kolik metrů textura přesahuje hřiště na každou stranu, aby se vešla celá šířka postranních čar. */
export const LINES_MARGIN = 0.5;
const PIXELS_PER_METER = 28;
const CENTER_CIRCLE_RADIUS = 6;

export interface PitchLinesOptions {
  /** Brankoviště a oblouk pokutového území: jen na udržovaném hřišti. */
  hasFull: boolean;
  hasCenter: boolean;
  /** Šířka čáry v metrech. */
  lineWidth: number;
}

/**
 * Nalajnované hřiště jako jedna průhledná textura (bílá = čára).
 *
 * Čáry dřív byly tenké plošky ve scéně. Z výchozí kamery je vzdálené pokutové území užší než bod obrazu
 * a prohlížeč z plošky kreslil jen některé body, takže se čára trhala na čárkování. Textura má zmenšené
 * kopie (mipmapy): z dálky čára zeslábne a zůstane celá.
 */
export function createPitchLinesTexture({ hasFull, hasCenter, lineWidth }: PitchLinesOptions): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round((PITCH.width + LINES_MARGIN * 2) * PIXELS_PER_METER);
  canvas.height = Math.round((PITCH.depth + LINES_MARGIN * 2) * PIXELS_PER_METER);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Dál se kreslí v metrech, střed hřiště je v nule.
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(PIXELS_PER_METER, PIXELS_PER_METER);
  ctx.strokeStyle = "#FFFFFF";
  ctx.fillStyle = "#FFFFFF";
  ctx.lineWidth = lineWidth;

  const halfW = PITCH.width / 2;
  const halfD = PITCH.depth / 2;
  const spot = (x: number, z: number, radius: number) => {
    ctx.beginPath();
    ctx.arc(x, z, radius, 0, Math.PI * 2);
    ctx.fill();
  };

  ctx.strokeRect(-halfW, -halfD, PITCH.width, PITCH.depth);
  ctx.beginPath();
  ctx.moveTo(-halfW, 0);
  ctx.lineTo(halfW, 0);
  ctx.stroke();
  spot(0, 0, 0.35);
  if (hasCenter) {
    ctx.beginPath();
    ctx.arc(0, 0, CENTER_CIRCLE_RADIUS, 0, Math.PI * 2);
    ctx.stroke();
  }

  for (const end of [-1, 1]) {
    const box = (area: { width: number; depth: number }) =>
      ctx.strokeRect(-area.width / 2, end > 0 ? halfD - area.depth : -halfD, area.width, area.depth);
    box(PITCH.penaltyArea);
    const spotZ = end * (halfD - PITCH.penaltySpot);
    spot(0, spotZ, 0.28);
    if (!hasFull) continue;
    box(PITCH.goalArea);
    // Oblouk před pokutovým územím: stejná vzdálenost od značky jako poloměr středového kruhu.
    const reach = Math.acos((PITCH.penaltyArea.depth - PITCH.penaltySpot) / CENTER_CIRCLE_RADIUS);
    const toMiddle = end > 0 ? -Math.PI / 2 : Math.PI / 2;
    ctx.beginPath();
    ctx.arc(0, spotZ, CENTER_CIRCLE_RADIUS, toMiddle - reach, toMiddle + reach);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 16;
  return texture;
}
