import { describe, expect, it } from "vitest";
import { createRng } from "../generators/rng";
import { generateBetweenRoundEvents } from "./between-rounds";
import { QUARREL_TEXTS } from "./between-rounds-texts";
import { QUARREL_TOPICS } from "./quarrel";
import type { GeneratedPlayer } from "../generators/player";

function player(over: Partial<GeneratedPlayer> = {}): GeneratedPlayer {
  return {
    firstName: "Jan", lastName: "Novák", age: 25, position: "MID",
    patriotism: 60, morale: 60, temper: 40, injuryProneness: 50,
    ...over,
  } as GeneratedPlayer;
}

function run(squad: GeneratedPlayer[], attendance?: number[], rounds = 4000) {
  const events = [];
  for (let seed = 1; seed <= rounds; seed++) {
    events.push(...generateBetweenRoundEvents(createRng(seed), squad, 0, 50, null, 5, undefined, attendance));
  }
  return events;
}

describe("mezikolové události na škále 0–100", () => {
  it("na tréninku se nezraní hráč, který na trénink nechodí", () => {
    const squad = [player(), player({ injuryProneness: 100 }), player()];
    const injuries = run(squad, [1, 0, 1]).filter((e) => e.effect?.type === "injury");
    expect(injuries.length).toBeGreaterThan(20);
    expect(injuries.every((e) => e.effect?.playerIndex !== 1)).toBe(true);
  });

  it("křehký hráč se na tréninku zraní častěji než železný", () => {
    const squad = [player({ injuryProneness: 5 }), player({ injuryProneness: 100 })];
    const injuries = run(squad).filter((e) => e.effect?.type === "injury");
    const fragile = injuries.filter((e) => e.effect?.playerIndex === 1).length;
    expect(fragile).toBeGreaterThan(injuries.length - fragile);
  });

  it("hráč s nízkým patriotismem a morálkou umí chtít odejít", () => {
    const squad = [player({ patriotism: 25, morale: 20 }), player()];
    expect(run(squad).some((e) => e.effect?.type === "player_leave")).toBe(true);
  });

  it("hádku v kabině nevyvolají průměrně vznětliví hráči", () => {
    const squad = [player({ temper: 40 }), player({ temper: 55 }), player({ temper: 60 })];
    expect(run(squad).some((e) => e.title === "Hádka v kabině")).toBe(false);
  });
});

/**
 * Čkyně 14. 12.: asistent napsal „Lukáš Pešek se pohádal s Filip Cipín“ a oba to pak trenérovi
 * v SMS popřeli. Událost nevěděla, koho se týká ani kvůli čemu se to semlelo.
 */
describe("hádka v kabině", () => {
  const squad = [
    player({ firstName: "Lukáš", lastName: "Pešek", temper: 80 }),
    player({ temper: 40 }),
    player({ firstName: "Filip", lastName: "Cipín", temper: 75 }),
  ];
  const quarrels = run(squad).filter((e) => e.title === "Hádka v kabině");

  it("nese oba hráče a důvod z poolu, pokaždé jiný", () => {
    expect(quarrels.length).toBeGreaterThan(20);
    for (const e of quarrels) {
      expect([...(e.effect?.quarrel?.playerIndexes ?? [])].sort()).toEqual([0, 2]);
      expect(QUARREL_TOPICS).toContain(e.effect?.quarrel?.about);
    }
    expect(new Set(quarrels.map((e) => e.effect?.quarrel?.about)).size).toBeGreaterThan(5);
  });

  it("text má obě jména v prvním pádě a říká, kvůli čemu to bylo", () => {
    for (const e of quarrels) {
      expect(e.description).toMatch(/(^|\. )(Lukáš Pešek a Filip Cipín|Filip Cipín a Lukáš Pešek) (se|na sebe|spolu) /);
      // Důvod stojí vždy těsně před tečkou, některé mají uvnitř vedlejší větu („tomu, kdo měl vynést koš“).
      expect(e.description).toContain(`kvůli ${e.effect!.quarrel!.about}.`);
      expect(e.description).not.toMatch(/[{}—]/);
    }
    const withoutReason = quarrels.map((e) => e.description.replace(e.effect!.quarrel!.about, "").replace(/Lukáš Pešek|Filip Cipín/g, ""));
    expect(new Set(withoutReason).size).toBe(QUARREL_TEXTS.length);
  });
});
