/**
 * Mapa polí na úvodní stránce: každá obec okresu je jedno políčko krajiny.
 * Tvary se počítají jen z polohy obcí (Voronoi oříznuté kruhem), žádný mapový podklad
 * se nestahuje. Políčko proto není katastr, jen místo, které je k obci nejblíž.
 */

export interface Point { x: number; y: number }

export interface FieldInput { id: string; lat: number; lng: number }

export interface FieldCell {
  id: string;
  /** Poloha obce na plátně. */
  site: Point;
  polygon: Point[];
  centroid: Point;
  /** Vzdálenost těžiště od nejbližší hrany: kolik místa je v políčku na hřiště. */
  inradius: number;
  /** Pořadí barvy pole; sousední políčka mají různou. */
  tone: number;
  /** Natočení brázd a hřiště ve stupních. */
  angle: number;
}

const KM_PER_DEGREE = 111.32;
const CIRCLE_STEPS = 30;

/** Stálé „náhodné“ číslo 0–1 z textu, ať mapa vypadá při každém načtení stejně. */
export function hash01(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** Část mnohoúhelníku, která je blíž k `a` než k `b`. */
function clipCloserTo(polygon: Point[], a: Point, b: Point): Point[] {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const nx = b.x - a.x, ny = b.y - a.y;
  const side = (p: Point) => (p.x - mx) * nx + (p.y - my) * ny;
  const out: Point[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i], q = polygon[(i + 1) % polygon.length];
    const sp = side(p), sq = side(q);
    if (sp <= 0) out.push(p);
    if ((sp < 0 && sq > 0) || (sp > 0 && sq < 0)) {
      const t = sp / (sp - sq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

function centroidOf(polygon: Point[]): Point {
  let area = 0, x = 0, y = 0;
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i], q = polygon[(i + 1) % polygon.length];
    const cross = p.x * q.y - q.x * p.y;
    area += cross; x += (p.x + q.x) * cross; y += (p.y + q.y) * cross;
  }
  return Math.abs(area) < 1e-9 ? polygon[0] : { x: x / (3 * area), y: y / (3 * area) };
}

function distanceToEdge(c: Point, polygon: Point[]): number {
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i], q = polygon[(i + 1) % polygon.length];
    const dx = q.x - p.x, dy = q.y - p.y;
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((c.x - p.x) * dx + (c.y - p.y) * dy) / len));
    best = Math.min(best, Math.hypot(c.x - p.x - t * dx, c.y - p.y - t * dy));
  }
  return best;
}

/** Vzdušná vzdálenost dvou obcí v km. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const cos = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot((a.lat - b.lat) * KM_PER_DEGREE, (a.lng - b.lng) * KM_PER_DEGREE * cos);
}

/** Obce v kilometrech a dosah políčka: násobek poloměru kruhu, který by na obec vyšel při rovnoměrném rozložení. */
function layoutKm(villages: FieldInput[], spread: number) {
  const midLat = villages.reduce((s, v) => s + v.lat, 0) / villages.length;
  const cos = Math.cos(midLat * (Math.PI / 180));
  const km = villages.map((v) => ({ x: v.lng * cos * KM_PER_DEGREE, y: -v.lat * KM_PER_DEGREE }));
  const minX = Math.min(...km.map((p) => p.x)), maxX = Math.max(...km.map((p) => p.x));
  const minY = Math.min(...km.map((p) => p.y)), maxY = Math.max(...km.map((p) => p.y));
  const area = Math.max(1, (maxX - minX) * (maxY - minY));
  const reachKm = spread * Math.sqrt(area / villages.length / Math.PI);
  return { km, minX, maxX, minY, maxY, reachKm, widthKm: maxX - minX + 2 * reachKm, heightKm: maxY - minY + 2 * reachKm };
}

/** Poměr výšky k šířce, ve kterém okres vyplní plátno beze zbytku. */
export function districtRatio(villages: FieldInput[], spread: number): number {
  if (villages.length === 0) return 1;
  const { widthKm, heightKm } = layoutKm(villages, spread);
  return heightKm / widthKm;
}

export function buildFieldCells(villages: FieldInput[], width: number, height: number, tones: number, spread: number, padding = 8): FieldCell[] {
  if (villages.length === 0 || width <= 0 || height <= 0) return [];
  const { km, minX, maxX, minY, maxY, reachKm, widthKm, heightKm } = layoutKm(villages, spread);
  const scale = Math.min((width - 2 * padding) / widthKm, (height - 2 * padding) / heightKm);
  const offsetX = width / 2 - ((minX + maxX) / 2) * scale;
  const offsetY = height / 2 - ((minY + maxY) / 2) * scale;
  const sites = km.map((p) => ({ x: p.x * scale + offsetX, y: p.y * scale + offsetY }));
  const reach = reachKm * scale;

  const usedTone: number[] = [];
  return villages.map((v, i) => {
    const site = sites[i];
    // Okraj okresu není kružítkem: poloměr se po obvodu trochu mění.
    let polygon: Point[] = Array.from({ length: CIRCLE_STEPS }, (_, k) => {
      const a = (k / CIRCLE_STEPS) * Math.PI * 2;
      const r = reach * (0.86 + 0.14 * hash01(`${v.id}:${k}`));
      return { x: site.x + Math.cos(a) * r, y: site.y + Math.sin(a) * r };
    });
    const byDistance = sites
      .map((s, j) => ({ j, d: Math.hypot(s.x - site.x, s.y - site.y) }))
      .filter((n) => n.j !== i && n.d > 0 && n.d < reach * 2)
      .sort((a, b) => a.d - b.d);
    for (const n of byDistance) polygon = clipCloserTo(polygon, site, sites[n.j]);

    const taken = new Set(byDistance.slice(0, 6).map((n) => usedTone[n.j]));
    const first = Math.floor(hash01(v.id) * tones);
    let tone = first;
    for (let k = 0; k < tones; k++) {
      if (!taken.has((first + k) % tones)) { tone = (first + k) % tones; break; }
    }
    usedTone[i] = tone;

    const centroid = centroidOf(polygon);
    return {
      id: v.id, site, polygon, centroid, inradius: distanceToEdge(centroid, polygon),
      tone, angle: Math.round(hash01(`${v.id}:angle`) * 70 - 35),
    };
  });
}

export interface LabelBox { id: string; lines: string[]; x: number; y: number }

/** Popisky podle důležitosti; který by překryl jiný, ten se vynechá. */
export function placeLabels(
  items: Array<{ id: string; name: string; x: number; y: number }>, fontSize: number, blocked: Array<{ x: number; y: number; w: number; h: number }> = [],
): LabelBox[] {
  const taken = [...blocked];
  const out: LabelBox[] = [];
  for (const it of items) {
    const words = it.name.split(" ");
    const half = Math.ceil(words.length / 2);
    const lines = it.name.length > 11 && words.length > 1 ? [words.slice(0, half).join(" "), words.slice(half).join(" ")] : [it.name];
    const w = Math.max(...lines.map((l) => l.length)) * fontSize * 0.46 + 4;
    const h = lines.length * fontSize + 2;
    const box = { x: it.x - w / 2, y: it.y - fontSize, w, h };
    if (taken.some((t) => box.x < t.x + t.w && t.x < box.x + box.w && box.y < t.y + t.h && t.y < box.y + box.h)) continue;
    taken.push(box);
    out.push({ id: it.id, lines, x: it.x, y: it.y });
  }
  return out;
}
