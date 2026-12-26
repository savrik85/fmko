/**
 * Mapa polí na úvodní stránce: každá obec okresu je jedno políčko krajiny.
 * Okres má svou skutečnou hranici (district-borders.ts) a obce si ho rozdělí beze zbytku:
 * políčko není katastr, je to místo, které je k obci nejblíž.
 */

export interface Point { x: number; y: number }

/** Zeměpisná šířka a délka. */
export type GeoPoint = [lat: number, lng: number];

/** `border` = políčko má vlastní hranici (okres na mapě republiky) a nepočítá se ze sousedů. */
export interface FieldInput { id: string; lat: number; lng: number; border?: GeoPoint[] }

export interface FieldCell {
  id: string;
  /** Obrys políčka; členitá hranice okresu ho může rozdělit na víc kousků. */
  rings: Point[][];
  /** Místo pro hřiště a popisek. */
  center: Point;
  /** Vzdálenost středu od nejbližší hrany: kolik místa je v políčku na hřiště. */
  inradius: number;
  /** Pořadí barvy pole; sousední políčka mají různou. */
  tone: number;
  /** Natočení brázd a hřiště ve stupních. */
  angle: number;
  /** Obec leží za skutečnou hranicí okresu, do kterého ve hře patří. */
  isPatch: boolean;
}

/** Barvy polí jsou letní paleta krajiny z 3D stadionu (stadium-3d/scenery-palette.ts), ať úvod a hra vypadají stejně. */
export const FIELD_TONES = ["#CDB65C", "#83A24E", "#DDBE4F", "#6E9F45", "#BDA56A", "#A9B355", "#C2AC62"];
export const PITCH_GREENS = ["#3F8A3A", "#347A31"];

const KM_PER_DEGREE = 111.32;
const PATCH_STEPS = 14;
/** Poloměr výběžku jako násobek vzdálenosti obce od hranice okresu. */
const PATCH_REACH = 1.1;

/** Stálé „náhodné“ číslo 0–1 z textu, ať mapa vypadá při každém načtení stejně. */
export function hash01(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/**
 * Část tvaru, která je blíž k `a` než k `b`. Členitý tvar se může rozpadnout na víc kousků,
 * proto se průsečíky s dělicí čárou seřadí a spojí se vždy dva sousední, mezi kterými je tvar.
 */
export function clipCloserTo(rings: Point[][], a: Point, b: Point): Point[][] {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const nx = b.x - a.x, ny = b.y - a.y;
  const side = (p: Point) => (p.x - mx) * nx + (p.y - my) * ny;
  const along = (p: Point) => (p.y - my) * nx - (p.x - mx) * ny;
  const out: Point[][] = [];
  const chains: Point[][] = [];
  for (const ring of rings) {
    const n = ring.length;
    const sides = ring.map(side);
    const crossing = (i: number, j: number): Point => {
      const t = sides[i] / (sides[i] - sides[j]);
      return { x: ring[i].x + (ring[j].x - ring[i].x) * t, y: ring[i].y + (ring[j].y - ring[i].y) * t };
    };
    const starts = ring.flatMap((_, i) => (sides[i] <= 0 && sides[(i + n - 1) % n] > 0 ? [i] : []));
    if (starts.length === 0 && sides[0] <= 0) out.push(ring);
    for (const start of starts) {
      const chain = [crossing((start + n - 1) % n, start)];
      let i = start;
      for (; sides[i] <= 0; i = (i + 1) % n) chain.push(ring[i]);
      chain.push(crossing((i + n - 1) % n, i));
      chains.push(chain);
    }
  }
  const ends = chains
    .flatMap((chain, i) => [{ chain: i, enters: true, at: along(chain[0]) }, { chain: i, enters: false, at: along(chain[chain.length - 1]) }])
    .sort((p, q) => p.at - q.at);
  const following = new Map<number, number>();
  for (let k = 0; k + 1 < ends.length; k += 2) {
    const [enter, leave] = ends[k].enters ? [ends[k], ends[k + 1]] : [ends[k + 1], ends[k]];
    if (enter.enters && !leave.enters) following.set(leave.chain, enter.chain);
  }
  const used = new Set<number>();
  chains.forEach((_, first) => {
    if (used.has(first)) return;
    const ring: Point[] = [];
    for (let i: number | undefined = first; i !== undefined && !used.has(i); i = following.get(i)) {
      used.add(i);
      ring.push(...chains[i]);
    }
    out.push(ring);
  });
  return out;
}

function signedArea(ring: Point[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    area += p.x * q.y - q.x * p.y;
  }
  return area / 2;
}

function centroidOf(ring: Point[]): Point {
  const area = signedArea(ring);
  if (Math.abs(area) < 1e-9) return ring[0];
  let x = 0, y = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const cross = p.x * q.y - q.x * p.y;
    x += (p.x + q.x) * cross; y += (p.y + q.y) * cross;
  }
  return { x: x / (6 * area), y: y / (6 * area) };
}

/** Vzdálenost bodu od nejbližší hrany; venku z tvaru vychází záporná. */
function clearance(c: Point, ring: Point[]): number {
  let best = Infinity;
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const dx = q.x - p.x, dy = q.y - p.y;
    if (p.y > c.y !== q.y > c.y && c.x < p.x + (dx * (c.y - p.y)) / dy) inside = !inside;
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((c.x - p.x) * dx + (c.y - p.y) * dy) / len));
    best = Math.min(best, Math.hypot(c.x - p.x - t * dx, c.y - p.y - t * dy));
  }
  return inside ? best : -best;
}

const GRID = 9;

/** Střed políčka: těžiště, a když je u kraje nebo mimo (okres stočený kolem města), nejširší místo. */
function centerOf(ring: Point[]): { center: Point; inradius: number } {
  const centroid = centroidOf(ring);
  const atCentroid = clearance(centroid, ring);
  const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
  let box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  let widest = { center: centroid, inradius: atCentroid };
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < GRID * GRID; i++) {
      const p = { x: box.x + (((i % GRID) + 0.5) / GRID) * box.w, y: box.y + ((Math.floor(i / GRID) + 0.5) / GRID) * box.h };
      const room = clearance(p, ring);
      if (room > widest.inradius) widest = { center: p, inradius: room };
    }
    const w = (2 * box.w) / GRID, h = (2 * box.h) / GRID;
    box = { x: widest.center.x - w / 2, y: widest.center.y - h / 2, w, h };
  }
  return atCentroid >= 0.7 * widest.inradius ? { center: centroid, inradius: atCentroid } : widest;
}

/** Vzdušná vzdálenost dvou obcí v km. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const cos = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot((a.lat - b.lat) * KM_PER_DEGREE, (a.lng - b.lng) * KM_PER_DEGREE * cos);
}

/** Těžiště okresu; na mapě republiky určuje, kdo je komu soused. */
export function centerOfBorder(border: GeoPoint[]): GeoPoint {
  const { x, y } = centroidOf(border.map(([lat, lng]) => ({ x: lng, y: lat })));
  return [y, x];
}

/** Obec dál než tohle za hranicí okresu dostane výběžek; menší odchylka je jen nepřesná souřadnice. */
const OUTSIDE_KM = 1;

/** Okres v kilometrech: hranice, políčka a co všechno se musí vejít na plátno. */
function layoutKm(fields: FieldInput[], border: GeoPoint[]) {
  const all = border.length > 0 ? border : fields.flatMap((f) => f.border ?? []);
  const lats = all.map(([lat]) => lat);
  const cos = Math.cos(((Math.min(...lats) + Math.max(...lats)) / 2) * (Math.PI / 180));
  const toKm = ([lat, lng]: GeoPoint): Point => ({ x: lng * cos * KM_PER_DEGREE, y: -lat * KM_PER_DEGREE });
  const outline = border.map(toKm);
  const placed = fields.map((f) => {
    const site = toKm([f.lat, f.lng]);
    const outsideKm = f.border || outline.length === 0 ? 0 : -clearance(site, outline);
    return { id: f.id, site, own: f.border?.map(toKm), outsideKm: outsideKm > OUTSIDE_KM ? outsideKm : 0 };
  });
  const corners = [
    ...all.map(toKm),
    ...placed.filter((f) => f.outsideKm > 0).flatMap(({ site, outsideKm }) => {
      const r = outsideKm * PATCH_REACH;
      return [{ x: site.x - r, y: site.y - r }, { x: site.x + r, y: site.y + r }];
    }),
  ];
  const xs = corners.map((p) => p.x), ys = corners.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  return { outline, placed, midX: (minX + maxX) / 2, midY: (minY + maxY) / 2, widthKm: maxX - minX, heightKm: maxY - minY };
}

/** Nejmenší vypuklý obal bodů (Andrewův algoritmus). */
function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Výběžek k obci za hranicí okresu: nepravidelný kruh kolem ní, dole přirostlý k nejbližšímu kusu hranice. */
function patchAround(id: string, site: Point, distance: number, outline: Point[]): Point[] {
  const around = Array.from({ length: PATCH_STEPS }, (_, k) => {
    const angle = (k / PATCH_STEPS) * Math.PI * 2;
    const r = distance * (PATCH_REACH - 0.25 * hash01(`${id}:${k}`));
    return { x: site.x + Math.cos(angle) * r, y: site.y + Math.sin(angle) * r };
  });
  return convexHull([...around, ...outline.filter((p) => Math.hypot(p.x - site.x, p.y - site.y) < distance * 2)]);
}

/** Poměr výšky k šířce, ve kterém mapa vyplní plátno beze zbytku. */
export function mapRatio(fields: FieldInput[], border: GeoPoint[]): number {
  if (border.length === 0 && !fields.some((f) => f.border)) return 1;
  const { widthKm, heightKm } = layoutKm(fields, border);
  return heightKm / widthKm;
}

/**
 * Políčka na plátně. `border` je hranice okresu, kterou si obce rozdělí; mapa republiky ji nemá,
 * tam má hranici každé políčko samo. Výběžky obcí za hranicí jsou první, ať je zbytek okresu překryje.
 */
export function buildFieldCells(fields: FieldInput[], border: GeoPoint[], width: number, height: number, padding = 8): FieldCell[] {
  if (width <= 0 || height <= 0 || (border.length === 0 && !fields.some((f) => f.border))) return [];
  const { outline, placed, midX, midY, widthKm, heightKm } = layoutKm(fields, border);
  const scale = Math.min((width - 2 * padding) / widthKm, (height - 2 * padding) / heightKm);
  const toCanvas = (p: Point): Point => ({ x: width / 2 + (p.x - midX) * scale, y: height / 2 + (p.y - midY) * scale });
  const canvasOutline = outline.map(toCanvas);
  const items = placed.map((f) => ({ ...f, site: toCanvas(f.site) }));
  const inside = items.filter((f) => f.outsideKm === 0);

  const shapes = items.map((f) => {
    const nearest = inside
      .map((n) => ({ ...n, d: Math.hypot(n.site.x - f.site.x, n.site.y - f.site.y) }))
      .filter((n) => n.id !== f.id && n.d > 0)
      .sort((a, b) => a.d - b.d);
    let rings: Point[][];
    if (f.own) {
      rings = [f.own.map(toCanvas)];
    } else if (f.outsideKm > 0) {
      rings = [patchAround(f.id, f.site, f.outsideKm * scale, canvasOutline)];
    } else {
      rings = [canvasOutline];
      for (const n of nearest) {
        // Dál už jsou jen obce, jejichž dělicí čára políčko mine.
        const reach = Math.max(...rings.flat().map((p) => Math.hypot(p.x - f.site.x, p.y - f.site.y)));
        if (rings.length === 0 || n.d > 2 * reach) break;
        rings = clipCloserTo(rings, f.site, n.site);
      }
    }
    return { ...f, rings, nearest: nearest.slice(0, 6) };
  }).filter((f) => f.rings.length > 0);

  const toneOf = new Map<string, number>();
  return shapes.map((f) => {
    const taken = new Set(f.nearest.map((n) => toneOf.get(n.id)));
    const count = FIELD_TONES.length;
    const first = Math.floor(hash01(f.id) * count);
    const free = Array.from({ length: count }, (_, k) => (first + k) % count).find((tone) => !taken.has(tone));
    const tone = free ?? first;
    toneOf.set(f.id, tone);
    const main = f.rings.reduce((a, b) => (Math.abs(signedArea(b)) > Math.abs(signedArea(a)) ? b : a));
    // Z výběžku je vidět jen část za hranicí okresu, hřiště se proto drží přímo u obce.
    const place = f.outsideKm > 0 ? { center: f.site, inradius: f.outsideKm * scale * 0.9 } : centerOf(main);
    return { id: f.id, rings: f.rings, ...place, tone, angle: Math.round(hash01(`${f.id}:angle`) * 70 - 35), isPatch: f.outsideKm > 0 };
  }).sort((a, b) => Number(b.isPatch) - Number(a.isPatch));
}

/** Obrys políčka pro atribut `d` v SVG. */
export function fieldPath(cell: FieldCell): string {
  return cell.rings.map((ring) => `M${ring.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("L")}Z`).join("");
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
