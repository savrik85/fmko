/** Místní názvy výběrů: každý okres má svoje, žádné dva stejné a každý se vejde na telefon. */
import { describe, expect, it } from "vitest";
import { assignNames, localNames, SQUAD_NAMES } from "./squad-names";

const DISTRICTS = ["Prachatice", "Praha", "České Budějovice", "Český Krumlov", "Strakonice", "Písek", "Příbram", "Česká Lípa"];
const league = (id: string, district: string, last: string | null = null) => ({ id, district, last });

describe("místní názvy výběrů", () => {
  it("má je každý hrající okres, aspoň pět, a nikde se neopakují", () => {
    expect(Object.keys(SQUAD_NAMES).sort()).toEqual([...DISTRICTS].sort());
    for (const district of DISTRICTS) expect(localNames(district).length, district).toBeGreaterThanOrEqual(5);
    const all = Object.values(SQUAD_NAMES).flat().map((n) => n.toLocaleLowerCase("cs"));
    expect(new Set(all).size).toBe(all.length);
  });

  it("každý se na telefonu vejde vedle výsledku", () => {
    for (const name of Object.values(SQUAD_NAMES).flat()) expect(name.length, name).toBeLessThanOrEqual(24);
  });

  it("okres bez vlastních názvů nedostane cizí", () => {
    expect(localNames("Kolín")).toEqual(["Stará garda Kolín"]);
  });
});

describe("kdo dostane jaký název", () => {
  it("ligy jednoho okresu dostanou různé místní názvy", () => {
    const names = assignNames([league("a", "Prachatice"), league("b", "Prachatice"), league("c", "Praha")]);
    expect(names.get("a")).toBe(SQUAD_NAMES.Prachatice[0]);
    expect(names.get("b")).toBe(SQUAD_NAMES.Prachatice[1]);
    expect(names.get("c")).toBe(SQUAD_NAMES.Praha[0]);
  });

  it("název z minula lize zůstane a nikdo jiný ho nedostane", () => {
    const names = assignNames([league("a", "Prachatice"), league("b", "Prachatice", SQUAD_NAMES.Prachatice[0]), league("c", "Praha", "Staří lišáci")]);
    expect(names.get("b")).toBe(SQUAD_NAMES.Prachatice[0]);
    expect(names.get("a")).toBe(SQUAD_NAMES.Prachatice[1]);
    expect(names.get("c")).toBe("Staří lišáci");
  });

  it("když názvy dojdou nebo se dvě ligy z různých let sejdou na stejném, pořád se liší", () => {
    const names = assignNames([league("a", "Kolín"), league("b", "Kolín"), league("c", "Kolín"), league("d", "Praha", "Orli"), league("e", "Praha", "orli")]);
    expect([...names.values()]).toHaveLength(5);
    expect(new Set([...names.values()].map((n) => n.toLocaleLowerCase("cs"))).size).toBe(5);
    expect(names.get("d")).toBe("Orli");
  });
});
