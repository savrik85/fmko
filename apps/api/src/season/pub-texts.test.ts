import { describe, expect, it } from "vitest";
import * as texts from "./pub-texts";
import { pubLines, type PubLine } from "./pub-texts";
import type { DistrictPool } from "../data/flavor/district-pool";

type Pool = readonly PubLine[] | DistrictPool<PubLine>;
const pools = Object.entries(texts).filter((e): e is [string, Exclude<Pool, never>] => typeof e[1] === "object");
const textOf = (l: PubLine) => (typeof l === "string" ? l : l.text);
const allLines = (p: Pool): PubLine[] => (Array.isArray(p) ? [...p] : Object.values(p).flat() as PubLine[]);
const DISTRICTS = ["Prachatice", "České Budějovice", "Strakonice", "Praha", undefined];
const days = (temperature: number, district?: string) =>
  Array.from({ length: 3 }, (_, i) => ({ gameDate: `2027-01-0${i + 1}`, temperature, district }));

describe("texty hospody", () => {
  it("jméno je v prvním pádě a není v textu pomlčka", () => {
    for (const [name, pool] of pools) {
      for (const line of allLines(pool)) {
        const t = textOf(line);
        expect(t, name).not.toMatch(/[—–]/);
        expect(t, name).not.toMatch(/\{(name|name1|name2|local|visitor)\}[a-zá-ž]/);
        expect(t, name).not.toMatch(/(?:^|\s)(s|se|od|k|ke|pro|proti|u|bez|do|za|na|o|po|před|vedle|kolem)\s+\{(name|name1|name2|local|visitor|names)\}/i);
        expect(t, name).not.toMatch(/v sobotu|v neděli|v pondělí|v pátek/);
      }
    }
  });

  it("žádná věta není v poolu dvakrát", () => {
    for (const [name, pool] of pools) {
      const list = allLines(pool).map(textOf);
      expect(list.filter((t, i) => list.indexOf(t) !== i), name).toEqual([]);
    }
  });

  it("každý den v roce a v každém okrese je z čeho vybrat", () => {
    for (const [name, pool] of pools) {
      for (const district of DISTRICTS) {
        for (const temperature of [-8, 10, 28]) {
          const sizes = days(temperature, district).map((d) => pubLines(pool, d).length);
          const optional = !Array.isArray(pool) && (pool as DistrictPool<PubLine>).core.length === 0;
          if (optional && sizes[0] === 0) continue;
          for (const size of sizes) expect(size, `${name}/${district}/${temperature}`).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it("větší pool se střídá po třetinách, dva dny po sobě nepadne totéž", () => {
    const [first, second, third] = days(10, "Prachatice").map((d) => new Set(pubLines(texts.STORY_POOL, d)));
    expect([...first].filter((t) => second.has(t) || third.has(t))).toEqual([]);
    expect(first.size + second.size + third.size).toBeGreaterThan(40);
  });

  it("v zimě nikdo nenosí čerstvé houby a v létě nezapadne sněhem", () => {
    const collect = (temperature: number) => pools.flatMap(([, pool]) =>
      DISTRICTS.flatMap((district) => days(temperature, district).flatMap((d) => pubLines(pool, d))));
    expect(collect(-3).filter((t) => /plný košík hřibů|jahod|grilu|zahrádce|koupališt/i.test(t))).toEqual([]);
    expect(collect(27).filter((t) => /sníh|sněhu|ledovk|masopust|svařák|koled|zabíjačk/i.test(t))).toEqual([]);
  });
});
