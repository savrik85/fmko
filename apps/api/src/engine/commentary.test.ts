import { describe, it, expect } from "vitest";
import type { MatchEvent } from "@okresni-masina/shared";
import { generateCommentary, generateMatchCommentary, type CommentaryOptions } from "./commentary";
import { COMMENTARY, DISTRICT_COMMENTARY, type Situation } from "./commentary-templates";
import { createRng } from "../generators/rng";
import { simulateMatch, POPISY_ZRANENI } from "./simulation";
import { createTeam } from "./test-helpers/lineup";

/** Věta musí odpovídat tomu, co se na hřišti stalo, a v zápase se nesmí opakovat. */

function ev(partial: Partial<MatchEvent> & Pick<MatchEvent, "type">): MatchEvent {
  return { minute: 30, playerId: 101, playerName: "Josef Novák", teamId: 1, description: "popis z enginu", ...partial };
}

/** Šablona jako regulární výraz, ať se u hotové věty pozná, ze které situace je. */
function matcher(template: string): RegExp {
  return new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, ".*")}$`, "u");
}

function isFrom(line: string, ...situations: Situation[]): boolean {
  return situations.some((s) => COMMENTARY[s].some((t) => matcher(t).test(line)));
}

function possibleLines(event: MatchEvent, home = 1, away = 0, options?: CommentaryOptions): string[] {
  const rng = createRng(1);
  return [...new Set(Array.from({ length: 300 }, () => generateCommentary(rng, event, "TJ Sokol", "SK Lhota", home, away, options)))];
}

function matchLines(events: MatchEvent[], options?: CommentaryOptions, seed = 1): string[] {
  return generateMatchCommentary(createRng(seed), events, "TJ Sokol", "SK Lhota", options).map((l) => l.replace(/^\d+' — /, ""));
}

describe("věta odpovídá tomu, co se stalo", () => {
  it.each([
    ["vedle", "chance_wide"], ["břevno", "chance_bar"], ["tyč", "chance_post"],
    ["chytil brankář", "chance_saved"], ["zblokováno", "chance_blocked"],
  ] as const)("střela „%s“", (detail, situation) => {
    for (const line of possibleLines(ev({ type: "chance", detail }))) expect(isFrom(line, situation), line).toBe(true);
  });

  it("každé zranění z enginu má vlastní věty", () => {
    for (const detail of POPISY_ZRANENI) {
      for (const line of possibleLines(ev({ type: "injury", detail }))) expect(isFrom(line, "injury_other"), `${detail}: ${line}`).toBe(false);
    }
  });

  it.each([
    ["1:0", 1, "goal_opening"], ["1:1", 1, "goal_equalizer"], ["2:1", 1, "goal_lead"],
    ["3:1", 1, "goal_extend"], ["1:3", 1, "goal_reduce"], ["0:1", 2, "goal_opening"], ["2:2", 2, "goal_equalizer"],
  ] as const)("gól na %s (tým %i)", (detail, teamId, situation) => {
    const [home, away] = detail.split(":").map(Number);
    const lines = possibleLines(ev({ type: "goal", detail, teamId, source: "open_play" }), home, away);
    for (const line of lines) expect(isFrom(line, "goal_open", situation), line).toBe(true);
    expect(lines.some((line) => isFrom(line, situation))).toBe(true);
  });

  it("gól ze standardky, penalty, dorážky a brejku má věty svého původu", () => {
    for (const source of ["penalty", "freekick", "corner", "cross", "scramble", "counter"] as const) {
      for (const line of possibleLines(ev({ type: "goal", detail: "1:0", source }))) expect(isFrom(line, `goal_${source}`), line).toBe(true);
    }
  });

  it("žlutá za protesty, druhá žlutá a přímá červená se nepletou", () => {
    const card = (description: string, detail: string) => possibleLines(ev({ type: "card", description, detail }));
    for (const l of card("Žlutá karta pro Josef Novák", "yellow")) expect(isFrom(l, "yellow_foul"), l).toBe(true);
    for (const l of card("Žlutá karta za protesty pro Josef Novák", "yellow")) expect(isFrom(l, "yellow_protest"), l).toBe(true);
    for (const l of card("Druhá žlutá a červená pro Josef Novák!", "red")) expect(isFrom(l, "red_second"), l).toBe(true);
    for (const l of card("Červená karta pro Josef Novák! Zezadu do kotníku a sudí nezaváhal", "red")) expect(isFrom(l, "red_direct"), l).toBe(true);
  });

  it("pokyn z lavičky řekne, na co se taktika mění", () => {
    const lines = possibleLines(ev({ type: "special", detail: "plan:tactic", description: 'Změna taktiky z lavičky: „Vysoký presink"' }));
    for (const line of lines) expect(line).toContain("„Vysoký presink“");
  });

  it("za zraněného nastupuje náhradník se zmínkou o zranění", () => {
    const [, sub] = matchLines([ev({ type: "injury", detail: "koleno" }), ev({ type: "substitution", description: "Střídání: Petr Malý za Josef Novák" })]);
    expect(isFrom(sub, "sub_injury"), sub).toBe(true);
  });

  it("po zákroku a střele vedle, po kterých se kope roh, brankář míč nedrží", () => {
    const corner = ev({ type: "corner", detail: "taken" });
    const [, save] = matchLines([ev({ type: "chance", detail: "chytil brankář" }), ev({ type: "special", detail: "save", teamId: 2 }), corner]);
    expect(isFrom(save, "save_corner"), save).toBe(true);
    const [wide] = matchLines([ev({ type: "chance", detail: "vedle" }), corner]);
    expect(isFrom(wide, "chance_wide_corner"), wide).toBe(true);
  });

  it("konec zápasu: výhra, výprask, remíza, rozstřel a slabý sudí", () => {
    const end = (home: number, away: number, detail = "full_time", options?: CommentaryOptions) => possibleLines(ev({ type: "special", detail }), home, away, options);
    for (const l of end(1, 2)) { expect(isFrom(l, "full_time_win"), l).toBe(true); expect(l).not.toMatch(/TJ Sokol (vyhrává|bere|slaví|má vyhráno)/); }
    for (const l of end(6, 0)) expect(isFrom(l, "full_time_big_win"), l).toBe(true);
    for (const l of end(1, 1)) expect(isFrom(l, "full_time_draw"), l).toBe(true);
    for (const l of end(1, 1, "full_time", { shootoutAfterDraw: true })) expect(isFrom(l, "full_time_shootout"), l).toBe(true);
    for (const l of end(2, 0, "full_time:poor_referee")) expect(isFrom(l, "full_time_poor_referee"), l).toBe(true);
  });

  it("sporné verdikty, incidenty počasí a neznámé situace si nechají větu z enginu", () => {
    for (const detail of ["weather_slip", "weather_puddle", "weather_wind", "ref_error:neuznany_gol", "nová_situace"]) {
      expect(possibleLines(ev({ type: "special", detail }))).toEqual(["popis z enginu"]);
    }
  });

  it("místní věty padnou jen ve svém okrese", () => {
    const corner = ev({ type: "corner", detail: "taken" });
    const local = matcher(DISTRICT_COMMENTARY.Prachatice.corner![0]);
    expect(possibleLines(corner, 0, 0, { district: "Prachatice" }).some((l) => local.test(l))).toBe(true);
    expect(possibleLines(corner, 0, 0, { district: "Praha" }).some((l) => local.test(l))).toBe(false);
  });
});

describe("opakování", () => {
  const simulated = (seed: number) => simulateMatch(createRng(seed), {
    home: createTeam(1, "TJ Sokol", 50), away: createTeam(2, "SK Lhota", 50), weather: "cloudy", isHomeAdvantage: true,
  }).events;
  const strip = (line: string) => line.replace(/[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]\p{L}+ [A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]\p{L}+/gu, "X").replace(/\d+:\d+/g, "#");

  it("v zápase zazní stejná věta podruhé jen výjimečně", () => {
    let total = 0, repeated = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const lines = matchLines(simulated(seed), { rotation: seed }, seed).map(strip);
      total += lines.length;
      repeated += lines.length - new Set(lines).size;
    }
    expect(repeated / total).toBeLessThan(0.02);
  });

  it("dvě kola po sobě sdílejí jen zlomek vět", () => {
    let shared = 0, total = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const previous = new Set(matchLines(simulated(seed), { rotation: seed }, seed).map(strip));
      const lines = matchLines(simulated(seed + 100), { rotation: seed + 1 }, seed + 100).map(strip);
      total += lines.length;
      shared += lines.filter((l) => previous.has(l)).length;
    }
    expect(shared / total).toBeLessThan(0.08);
  });
});
