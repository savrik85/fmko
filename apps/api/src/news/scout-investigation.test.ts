/** Texty rubriky Zpravodaj zjistil: šablony, pokyny pro model a kontrola toho, co model napíše. */
import { describe, expect, it } from "vitest";
import type { ScoutStory } from "./scout-leads";
import { publishAt } from "./scout-investigation";
import { investigationProblem, investigationPrompt, investigationTemplate, type InvestigationFacts } from "./scout-investigation-texts";

const visitor = (name: string, over: Partial<ScoutStory["visitors"][number]> = {}) =>
  ({ id: name, name, leagueId: "l1", human: true, scoutGender: "m" as const, wanted: [], targeted: false, ...over });
const facts = (over: Partial<InvestigationFacts> = {}): InvestigationFacts => ({
  story: {
    reportId: "r-1", visitedAt: "2026-12-27T05:00:00Z",
    player: { id: "p1", name: "Filip Chval", position: "MID", isU21: false },
    club: { id: "c1", name: "MFK Schwan Vlachovo Březí", leagueId: "l1", human: true },
    visitors: [visitor("AC Jitona Spůle", { wanted: ["MID", "FWD"] })],
  },
  age: 22, goals: 7, ...over,
});
const withStory = (over: Partial<ScoutStory>, rest: Partial<InvestigationFacts> = {}) => facts({ story: { ...facts().story, ...over }, ...rest });

const CASES: Array<[string, InvestigationFacts]> = [
  ["jeden klub, hledaný post a góly", facts()],
  ["skautka, bez postu a bez gólů", withStory({ visitors: [visitor("SK Klid", { scoutGender: "f" })] }, { goals: 0 })],
  ["dva kluby", withStory({ visitors: [visitor("SK Klid"), visitor("AC Jitona Spůle")] })],
  ["skaut přijel přímo za ním", withStory({ visitors: [visitor("SK Klid", { targeted: true, wanted: ["MID"] })] })],
  ["hráč U21, jeden gól", withStory({ player: { id: "p2", name: "Adam Horák", position: "GK", isU21: true } }, { goals: 1, age: 18 })],
];

describe("článek bez modelu", () => {
  it.each(CASES)("%s: řekne kdo, odkud a kdo za ním jezdí, a nic si nevymyslí", (_, f) => {
    for (let i = 0; i < 60; i++) {
      const { headline, text } = investigationTemplate(f, `s-${i}`);
      const all = `${headline} ${text}`;
      expect(investigationProblem({ headline, text }, f)).toBeNull();
      expect(text).toContain(f.story.player.name);
      expect(text).toContain(f.story.club.name);
      for (const v of f.story.visitors) expect(text).toContain(v.name);
      expect(all).not.toMatch(/[{}–—]|undefined|null|NaN|kluk/i);
      expect(headline.length).toBeLessThanOrEqual(90);
      if (!f.goals) expect(all).not.toMatch(/gól/i);
    }
  });

  it("titulek, začátek a konec neopakují stejný vtip", () => {
    for (const [, f] of CASES) {
      for (let i = 0; i < 120; i++) {
        const { headline, text } = investigationTemplate(f, `s-${i}`);
        for (const motif of ["plot", "blok"]) {
          expect(`${headline} ${text}`.toLowerCase().split(motif).length - 1, `${headline} ${text}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("koho klub hledá, napíše jen u hráče, který na takovém postu hraje", () => {
    const texts = (position: string) => Array.from({ length: 60 }, (_, i) =>
      investigationTemplate(withStory({ player: { ...facts().story.player, position } }), `s-${i}`).text).join(" ");
    expect(texts("FWD")).toContain("záložníka nebo útočníka");
    expect(texts("GK")).not.toMatch(/záložníka|posily/);
  });

  it("texty se střídají", () => {
    const texts = new Set(Array.from({ length: 60 }, (_, i) => JSON.stringify(investigationTemplate(facts(), `s-${i}`))));
    expect(texts.size).toBeGreaterThan(20);
  });

  it("skautka má ženský rod", () => {
    const f = CASES[1][1];
    const texts = Array.from({ length: 60 }, (_, i) => investigationTemplate(f, `s-${i}`).text).join(" ");
    expect(texts).toContain("skautka klubu SK Klid");
    expect(texts).not.toMatch(/skaut klubu SK Klid/);
  });
});

describe("pokyny pro model", () => {
  it("fakta jsou v bloku dat, i s hledaným postem, a zakáže nabídky i citace", () => {
    const prompt = investigationPrompt(facts(), "Článek píše Jana Tichá.");
    expect(prompt).toContain("Článek píše Jana Tichá.");
    expect(prompt).toMatch(/<<<DATA[\s\S]*Filip Chval[\s\S]*AC Jitona Spůle[\s\S]*záložníka nebo útočníka[\s\S]*<<<KONEC/);
    expect(prompt).toContain("Nikoho necituj");
    expect(prompt).toContain("klub shání");
    expect(investigationPrompt(CASES[4][1], "")).not.toContain("klub shání");
    expect(prompt).not.toMatch(/[–—]/);
  });
});

describe("kontrola článku od modelu", () => {
  const good = "Filip Chval z klubu MFK Schwan Vlachovo Březí má pozorovatele. Přijel se na něj podívat skaut klubu AC Jitona Spůle.";
  it("dobrý text projde", () => {
    expect(investigationProblem({ headline: "Filip Chval je v hledáčku", text: good }, facts())).toBeNull();
  });
  it.each([
    ["nabídka", `${good} Nabídka už leží na stole.`],
    ["částka", `${good} Stát by měl 40 000 Kč.`],
    ["číslo mimo fakta", `${good} Letos dal 12 branek.`],
    ["citace", `${good} „Přijel jsem se jen podívat,“ řekl skaut.`],
    ["chybí klub skauta", "Filip Chval z klubu MFK Schwan Vlachovo Březí má pozorovatele. Odkud přijel, to redakce tají, ale ví to moc dobře."],
    ["chybí hráč", "Do klubu MFK Schwan Vlachovo Březí přijel skaut klubu AC Jitona Spůle. Za kým, to redakce tají, ale ví to moc dobře."],
    ["oslovení hráče klukem", `${good} Je to šikovný kluk.`],
    ["moc krátké", "Filip Chval, AC Jitona Spůle."],
  ])("%s neprojde", (_, text) => {
    expect(investigationProblem({ headline: "Filip Chval je v hledáčku", text }, facts())).not.toBeNull();
  });
  it.each([
    ["Filip Chval", "Skauti na stopě Chvala"],
    ["Jan Pokorný", "Janu Pokornému se dívají na nohy"],
    ["Petr Sedláček", "Kdo sleduje Petra Sedláčka?"],
    ["Adam Vácha", "Za Váchou se jezdí z daleka"],
  ])("%s smí být jen v 1. pádě, „%s“ neprojde", (name, headline) => {
    const f = withStory({ player: { ...facts().story.player, name } });
    const text = good.replace("Filip Chval", name);
    expect(investigationProblem({ headline: `${name} je v hledáčku`, text }, f)).toBeNull();
    expect(investigationProblem({ headline, text }, f)).toBe("skloňuje jméno hráče");
  });
  it("titulek musí mít rozumnou délku", () => {
    expect(investigationProblem({ headline: "Aha", text: good }, facts())).not.toBeNull();
    expect(investigationProblem({ headline: "x".repeat(121), text: good }, facts())).not.toBeNull();
  });
});

describe("kdy článek vyjde", () => {
  it("den až čtyři dny po návštěvě, pokaždé stejně", () => {
    for (let i = 0; i < 200; i++) {
      const at = publishAt(`r-${i}`, "2026-12-27T05:00:00Z");
      const days = (at.getTime() - Date.parse("2026-12-27T05:00:00Z")) / 86_400_000;
      expect(days).toBeGreaterThanOrEqual(1);
      expect(days).toBeLessThanOrEqual(4);
      expect(publishAt(`r-${i}`, "2026-12-27T05:00:00Z")).toEqual(at);
    }
  });
});
