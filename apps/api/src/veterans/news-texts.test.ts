/** Články o Lize veteránů: šablona, zadání pro model a kontrola toho, co napsal. */
import { describe, expect, it } from "vitest";
import { finalStory, roundPrompt, roundProblem, roundTemplate, type RoundFacts } from "./news-texts";

const facts = (over: Partial<RoundFacts> = {}): RoundFacts => ({
  squad: "Zlatá stezka", opponent: "Strakoničtí dudáci", opponentLeague: "Okresní přebor Strakonice", ours: 2, theirs: 1, round: 2, rounds: 6,
  scorers: [{ name: "Karel Novák", club: "TJ Horní Lhota", goals: 1 }, { name: "Josef Malý", club: "SK Dub", goals: 1 }],
  best: { name: "Petr Starý", club: "Sokol Lom" }, place: 1, size: 4, next: { opponent: "Kamenný most", when: "v sobotu 27. 3." }, ...over,
});
const SEEDS = Array.from({ length: 40 }, (_, i) => `seed-${i}`);

describe("článek po kole", () => {
  it("šablona řekne výsledek, střelce, místo ve skupině a příští zápas", () => {
    for (const seed of SEEDS) {
      const { headline, text } = roundTemplate(facts(), seed);
      // Název výběru bývá i v množném čísle, sloveso proto patří ke slovu „výběr“.
      expect(headline, seed).toMatch(/výběr Zlatá stezka/i);
      for (const part of ["2:1", "áš výběr Zlatá stezka", "výběr Strakoničtí dudáci (Okresní přebor Strakonice)", "Karel Novák", "TJ Horní Lhota", "Josef Malý", "Petr Starý", "1. místo", "výběr Kamenný most", "v sobotu 27. 3."]) expect(text, seed).toContain(part);
      expect(`${headline} ${text}`).not.toMatch(/[–—{}]|undefined|null/);
      expect(roundProblem({ headline, text }, facts()), seed).toBeNull();
      // Skupina bývá v ročníku jediná, čtenář by nevěděl, o jaké je řeč.
      expect(text, seed).not.toMatch(/skupin/i);
    }
    expect(roundPrompt(facts(), "Jsi redaktor.")).not.toMatch(/skupin/i);
  });

  it("výhra, remíza i prohra mají vlastní titulky a bez gólu nikoho nevymyslí", () => {
    const headlines = (over: Partial<RoundFacts>) => new Set(SEEDS.map((s) => roundTemplate(facts(over), s).headline));
    const won = headlines({});
    const lost = headlines({ ours: 0, theirs: 3, scorers: [] });
    const drawn = headlines({ ours: 1, theirs: 1 });
    expect([...won].filter((h) => lost.has(h) || drawn.has(h))).toEqual([]);
    expect(won.size).toBeGreaterThan(2);
    const text = roundTemplate(facts({ ours: 0, theirs: 3, scorers: [] }), "x").text;
    expect(text).not.toContain("Novák");
    expect(text).toContain("0:3");
  });

  it("víc gólů jednoho hráče, poslední kolo a kontumace", () => {
    const one = roundTemplate(facts({ scorers: [{ name: "Karel Novák", club: "SK Dub", goals: 2 }] }), "x").text;
    expect(one).toContain("Karel Novák z klubu SK Dub");
    expect(one).toContain("Oba góly výběru dal Karel Novák");
    // Druhý gól byl vlastní, „oba“ by nesedělo.
    const own = roundTemplate(facts({ scorers: [{ name: "Karel Novák", club: "SK Dub", goals: 1 }] }), "x").text;
    expect(own).not.toMatch(/Jediný|Oba|Všech/);
    const five = roundTemplate(facts({ ours: 5, theirs: 0, scorers: [{ name: "Karel Novák", club: "SK Dub", goals: 5 }] }), "x").text;
    expect(five).toContain("Všech pět gólů výběru dal");
    const last = roundTemplate(facts({ round: 6, next: null }), "x").text;
    expect(last).toMatch(/poslední/);
  });

  it("kontumace má vlastní titulek i text, nikdo v ní nehrál", () => {
    for (const seed of SEEDS) {
      const won = roundTemplate(facts({ ours: 3, theirs: 0, scorers: [], best: null }), seed);
      expect(won.headline, seed).toContain("kontumačně");
      expect(won.text, seed).toContain("kontumačně");
      expect(roundTemplate(facts({ ours: 0, theirs: 3, scorers: [], best: null }), seed).headline, seed).toContain("kontumačně");
      const both = roundTemplate(facts({ ours: 0, theirs: 0, scorers: [], best: null }), seed);
      expect(both.headline, seed).toMatch(/nenastoupil/);
      expect(both.text, seed).toContain("se nehrálo");
    }
  });

  it("text od modelu projde, jen když sedí na fakta", () => {
    const good = {
      headline: "Zlatá stezka bere tři body",
      text: "Výběr Zlatá stezka porazil výběr Strakoničtí dudáci 2:1. Trefili se Karel Novák z klubu TJ Horní Lhota a Josef Malý z klubu SK Dub. Ve skupině je teď na 1. místě a příště hraje výběr Kamenný most.",
    };
    expect(roundProblem(good, facts())).toBeNull();
    const text = (change: (s: string) => string) => roundProblem({ ...good, text: change(good.text) }, facts());
    expect(text((s) => s.replace("2:1", "3:1"))).not.toBeNull();
    expect(text((s) => s.replace("Karel Novák", "Karla Nováka"))).not.toBeNull();
    expect(text((s) => s.replace("výběr Strakoničtí dudáci", "Strakonické dudáky"))).not.toBeNull();
    expect(text((s) => s.replace("Josef Malý z klubu SK Dub", "jeden další hráč"))).not.toBeNull();
    expect(text((s) => `${s} Přišlo 450 lidí.`)).not.toBeNull();
    expect(text((s) => `${s} „Hráli jsme dobře,“ řekl trenér.`)).not.toBeNull();
    expect(text((s) => `${s} Byli to šikovní kluci.`)).not.toBeNull();
    expect(roundProblem({ headline: "x", text: "" }, facts())).not.toBeNull();
  });

  it("zadání pro model nese fakta a zákazy", () => {
    const prompt = roundPrompt(facts(), "Jsi redaktor.");
    for (const part of ["Zlatá stezka", "Strakoničtí dudáci", "Okresní přebor Strakonice", "2:1", "Karel Novák", "1. místo", "Vrať POUZE JSON"]) expect(prompt).toContain(part);
  });
});

describe("článek na konci", () => {
  it("vyjmenuje skupiny s vítězi a odměnami", () => {
    const { headline, text } = finalStory([
      { group: 1, winner: { name: "Zlatá stezka", league: "Schwan liga" }, runnerUp: { name: "Pražský orloj", league: "Kofola liga" }, prize: 100_000, runnerUpPrize: 50_000 },
      { group: 2, winner: { name: "Kamenný most", league: "Okresní přebor Písek" }, runnerUp: null, prize: 70_000, runnerUpPrize: 35_000 },
    ], { name: "Karel Novák", club: "SK Dub", squad: "Zlatá stezka", goals: 5 });
    const plain = text.replace(/\u00a0/g, " ");
    expect(headline).toContain("Liga veteránů");
    for (const part of ["1. skupinu vyhrál výběr Zlatá stezka (Schwan liga)", "100 000 Kč", "výběr Pražský orloj (Kofola liga)", "50 000 Kč", "2. skupinu vyhrál výběr Kamenný most (Okresní přebor Písek)", "Karel Novák", "za výběr Zlatá stezka", "5 gólů"]) expect(plain).toContain(part);
    expect(plain).not.toMatch(/undefined|null|[–—]/);
  });

  it("jediná skupina se nečísluje a bez střelce se o něm nemluví", () => {
    const { text } = finalStory([{ group: 1, winner: { name: "Koněspřežka", league: "A liga" }, runnerUp: { name: "Černá věž", league: "B liga" }, prize: 100_000, runnerUpPrize: 50_000 }], null);
    expect(text).not.toContain("1. skupinu");
    expect(text).not.toMatch(/střelec/i);
  });
});
