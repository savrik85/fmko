import { describe, expect, it } from "vitest";
import type { DistrictClub, DistrictPageData } from "../../../lib/public-district";
import { districtJsonLd } from "../../../lib/seo";
import { districtDescription, districtFacts, districtTitle, levelLabel, managersCount, roundTime } from "./district-text";

const club = (id: string, isAi: boolean): DistrictClub => ({
  id, name: `FK ${id}`, isAi, villageId: "v", site: isAi ? null : id, leagueName: "Liga", primaryColor: "#000000", secondaryColor: "#ffffff",
  badge: { pattern: null, primary: null, secondary: null, initials: null, symbol: null },
});
const district = (over: Partial<DistrictPageData>): DistrictPageData => ({
  name: "Prachatice", slug: "prachatice", managers: 0, founderFree: false, full: false, closed: false, freeSlots: null, season: 3,
  villages: [], clubs: [], leagues: [], news: [], others: [], ...over,
});
const league = (name: string, level: string) => ({ id: name, name, level, table: [], movement: { promotion: false, relegation: false }, lastRound: null, nextRound: null, scorers: [] });

describe("kdo v okrese hraje", () => {
  it.each([
    [[club("a", false), club("b", false)], "Všechny 2 kluby tu vedou lidé."],
    [["a", "b", "c", "d", "e"].map((id) => club(id, false)), "Všech 5 klubů tu vedou lidé."],
    [[club("a", false), club("b", true), club("c", true), club("d", true), club("e", true)], "Hraje tu 5 klubů, 1 vede člověk a 4 zatím počítač."],
    [["a", "b", "c", "d", "e"].map((id, i) => club(id, i > 1)), "Hraje tu 5 klubů, 2 vedou lidé a 3 zatím počítač."],
  ])("věta sedí na počty (%#)", (clubs, sentence) => {
    expect(districtFacts(district({ clubs }))[0]).toBe(sentence);
  });

  it("prázdný okres řekne, kdo může začít, a plný neslibuje místo", () => {
    expect(districtFacts(district({ founderFree: true }))[0]).toContain("Kdo založí klub první");
    expect(districtFacts(district({}))[0]).toBe("Okres je otevřený a čeká na svůj první klub.");
    expect(districtFacts(district({ clubs: [club("a", false)], full: true, freeSlots: 0 })).join(" ")).toMatch(/plný/);
    expect(districtFacts(district({ clubs: [club("a", false)], freeSlots: 14 })).join(" ")).toContain("Volných míst pro nové kluby: 14.");
  });
});

describe("zavřený okres", () => {
  const shut = { full: true, closed: true, freeSlots: 0 };
  it("bez klubů netvrdí, že je otevřený ani plný", () => {
    expect(districtFacts(district(shut))).toEqual(["Okres je zatím zavřený. Zapiš se a dáme ti vědět, až ho otevřeme."]);
    expect(districtDescription(district({ ...shut, name: "Český Krumlov" }))).not.toMatch(/otevřený|Založ/);
  });
  it("s kluby řekne, kdo hraje a že nové kluby nebere", () => {
    const text = districtFacts(district({ ...shut, clubs: [club("a", false), club("b", false)] })).join(" ");
    expect(text).toBe("Všechny 2 kluby tu vedou lidé. Nové kluby sem teď nebereme. Zapiš se a dáme ti vědět, až registraci otevřeme.");
  });
});

describe("texty pro vyhledávače", () => {
  it.each(["Prachatice", "České Budějovice"])("titulek okresu %s se vejde do výsledků a říká, že jde o hru", (name) => {
    expect(districtTitle(name).length).toBeLessThanOrEqual(60);
    expect(districtTitle(name)).toContain("manažeru Prales");
  });
  it("popisek má soutěže okresu a vejde se", () => {
    const text = districtDescription(district({ clubs: [club("a", false)], leagues: [league("Schwan liga", "okresni_prebor"), league("III. třída Prachatice", "okresni_soutez")] }));
    expect(text).toContain("Schwan liga a III. třída Prachatice");
    expect(text.length).toBeLessThanOrEqual(185);
  });
  it("strukturovaná data uvádějí jen kluby s webem a žádnou sportovní událost", () => {
    const text = JSON.stringify(districtJsonLd(district({ clubs: [club("human", false), club("robot", true)] }), "T", "D"));
    expect(text).toContain("/klub/human");
    expect(text).not.toMatch(/robot|SportsEvent/);
  });
});

it("stupeň soutěže se píše, jen když není ve jménu ligy", () => {
  expect(levelLabel(league("Schwan liga", "okresni_prebor"), "Prachatice")).toBe("Okresní přebor");
  expect(levelLabel(league("Kofola liga", "okresni_prebor"), "Praha")).toBe("Přebor Prahy");
  expect(levelLabel(league("III. třída Prachatice", "okresni_soutez"), "Prachatice")).toBeNull();
});

it("čas kola je pražský a počty mají správný tvar", () => {
  expect(roundTime("2027-01-03T17:00:00.000Z")).toBe("neděle 3. ledna v 18:00");
  expect([1, 3, 28].map(managersCount)).toEqual(["1 manažer", "3 manažeři", "28 manažerů"]);
});
