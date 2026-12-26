/**
 * Vyrobí src/components/landing/fields/district-borders.json: hranice všech okresů a Prahy
 * z veřejné mapové služby ČÚZK (RÚIAN, licence CC BY 4.0), zjednodušené pro mapu na úvodu.
 *
 * Spuštění: node scripts/build-district-borders.mjs [složka se staženými okresy.json a praha.json]
 *
 * Společná hranice dvou okresů je v souboru jen jednou (oblouk) a zjednodušuje se jen jednou,
 * proto mezi sousedy nevznikne mezera. Formát čte src/components/landing/fields/district-borders.ts.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const SERVICE = "https://ags.cuzk.cz/arcgis/rest/services/RUIAN/MapServer";
const QUERY = "outFields=kod,nazev&returnGeometry=true&outSR=4326&geometryPrecision=7&f=geojson";
const SOURCES = [
  { file: "okresy.json", url: `${SERVICE}/15/query?where=1%3D1&${QUERY}` },
  // Praha není okres, její hranice je ve vrstvě krajů.
  { file: "praha.json", url: `${SERVICE}/17/query?where=kod%3D19&${QUERY}` },
];
/** Odchylka od skutečné hranice; na mapě okresu jsou to asi tři body obrazovky. */
const TOLERANCE_KM = 0.2;
/** Souřadnice se ukládají jako celá čísla, 1 = 0,0001 stupně (asi 10 m). */
const PRECISION = 10000;
const KM_PER_DEGREE = 111.32;
const COS_LAT = Math.cos((49.8 * Math.PI) / 180);
const OUTPUT = new URL("../src/components/landing/fields/district-borders.json", import.meta.url);

async function loadFeatures(folder) {
  const all = [];
  for (const { file, url } of SOURCES) {
    const text = folder ? await readFile(join(folder, file), "utf8") : await (await fetch(url)).text();
    all.push(...JSON.parse(text).features);
  }
  return all;
}

const keyOf = (point) => `${point[0]},${point[1]}`;
const toKm = ([lng, lat]) => [lng * COS_LAT * KM_PER_DEGREE, lat * KM_PER_DEGREE];

function ringArea(ring) {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = toKm(ring[i]), q = toKm(ring[(i + 1) % ring.length]);
    area += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(area) / 2;
}

/** Hlavní obrys okresu bez opakovaného posledního bodu; drobné oddělené kousky mapa neukáže. */
function mainRing(geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  if (polygons.some((rings) => rings.length > 1)) throw new Error("Okres má díru, s tou mapa nepočítá.");
  const rings = polygons.map(([ring]) => ring.slice(0, -1)).sort((a, b) => ringArea(b) - ringArea(a));
  for (const small of rings.slice(1)) if (ringArea(small) > 1) throw new Error("Okres má druhou část větší než 1 km².");
  return rings[0];
}

/** Douglas-Peucker: vynechá body, bez kterých se čára neodchýlí o víc než povolenou vzdálenost. */
function simplify(points) {
  const km = points.map(toKm);
  const keep = new Set([0, points.length - 1]);
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop();
    const [ax, ay] = km[from], dx = km[to][0] - ax, dy = km[to][1] - ay;
    const length = dx * dx + dy * dy;
    let far = -1, best = TOLERANCE_KM;
    for (let i = from + 1; i < to; i++) {
      const px = km[i][0] - ax, py = km[i][1] - ay;
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / length));
      const distance = Math.hypot(px - t * dx, py - t * dy);
      if (distance > best) { best = distance; far = i; }
    }
    if (far > 0) { keep.add(far); stack.push([from, far], [far, to]); }
  }
  return points.filter((_, i) => keep.has(i));
}

/** Oblouk jako rozdíly souřadnic: první dvojice je začátek, další posun od předchozího bodu. */
function encode(points) {
  const out = [];
  let lat = 0, lng = 0;
  for (const [pointLng, pointLat] of points) {
    const nextLat = Math.round(pointLat * PRECISION), nextLng = Math.round(pointLng * PRECISION);
    if (out.length > 0 && nextLat === lat && nextLng === lng) continue;
    out.push(nextLat - lat, nextLng - lng);
    lat = nextLat; lng = nextLng;
  }
  return out;
}

const features = await loadFeatures(process.argv[2]);
const outlines = features.map((f) => ({ name: f.properties.nazev === "Hlavní město Praha" ? "Praha" : f.properties.nazev, ring: mainRing(f.geometry) }));
if (outlines.length !== 77) throw new Error(`Čekal jsem 77 okresů, přišlo ${outlines.length}.`);

// Uzel = bod, kde se potkávají aspoň tři hranice. Mezi uzly jsou oblouky.
const neighbours = new Map();
for (const { ring } of outlines) {
  ring.forEach((point, i) => {
    const key = keyOf(point);
    if (!neighbours.has(key)) neighbours.set(key, new Set());
    neighbours.get(key).add(keyOf(ring[(i + 1) % ring.length])).add(keyOf(ring.at(i - 1)));
  });
}

const arcs = [];
const arcIndex = new Map();
const districts = {};
for (const { name, ring } of outlines) {
  const start = ring.findIndex((point) => neighbours.get(keyOf(point)).size > 2);
  if (start < 0) throw new Error(`${name} nemá společnou hranici s nikým.`);
  const closed = [...ring.slice(start), ...ring.slice(0, start + 1)];
  const refs = [];
  let arc = [closed[0]];
  for (const point of closed.slice(1)) {
    arc.push(point);
    if (neighbours.get(keyOf(point)).size <= 2) continue;
    // Stejný oblouk má druhý okres pozpátku; záporné číslo (~index) znamená „čti od konce“.
    const forward = `${keyOf(arc[0])}|${keyOf(arc[1])}`, backward = `${keyOf(arc.at(-1))}|${keyOf(arc.at(-2))}`;
    if (arcIndex.has(forward)) refs.push(arcIndex.get(forward));
    else if (arcIndex.has(backward)) refs.push(~arcIndex.get(backward));
    else {
      arcIndex.set(forward, arcs.length);
      refs.push(arcs.length);
      arcs.push(encode(simplify(arc)));
    }
    arc = [point];
  }
  districts[name] = refs;
}

const sorted = Object.fromEntries(Object.entries(districts).sort(([a], [b]) => a.localeCompare(b, "cs")));
await writeFile(OUTPUT, `${JSON.stringify({ precision: PRECISION, arcs, districts: sorted })}\n`);
console.log(`okresů ${outlines.length}, oblouků ${arcs.length}, bodů ${arcs.reduce((sum, a) => sum + a.length / 2, 0)}`);
