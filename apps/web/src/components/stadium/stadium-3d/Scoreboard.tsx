"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { ScoreboardResult } from "./scene-setting";

/** LED panel s jemně pulzujícím glow (emissiveIntensity „dýchá") — živý displej. */
function PulsingLedPanel({ position, width, height, texture }: { position: [number, number, number]; width: number; height: number; texture: THREE.Texture }) {
  const matRef = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ clock }) => {
    if (matRef.current) matRef.current.emissiveIntensity = 1.6 + Math.sin(clock.elapsedTime * 2.2) * 0.35;
  });
  return (
    <mesh position={position}>
      <planeGeometry args={[width, height]} />
      <meshStandardMaterial ref={matRef} color="#000000" emissive="#ffffff" emissiveMap={texture} emissiveIntensity={1.7} toneMapped={false} />
    </mesh>
  );
}

interface ScoreboardProps {
  level: number;            // 1-3
  /** Poslední domácí zápas, ve videu běžící skóre. Null = doma se ještě nehrálo. */
  match: ScoreboardResult | null;
  /** Co na světelné tabuli stojí, dokud na ní není zápas. */
  stadiumName: string;
  /**
   * Minimální výška spodku panelu. VIP galerie na východní tribuně (VipBox.tsx)
   * vyčnívá nad stříšku; Stadium3D sem pošle výšku její siluety při pohledu ze
   * středu hřiště (vipGallerySightlineY) a tabule se na delších sloupech zvedne nad ni.
   */
  minPanelBottom?: number;
}

/**
 * Tabule výsledku za východní tribunou, čelem ke hřišti
 * L1: dřevěná ručně otáčená — žluté tabulky s černými číslicemi
 * L2: monochromatický LED — orange digitální písmo na černém
 * L3: full-color LED — barevný panel s týmovými barvami
 */
export function Scoreboard({ level, match, stadiumName, minPanelBottom = 0 }: ScoreboardProps) {
  // Textura závisí na hodnotách, ne na objektu: stránka při každém překreslení posílá nový.
  const { homeScore, awayScore, homeName, awayName } = match ?? {};
  const texture = useMemo(() => {
    const shown = homeScore === undefined || awayScore === undefined ? null
      : { homeScore, awayScore, homeName: homeName ?? "", awayName: awayName ?? "" };
    if (level <= 0) return null;
    return level === 1 ? makeWoodenTexture(shown) : makeLedTexture(shown, stadiumName, level === 2 ? LED_MONO : LED_COLOR);
  }, [level, homeScore, awayScore, homeName, awayName, stadiumName]);
  useEffect(() => () => texture?.dispose(), [texture]);
  if (!texture) return null;
  if (level === 1) return <WoodenScoreboard texture={texture} minPanelBottom={minPanelBottom} />;
  if (level === 2) return <LedMonoScoreboard texture={texture} minPanelBottom={minPanelBottom} />;
  return <FullLedScoreboard texture={texture} minPanelBottom={minPanelBottom} />;
}

// Pozice u poloviny hřiště, na východní straně, na vysokých sloupech
// (přesahuje východní tribunu a je viditelný z default kamery [55,45,55]).
// x=36 je za zadní hranou tribuny (L3 končí na 34,5) i za galerií VIP lóže
// (nejdál x ≈ 34,8, viz VipBox.tsx). Galerie ale vyčnívá nad stříšku a z hřiště
// by tabuli zakryla — proto `minPanelBottom`: tabule se zvedne na delších
// sloupech tak, aby spodek panelu byl nad siluetou galerie.
export const SCOREBOARD_X = 36;
const SCOREBOARD_Z = 0;      // střed hřiště
const SCOREBOARD_ROT_Y = -Math.PI / 2;   // čelem k pitche (k -X)

/** O kolik prodloužit sloupy, aby spodek panelu (při výchozí výšce `bottom`) byl aspoň `minBottom`. */
function liftFor(bottom: number, minBottom: number): number {
  return Math.max(0, minBottom - bottom);
}

interface PanelProps { texture: THREE.Texture; minPanelBottom: number }

// L1: dřevěná tabule na vysokých sloupech (přečnívá tribunu)
function WoodenScoreboard({ texture, minPanelBottom }: PanelProps) {
  const poleH = 8 + liftFor(8, minPanelBottom);
  return (
    <group position={[SCOREBOARD_X, 0, SCOREBOARD_Z]} rotation={[0, SCOREBOARD_ROT_Y, 0]}>
      {/* 2 dřevěné sloupky */}
      <mesh position={[-1.4, poleH / 2, 0]} castShadow>
        <boxGeometry args={[0.22, poleH, 0.22]} />
        <meshStandardMaterial color="#5C3A1E" />
      </mesh>
      <mesh position={[1.4, poleH / 2, 0]} castShadow>
        <boxGeometry args={[0.22, poleH, 0.22]} />
        <meshStandardMaterial color="#5C3A1E" />
      </mesh>
      {/* Hlavní tabule nahoře */}
      <mesh position={[0, poleH + 0.7, 0]} castShadow>
        <boxGeometry args={[3.2, 1.4, 0.15]} />
        <meshStandardMaterial color="#8B6F47" roughness={0.95} />
      </mesh>
      <mesh position={[0, poleH + 0.7, 0.08]}>
        <planeGeometry args={[3, 1.2]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

// L2: LED monochromatický - oranžové číslice na černém
function LedMonoScoreboard({ texture, minPanelBottom }: PanelProps) {
  const poleH = 9 + liftFor(9, minPanelBottom);
  return (
    <group position={[SCOREBOARD_X, 0, SCOREBOARD_Z]} rotation={[0, SCOREBOARD_ROT_Y, 0]}>
      <mesh position={[-2.8, poleH / 2, 0]} castShadow>
        <boxGeometry args={[0.25, poleH, 0.25]} />
        <meshStandardMaterial color="#374151" />
      </mesh>
      <mesh position={[2.8, poleH / 2, 0]} castShadow>
        <boxGeometry args={[0.25, poleH, 0.25]} />
        <meshStandardMaterial color="#374151" />
      </mesh>
      <mesh position={[0, poleH + 1, 0]} castShadow>
        <boxGeometry args={[6, 2, 0.25]} />
        <meshStandardMaterial color="#1A1A1A" />
      </mesh>
      <PulsingLedPanel position={[0, poleH + 1, 0.13]} width={5.7} height={1.7} texture={texture} />
    </group>
  );
}

// L3: full-color LED scoreboard
function FullLedScoreboard({ texture, minPanelBottom }: PanelProps) {
  const poleH = 10 + liftFor(10, minPanelBottom);
  return (
    <group position={[SCOREBOARD_X, 0, SCOREBOARD_Z]} rotation={[0, SCOREBOARD_ROT_Y, 0]}>
      <mesh position={[-3.6, poleH / 2, 0]} castShadow>
        <boxGeometry args={[0.3, poleH, 0.3]} />
        <meshStandardMaterial color="#374151" />
      </mesh>
      <mesh position={[3.6, poleH / 2, 0]} castShadow>
        <boxGeometry args={[0.3, poleH, 0.3]} />
        <meshStandardMaterial color="#374151" />
      </mesh>
      {/* LED panel */}
      <mesh position={[0, poleH + 1.3, 0]} castShadow>
        <boxGeometry args={[7.6, 2.6, 0.3]} />
        <meshStandardMaterial color="#1A1A1A" />
      </mesh>
      <PulsingLedPanel position={[0, poleH + 1.3, 0.16]} width={7.4} height={2.4} texture={texture} />
    </group>
  );
}

// ─── Canvas textury ──────────────────────────────────────────

function toTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Napíše text na střed; dlouhé jméno zmenší, a když se nevejde ani pak, zkrátí. */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, size: number, minSize: number, font: string) {
  let shown = text;
  let fontSize = size;
  const apply = () => { ctx.font = `bold ${fontSize}px ${font}`; };
  apply();
  while (ctx.measureText(shown).width > maxWidth && fontSize > minSize) {
    fontSize -= 2;
    apply();
  }
  while (ctx.measureText(shown).width > maxWidth && shown.length > 2) shown = `${shown.slice(0, -2).trimEnd()}…`;
  ctx.fillText(shown, x, y);
}

/** Dřevěná tabule: čísla se věší na háčky, před prvním zápasem jsou háčky prázdné. */
function makeWoodenTexture(match: ScoreboardResult | null): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 200;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#A0826D";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  [c.width / 4, (c.width * 3) / 4].forEach((x, i) => {
    // Vyvěšená tabulka s číslem
    ctx.fillStyle = match ? "#F2D34F" : "#8C7059";
    ctx.fillRect(x - 78, 22, 156, 156);
    ctx.fillStyle = "#3A2A1C";
    ctx.beginPath(); ctx.arc(x, 14, 6, 0, Math.PI * 2); ctx.fill();
    if (!match) return;
    ctx.fillStyle = "#1A1A1A";
    fitText(ctx, String(i === 0 ? match.homeScore : match.awayScore), x, c.height / 2 + 6, 140, 140, 80, "Georgia, serif");
  });
  ctx.fillStyle = "#3A2A1C";
  ctx.font = "bold 130px Georgia, serif";
  ctx.fillText(":", c.width / 2, c.height / 2);
  return toTexture(c);
}

interface LedStyle { font: string; background: string[]; homeName: string; awayName: string; score: string; colon: string }
const LED_MONO: LedStyle = {
  font: "Courier, monospace", background: ["#0A0A0A", "#0A0A0A", "#0A0A0A"],
  homeName: "#F5A623", awayName: "#F5A623", score: "#F5A623", colon: "#F5A623",
};
const LED_COLOR: LedStyle = {
  font: "Arial, sans-serif", background: ["#1D3557", "#0A0A0A", "#A03A4C"],
  homeName: "#9BC4E2", awayName: "#F4A261", score: "#FFFFFF", colon: "#F4A261",
};

/** Světelná tabule: jména a skóre, před prvním zápasem jméno stadionu. */
function makeLedTexture(match: ScoreboardResult | null, stadiumName: string, style: LedStyle): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 1024; c.height = 320;
  const ctx = c.getContext("2d")!;
  const gradient = ctx.createLinearGradient(0, 0, c.width, 0);
  style.background.forEach((color, i) => gradient.addColorStop(i / 2, color));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (!match) {
    ctx.fillStyle = style.score;
    fitText(ctx, stadiumName, c.width / 2, c.height / 2, c.width - 80, 110, 44, style.font);
    return toTexture(c);
  }
  ctx.fillStyle = style.homeName;
  fitText(ctx, match.homeName, c.width / 4, 58, c.width / 2 - 36, 64, 34, style.font);
  ctx.fillStyle = style.awayName;
  fitText(ctx, match.awayName, (c.width * 3) / 4, 58, c.width / 2 - 36, 64, 34, style.font);
  ctx.fillStyle = style.score;
  ctx.font = `bold 190px ${style.font}`;
  ctx.fillText(String(match.homeScore), c.width / 4, 210);
  ctx.fillText(String(match.awayScore), (c.width * 3) / 4, 210);
  ctx.fillStyle = style.colon;
  ctx.fillText(":", c.width / 2, 200);
  return toTexture(c);
}
