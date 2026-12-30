/** Kdy si cizího skauta někdo všimne a co o tom napíše. Jen čisté funkce, databáze je v scout-sightings.db.test.ts. */
import { describe, expect, it } from "vitest";
import { addressFormOf } from "../messaging/address-form";
import { noticeChance, pickTeller, pressKnows, rollSighting, sightingDueAt } from "./scout-sightings";
import {
  PLAYER_SIGHTING_LINES, PUB_SIGHTING_LINES, STAFF_SIGHTING_LINES, fillSighting, playerSightingInstruction, sightingFact, sightingPromptLine,
  sightingTextProblem,
} from "./scout-sighting-texts";

const ids = Array.from({ length: 4000 }, (_, i) => `report-${i}`);
const roll = (reportId: string, o: Partial<Parameters<typeof rollSighting>[0]> = {}) =>
  rollSighting({ reportId, eff: 10, scoutingClubId: "scouting", clubId: "watched", isU21: false, ...o });
const share = (n: number) => n / ids.length;

describe("všimne si skauta někdo?", () => {
  it("lepšího skauta si všimnou míň, nikdy to ale není jisté ani vyloučené", () => {
    expect(noticeChance(0)).toBeCloseTo(0.6);
    expect(noticeChance(20)).toBeCloseTo(0.3);
    expect(noticeChance(12)).toBeLessThan(noticeChance(8));
    expect(noticeChance(35)).toBeCloseTo(0.3);
  });

  it("u průměrného skauta asi ve 45 % případů, klub se pozná zhruba v půlce z nich", () => {
    const seen = ids.map((id) => roll(id)).filter((s) => s !== undefined);
    expect(share(seen.length)).toBeGreaterThan(0.41);
    expect(share(seen.length)).toBeLessThan(0.49);
    const known = seen.filter((s) => s.clubKnown).length / seen.length;
    expect(known).toBeGreaterThan(0.44);
    expect(known).toBeLessThan(0.56);
  });

  it("stejné hlášení dopadne vždycky stejně", () => {
    for (const id of ids.slice(0, 50)) expect(roll(id)).toEqual(roll(id));
  });

  it("do hospody se to dostane jen u hráče áčka", () => {
    const inPub = ids.map((id) => roll(id)).filter((s) => s?.pub).length;
    expect(inPub).toBeGreaterThan(0);
    expect(ids.map((id) => roll(id, { isU21: true })).filter((s) => s?.pub)).toHaveLength(0);
  });

  it("vlastní skaut nikoho nepřekvapí", () => {
    expect(ids.map((id) => roll(id, { clubId: "scouting" })).filter(Boolean)).toHaveLength(0);
  });

  it("redakce ví jen o části skautů a pokaždé o těch samých", () => {
    const known = ids.filter(pressKnows).length;
    expect(share(known)).toBeGreaterThan(0.4);
    expect(share(known)).toBeLessThan(0.5);
    expect(ids.filter(pressKnows)).toEqual(ids.filter(pressKnows));
  });
});

describe("kdo to trenérovi napíše a kdy", () => {
  const tellers = (isU21: boolean, hired: Parameters<typeof pickTeller>[2]) => {
    const n: Record<string, number> = {};
    for (const id of ids) { const by = pickTeller(id, isU21, hired); n[by] = (n[by] ?? 0) + 1; }
    return n;
  };

  it("u U21 nejčastěji její trenér, bez něj vždycky hráč", () => {
    const n = tellers(true, new Set(["u21_coach", "team_manager", "groundskeeper"]));
    expect(Object.keys(n).sort()).toEqual(["player", "u21_coach"]);
    expect(share(n.u21_coach)).toBeGreaterThan(0.6);
    expect(tellers(true, new Set())).toEqual({ player: ids.length });
  });

  it("u áčka hráč, vedoucí mužstva nebo správce hřiště, ale jen ten, koho klub má", () => {
    const n = tellers(false, new Set(["u21_coach", "team_manager", "groundskeeper"]));
    expect(Object.keys(n).sort()).toEqual(["groundskeeper", "player", "team_manager"]);
    expect(n.player).toBeGreaterThan(n.team_manager);
    expect(Object.keys(tellers(false, new Set(["groundskeeper"]))).sort()).toEqual(["groundskeeper", "player"]);
  });

  it("za 3 až 30 hodin od návštěvy, u stejného hlášení vždycky stejně", () => {
    const created = "2026-10-26T05:00:00Z";
    const hours = ids.map((id) => (sightingDueAt(id, created).getTime() - Date.parse(created)) / 3_600_000);
    expect(Math.min(...hours)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...hours)).toBeLessThanOrEqual(30);
    expect(sightingDueAt("report-1", created)).toEqual(sightingDueAt("report-1", created));
  });
});

describe("texty o skautovi", () => {
  const pools: Array<{ who: string; known: readonly string[]; unknown: readonly string[] }> = [
    { who: "hráč", ...PLAYER_SIGHTING_LINES },
    { who: "hospoda", ...PUB_SIGHTING_LINES },
    ...Object.entries(STAFF_SIGHTING_LINES).map(([who, lines]) => ({ who, ...lines })),
  ];
  const genders = ["m", "f"] as const;
  const all = pools.flatMap(({ who, known, unknown }) => [
    ...known.map((line) => ({ who, line, club: "AC Jitona Spůle" })), ...unknown.map((line) => ({ who, line, club: null })),
  ]).flatMap(({ who, line, club }) => genders.flatMap((scoutGender) => genders.map((writerGender) => ({
    who, club, scoutGender, writerGender, line, text: fillSighting(line, { name: "Filip Chval", club, scoutGender, writerGender }),
  }))));

  it("nezůstane v nich nevyplněné místo ani dlouhá pomlčka a nepíšou o klucích", () => {
    for (const { text } of all) {
      expect(text).not.toMatch(/[{}]/);
      expect(text).not.toMatch(/[–—]/);
      expect(text.toLowerCase()).not.toMatch(/kluk|kluci/);
      expect(text).not.toMatch(/\d/);
    }
  });

  it("jméno hráče ani klubu nestojí za předložkou, neskloňují se", () => {
    for (const { line } of all) {
      expect(line).not.toMatch(/\{(name|club)\}[a-zá-ž]/);
      expect(line).not.toMatch(/(?:^|\s)(s|se|od|k|ke|pro|proti|u|bez|do|z|za|na|o|po|před|vedle|kolem)\s+\{(name|club)\}/i);
    }
  });

  it("jméno hráče nejde splést se jménem skauta ani s tím, z jakého klubu hráč je", () => {
    for (const { line } of all) {
      expect(line).not.toMatch(/\{(?:scout|Scout|scoutAcc)\}(?: klubu \{club\})?,? \{name\}/);
      expect(line).not.toMatch(/\{name\} se jmenuje\. Z jak/);
    }
  });

  it("jméno klubu je ve všech, kde ho pozorovatel zná, a v žádném, kde ho nezná", () => {
    for (const { club, text } of all) expect(text.includes("AC Jitona Spůle")).toBe(club !== null);
  });

  it("zaměstnanci a hospoda jmenují hráče, hráč píše sám o sobě", () => {
    for (const { who, text } of all) expect(text.includes("Filip Chval")).toBe(who !== "hráč");
  });

  it("skautka je skautka i ve slovesech", () => {
    const line = "{Scout} klubu {club} tu byl{sa} a {name} {him} zajímal. Poznal{a} jsem {scoutAcc} hned, ale nic z {ofHim} nevypadlo.";
    expect(fillSighting(line, { name: "Jan Malý", club: "SK Čkyně", scoutGender: "f", writerGender: "m" }))
      .toBe("Skautka klubu SK Čkyně tu byla a Jan Malý ji zajímal. Poznal jsem skautku hned, ale nic z ní nevypadlo.");
    expect(fillSighting(line, { name: "Jan Malý", club: "SK Čkyně", scoutGender: "m", writerGender: "f" }))
      .toBe("Skaut klubu SK Čkyně tu byl a Jan Malý ho zajímal. Poznala jsem skauta hned, ale nic z něj nevypadlo.");
  });

  it("o skautce žádný text nemluví jako o pánovi nebo chlapovi", () => {
    const lines = [PLAYER_SIGHTING_LINES, PUB_SIGHTING_LINES, ...Object.values(STAFF_SIGHTING_LINES)].flatMap((l) => [...l.known, ...l.unknown]);
    for (const line of lines) expect(line).not.toMatch(/(?<!\p{L})(?:pán|chlap|chlapík|muž|děda)(?!\p{L})/iu);
  });

  it("„někdo“ má sloveso v mužském rodě, i když to byla skautka", () => {
    for (const { text } of all) expect(text).not.toMatch(/(?:byla|stála|seděla|koukala|dívala|psala)[^.,]* někdo/i);
  });

  it("hráčovy zprávy trenérovi ani netykají, ani nevykají, takže sednou ke každému", () => {
    for (const { who, text } of all) if (who === "hráč") expect(addressFormOf(text), text).toBeNull();
  });

  it("každý má dost variant, aby se hned neopakoval", () => {
    for (const { known, unknown } of pools) {
      expect(new Set(known).size).toBeGreaterThanOrEqual(5);
      expect(new Set(unknown).size).toBeGreaterThanOrEqual(5);
    }
  });
});

describe("co o skautovi ví v rozhovoru", () => {
  it("zaměstnanec řekne, odkud byl, nebo že to neví", () => {
    expect(sightingFact({ name: "Filip Chval", club: "AC Jitona Spůle", scoutGender: "m" }))
      .toBe("Filip Chval tu měl pozorovatele. Byl to skaut klubu AC Jitona Spůle, víc o tom nevím.");
    expect(sightingFact({ name: "Filip Chval", club: null, scoutGender: "f" }))
      .toBe("Filip Chval tu měl pozorovatele. Cizí skautka, ale ze kterého klubu, to nevím.");
  });

  it("hráč ví, jestli si skauta všiml sám, a klub si nevymýšlí", () => {
    expect(sightingPromptLine({ by: "player", club: "AC Jitona Spůle", scoutGender: "m" })).toBe(
      "Nedávno se na tebe byl podívat skaut klubu AC Jitona Spůle. Všiml sis toho sám a napsal jsi to trenérovi. Nemluvil s tebou a nic ti nenabídl.",
    );
    expect(sightingPromptLine({ by: "pub", club: null, scoutGender: "f" })).toBe(
      "V klubu se povídá, že se na tebe nedávno byla podívat cizí skautka. Sám sis ničeho nevšiml. Nemluvila s tebou a nic ti nenabídla. "
      + "Ze kterého klubu to bylo, nevíš a nehádej to.",
    );
  });

  it("zadání pro model jmenuje klub, jen když ho hráč poznal", () => {
    expect(playerSightingInstruction("AC Jitona Spůle", "f")).toContain("Byla se na tebe podívat skautka klubu AC Jitona Spůle.");
    const unknown = playerSightingInstruction(null, "m");
    expect(unknown).toContain("Byl se na tebe podívat cizí skaut.");
    expect(unknown).toContain("žádný klub nejmenuj");
    expect(unknown).not.toMatch(/[{}]/);
  });

  it("text modelu s vymyšleným číslem, nabídkou nebo klubem se nepošle", () => {
    expect(sightingTextProblem("Trenére, u hřiště stál skaut klubu AC Jitona Spůle a koukal na mě.", "AC Jitona Spůle")).toBeNull();
    expect(sightingTextProblem("Koukal na mě skaut klubu SK 1920 Dubá.", "SK 1920 Dubá")).toBeNull();
    expect(sightingTextProblem("Koukal na mě celejch 90 minut.", null)).toContain("číslo");
    expect(sightingTextProblem("Prej mi pošlou nabídku.", null)).toContain("nabídce");
    expect(sightingTextProblem("Tipuju, že byl z TJ Lhenice.", null)).toContain("klub");
    expect(sightingTextProblem("Netuším, odkud byl, trenére.", null)).toBeNull();
  });
});
