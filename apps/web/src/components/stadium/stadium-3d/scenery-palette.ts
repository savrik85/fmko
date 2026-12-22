import * as THREE from "three";
import type { SceneryLook } from "./scene-setting";

/** Barvy krajiny kolem stadionu v jednom ročním období. */
export interface SceneryPalette {
  /** Louka za plotem. */
  meadow: string;
  /** Posekaný trávník uvnitř plotu. */
  lawn: string;
  hills: string[];
  fields: string[];
  /** Pole, které jednou za čas vystřídá ostatní (řepka na jaře, dozrálé obilí v létě). */
  accentField: { color: string; share: number } | null;
  conifers: string[];
  /** Koruny listnáčů; bez listí je to barva větví. */
  crowns: string[];
  /** Listnáče stojí bez listí. */
  bare: boolean;
  /** Listnáče ve vzdáleném lese. */
  forestBroadleaf: string[];
  /** Vzdálené hřebeny: les a louky na nich. */
  ridgeForest: string;
  ridgeMeadow: string;
}

const PALETTES: Record<SceneryLook, SceneryPalette> = {
  spring: {
    meadow: "#6B9A42",
    lawn: "#8DB45A",
    hills: ["#6A9A42", "#74A349", "#7DA94F"],
    fields: ["#7DA84A", "#6C9A3F", "#93B95C", "#5F9440", "#8A6A4A", "#A07C58", "#86AF52"],
    accentField: { color: "#E3CB2E", share: 0.24 },
    conifers: ["#3C6E3A", "#457A41", "#51864A"],
    crowns: ["#7DB550", "#8FC25E", "#A2CC6E", "#86BA57", "#F0DDE2", "#F6EFEA"],
    bare: false,
    forestBroadleaf: ["#86B857", "#99C468", "#78AC4E"],
    ridgeForest: "#3F6B45",
    ridgeMeadow: "#8DB35F",
  },
  summer: {
    meadow: "#6A9340",
    lawn: "#8BA855",
    hills: ["#67903F", "#719845", "#7C9F4B"],
    fields: ["#CDB65C", "#C2AC62", "#6E9F45", "#5B8A38", "#A9B355", "#BDA56A", "#83A24E"],
    accentField: { color: "#DDBE4F", share: 0.16 },
    conifers: ["#38693A", "#427440", "#4C7F47"],
    crowns: ["#4F8A3A", "#5C9843", "#6BA54D", "#79AE55"],
    bare: false,
    forestBroadleaf: ["#5E9445", "#6CA04D", "#548A40"],
    ridgeForest: "#3B6547",
    ridgeMeadow: "#88A65A",
  },
  autumn: {
    meadow: "#86904B",
    lawn: "#929F55",
    hills: ["#838A48", "#8E914D", "#79854A"],
    fields: ["#8A6848", "#7C5E40", "#6E5238", "#BBA66C", "#AE9A5E", "#8CA557", "#9A7853"],
    accentField: null,
    conifers: ["#3D6A3C", "#477442", "#527D48"],
    crowns: ["#CB7A2E", "#DDA338", "#B9552D", "#C9B540", "#A89B42", "#D88A33"],
    bare: false,
    forestBroadleaf: ["#C98634", "#B4612F", "#D3A63E", "#A98F3C"],
    ridgeForest: "#5F6540",
    ridgeMeadow: "#A09A5C",
  },
  winter: {
    meadow: "#8B8C5E",
    lawn: "#969A62",
    hills: ["#86875C", "#918F64", "#7E835A"],
    fields: ["#6F5843", "#7D644C", "#614D3C", "#7E9458", "#8E9A62", "#8A7257", "#9C9268"],
    accentField: null,
    conifers: ["#3A5F3E", "#446A45", "#4E744C"],
    crowns: ["#77614F", "#84705D", "#69574A", "#8B7763"],
    bare: true,
    forestBroadleaf: ["#87735F", "#7A6857", "#927E69"],
    ridgeForest: "#46594C",
    ridgeMeadow: "#9A9877",
  },
  snow: {
    meadow: "#E8EDF2",
    lawn: "#EEF2F6",
    hills: ["#E2E8F0", "#E6ECF2", "#DCE4EC"],
    fields: ["#E9EEF3", "#DFE6EC", "#D3DBE3", "#C4BEB4"],
    accentField: null,
    conifers: ["#4B6C52", "#C9D6DE", "#E4EBF1", "#5A7A5F"],
    crowns: ["#A79E97", "#BDB7B1", "#948A82"],
    bare: true,
    forestBroadleaf: ["#A9A29C", "#BBB6B1"],
    ridgeForest: "#7F919B",
    ridgeMeadow: "#E3EAF0",
  },
};

const HOARFROST = new THREE.Color("#E3EAEE");

function frosted(color: string, amount: number): string {
  return `#${new THREE.Color(color).lerp(HOARFROST, amount).getHexString()}`;
}

/** Barvy krajiny pro dané období. Jinovatka všechno venku zesvětlí, na sněhu už vidět není. */
export function getSceneryPalette(look: SceneryLook, frost: boolean): SceneryPalette {
  const base = PALETTES[look];
  if (!frost || look === "snow") return base;
  return {
    ...base,
    meadow: frosted(base.meadow, 0.42),
    lawn: frosted(base.lawn, 0.4),
    hills: base.hills.map((c) => frosted(c, 0.42)),
    fields: base.fields.map((c) => frosted(c, 0.34)),
    accentField: base.accentField && { ...base.accentField, color: frosted(base.accentField.color, 0.34) },
    conifers: base.conifers.map((c) => frosted(c, 0.36)),
    crowns: base.crowns.map((c) => frosted(c, 0.6)),
    forestBroadleaf: base.forestBroadleaf.map((c) => frosted(c, 0.5)),
    ridgeForest: frosted(base.ridgeForest, 0.22),
    ridgeMeadow: frosted(base.ridgeMeadow, 0.45),
  };
}
