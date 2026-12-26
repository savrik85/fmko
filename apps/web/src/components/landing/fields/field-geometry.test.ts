import { describe, expect, it } from "vitest";
import { districtBorder } from "./district-borders";
import borderData from "./district-borders.json";
import { buildFieldCells, clipCloserTo, mapRatio, type FieldInput, type GeoPoint, type Point } from "./field-geometry";

function area(ring: Point[]): number {
  return Math.abs(ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length];
    return sum + p.x * q.y - q.x * p.y;
  }, 0)) / 2;
}
const areaOf = (rings: Point[][]) => rings.reduce((sum, r) => sum + area(r), 0);

/** Obce rozházené po obdélníku kolem hranice, nechají se jen ty uvnitř (sudý počet průsečíků = venku). */
function villagesInside(border: GeoPoint[], count: number): FieldInput[] {
  const lats = border.map(([lat]) => lat), lngs = border.map(([, lng]) => lng);
  const out: FieldInput[] = [];
  for (let i = 1; out.length < count; i++) {
    const lat = Math.min(...lats) + ((i * 0.754877) % 1) * (Math.max(...lats) - Math.min(...lats));
    const lng = Math.min(...lngs) + ((i * 0.569840) % 1) * (Math.max(...lngs) - Math.min(...lngs));
    const inside = border.filter(([aLat, aLng], k) => {
      const [bLat, bLng] = border[(k + 1) % border.length];
      return aLat > lat !== bLat > lat && lng < aLng + ((bLng - aLng) * (lat - aLat)) / (bLat - aLat);
    }).length % 2 === 1;
    if (inside) out.push({ id: `v${i}`, lat, lng });
  }
  return out;
}

describe("hranice okresů", () => {
  it("má všech 77 okresů a každý uzavřený obrys", () => {
    const names = Object.keys(borderData.districts);
    expect(names).toHaveLength(77);
    for (const name of names) {
      const border = districtBorder(borderData, name);
      expect(border.length, name).toBeGreaterThan(20);
      border.forEach(([lat, lng], i) => {
        const [nextLat, nextLng] = border[(i + 1) % border.length];
        expect(Math.hypot(lat - nextLat, lng - nextLng), `${name}, bod ${i}`).toBeLessThan(0.2);
      });
    }
  });

  it("sousední okresy mají společnou hranici bod na bod i po zhrubnutí", () => {
    for (const step of [0, 1.5]) {
      const keys = (name: string) => new Set(districtBorder(borderData, name, step).map(String));
      const prachatice = keys("Prachatice");
      expect([...keys("Strakonice")].filter((k) => prachatice.has(k)).length).toBeGreaterThan(5);
    }
  });
});

describe("clipCloserTo", () => {
  it("rozdělí tvar U na dvě ramena, když čára projde nad jeho dnem", () => {
    const u = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }, { x: 0, y: 4 }];
    const arms = clipCloserTo([u], { x: 1.5, y: 0 }, { x: 1.5, y: 4 });
    expect(arms.map(area)).toEqual([2, 2]);
    const bottom = clipCloserTo([u], { x: 1.5, y: 4 }, { x: 1.5, y: 0 });
    expect(bottom).toHaveLength(1);
    expect(area(bottom[0])).toBeCloseTo(5);
  });
});

describe("buildFieldCells", () => {
  it.each(Object.keys(borderData.districts))("okres %s je vyplněný beze zbytku a každá obec má políčko", (name) => {
    const border = districtBorder(borderData, name);
    const villages = villagesInside(border, 30);
    const height = Math.round(760 * mapRatio(villages, border));
    const cells = buildFieldCells(villages, border, 760, height);
    expect(cells).toHaveLength(villages.length);
    const whole = areaOf(buildFieldCells([villages[0]], border, 760, height)[0].rings);
    expect(cells.reduce((sum, c) => sum + areaOf(c.rings), 0) / whole).toBeCloseTo(1, 3);
    for (const c of cells) expect(c.inradius, c.id).toBeGreaterThan(0);
  });

  it("obec daleko za hranicí dostane výběžek a vejde se na plátno", () => {
    const border = districtBorder(borderData, "Praha");
    const cells = buildFieldCells([...villagesInside(border, 10), { id: "mesice", lat: 50.1933, lng: 14.5347 }], border, 760, 700);
    expect(cells[0]).toMatchObject({ id: "mesice", isPatch: true });
    expect(cells.filter((c) => c.isPatch)).toHaveLength(1);
    for (const p of cells.flatMap((c) => c.rings.flat())) {
      expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThanOrEqual(760);
      expect(p.y).toBeGreaterThanOrEqual(0); expect(p.y).toBeLessThanOrEqual(700);
    }
  });

  it("bez hranice nic nekreslí", () => {
    expect(buildFieldCells([{ id: "a", lat: 49, lng: 14 }], [], 700, 600)).toEqual([]);
    expect(mapRatio([], [])).toBe(1);
  });
});
