/**
 * Kde na hřišti stojí která řada. Jedno rozložení pro sestavu áčka i pro rozbor U21.
 * Hřiště je na výšku, brankář dole, útok nahoře. Souřadnice jsou v procentech.
 */

import type { LineupSlot } from "@okresni-masina/shared";

export interface FormationSlot { pos: LineupSlot; x: number; y: number }

export const FORMATION_SLOTS: Record<string, readonly FormationSlot[]> = {
  "4-4-2": [
    { pos: "GK", x: 50, y: 90 },
    { pos: "DEF", x: 18, y: 72 }, { pos: "DEF", x: 39, y: 72 }, { pos: "DEF", x: 61, y: 72 }, { pos: "DEF", x: 82, y: 72 },
    { pos: "MID", x: 18, y: 45 }, { pos: "MID", x: 39, y: 45 }, { pos: "MID", x: 61, y: 45 }, { pos: "MID", x: 82, y: 45 },
    { pos: "FWD", x: 36, y: 18 }, { pos: "FWD", x: 64, y: 18 },
  ],
  "4-3-3": [
    { pos: "GK", x: 50, y: 90 },
    { pos: "DEF", x: 18, y: 72 }, { pos: "DEF", x: 39, y: 72 }, { pos: "DEF", x: 61, y: 72 }, { pos: "DEF", x: 82, y: 72 },
    { pos: "MID", x: 28, y: 48 }, { pos: "MID", x: 50, y: 45 }, { pos: "MID", x: 72, y: 48 },
    { pos: "FWD", x: 22, y: 18 }, { pos: "FWD", x: 50, y: 15 }, { pos: "FWD", x: 78, y: 18 },
  ],
  "3-5-2": [
    { pos: "GK", x: 50, y: 90 },
    { pos: "DEF", x: 28, y: 72 }, { pos: "DEF", x: 50, y: 72 }, { pos: "DEF", x: 72, y: 72 },
    { pos: "MID", x: 12, y: 48 }, { pos: "MID", x: 30, y: 45 }, { pos: "MID", x: 50, y: 42 }, { pos: "MID", x: 70, y: 45 }, { pos: "MID", x: 88, y: 48 },
    { pos: "FWD", x: 36, y: 18 }, { pos: "FWD", x: 64, y: 18 },
  ],
  "4-5-1": [
    { pos: "GK", x: 50, y: 90 },
    { pos: "DEF", x: 18, y: 72 }, { pos: "DEF", x: 39, y: 72 }, { pos: "DEF", x: 61, y: 72 }, { pos: "DEF", x: 82, y: 72 },
    { pos: "MID", x: 12, y: 45 }, { pos: "MID", x: 30, y: 42 }, { pos: "MID", x: 50, y: 40 }, { pos: "MID", x: 70, y: 42 }, { pos: "MID", x: 88, y: 45 },
    { pos: "FWD", x: 50, y: 15 },
  ],
  "5-3-2": [
    { pos: "GK", x: 50, y: 90 },
    { pos: "DEF", x: 12, y: 72 }, { pos: "DEF", x: 30, y: 72 }, { pos: "DEF", x: 50, y: 72 }, { pos: "DEF", x: 70, y: 72 }, { pos: "DEF", x: 88, y: 72 },
    { pos: "MID", x: 28, y: 45 }, { pos: "MID", x: 50, y: 42 }, { pos: "MID", x: 72, y: 45 },
    { pos: "FWD", x: 36, y: 18 }, { pos: "FWD", x: 64, y: 18 },
  ],
  "3-4-3": [
    { pos: "GK", x: 50, y: 90 },
    { pos: "DEF", x: 28, y: 72 }, { pos: "DEF", x: 50, y: 72 }, { pos: "DEF", x: 72, y: 72 },
    { pos: "MID", x: 14, y: 48 }, { pos: "MID", x: 38, y: 45 }, { pos: "MID", x: 62, y: 45 }, { pos: "MID", x: 86, y: 48 },
    { pos: "FWD", x: 22, y: 18 }, { pos: "FWD", x: 50, y: 15 }, { pos: "FWD", x: 78, y: 18 },
  ],
};

/** Barva kolečka hráče podle řady. */
export const POSITION_BG: Record<string, string> = { GK: "bg-gold-500", DEF: "bg-blue-500", MID: "bg-pitch-500", FWD: "bg-card-red" };
