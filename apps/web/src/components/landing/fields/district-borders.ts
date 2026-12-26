import type { GeoPoint } from "./field-geometry";

/**
 * Skutečné hranice okresů. Data: ČÚZK, RÚIAN, licence CC BY 4.0, zjednodušeno.
 * Soubor district-borders.json vyrábí scripts/build-district-borders.mjs: společná hranice
 * dvou okresů je v něm jen jednou a okres je seznam takových oblouků (~index = pozpátku).
 */
export interface DistrictBorderData {
  precision: number;
  arcs: number[][];
  districts: Record<string, number[]>;
}

const KM_PER_DEGREE = 111.32;

function decodeArc(arc: number[], precision: number, minStepKm: number): GeoPoint[] {
  const points: GeoPoint[] = [];
  let lat = 0, lng = 0;
  for (let i = 0; i < arc.length; i += 2) {
    lat += arc[i]; lng += arc[i + 1];
    points.push([lat / precision, lng / precision]);
  }
  if (minStepKm <= 0) return points;
  // Oba sousedé čtou stejný oblouk, takže vynechané body mezi nimi neudělají mezeru.
  let last = points[0];
  return points.filter((p, i) => {
    if (i === 0 || i === points.length - 1) return true;
    const step = Math.hypot(p[0] - last[0], (p[1] - last[1]) * Math.cos((p[0] * Math.PI) / 180)) * KM_PER_DEGREE;
    if (step < minStepKm) return false;
    last = p;
    return true;
  });
}

/** Obrys okresu; `minStepKm` vynechá body blíž u sebe (mapa celé republiky je nepotřebuje). */
export function districtBorder(data: DistrictBorderData, district: string, minStepKm = 0): GeoPoint[] {
  return (data.districts[district] ?? []).flatMap((ref) => {
    const points = decodeArc(data.arcs[ref < 0 ? ~ref : ref], data.precision, minStepKm);
    // Konec oblouku je začátek dalšího.
    return (ref < 0 ? points.reverse() : points).slice(1);
  });
}
