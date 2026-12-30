import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "./ai-player-chat";
import type { PlayerSnapshot } from "./ai-player-scenarios";
import { COACH_REST_REASONS, SKIP_PLEDGE_REASONS } from "./attendance-pledge";
import { parseLastTraining, trainingFactLines, type TrainingFacts } from "./training-facts";

const NOW = new Date("2026-12-30T08:04:00Z");
const TICK = "2026-12-30T03:00:40.227Z";
const result = (o: Record<string, unknown> = {}) => JSON.stringify({
  attendance: [
    { playerId: "kozak", playerName: "František Kozák", attended: false, reason: "Vymetá kominík, musí být doma" },
    { playerId: "riha", playerName: "Petr Říha", attended: true },
    { playerId: "rest", playerName: "Jan Volný", attended: false, reason: COACH_REST_REASONS[0] },
    { playerId: "told", playerName: "Jan Hlásil", attended: false, reason: SKIP_PLEDGE_REASONS[0] },
  ],
  rested: [{ playerId: "off", playerName: "Karel Pauza" }],
  ...o,
});
const facts = (o: Partial<TrainingFacts> = {}): TrainingFacts => ({ weekdays: [3, 5], nextDay: "2027-01-01", last: parseLastTraining(TICK, result(), NOW), ...o });
const lines = (id: string, f: TrainingFacts = facts(), coachSees = true) => trainingFactLines(f, id, { now: NOW, coachSees }).join("\n");

describe("co hráč ví o posledním tréninku", () => {
  // Kozák, produkce 30. 12.: „Kdo ti nakukal, že se na to vykašlu? Večer na tréninku jsem“, a přitom chyběl.
  it("chyběl: ví to, zná důvod a nesmí to popřít ani slibovat dnešní trénink", () => {
    const text = lines("kozak");
    expect(text).toContain("dnes, středa 30. 12.");
    expect(text).toContain("CHYBĚL");
    expect(text).toContain("Vymetá kominík, musí být doma");
    expect(text).toMatch(/nezapírej/i);
    expect(text).toContain("Dnešní trénink už proběhl");
    expect(text).toContain("pátek 1. 1.");
  });

  it("data v řádcích nekončí dvěma tečkami", () => {
    for (const id of ["kozak", "riha", "rest", "told", "off", "new"]) expect(lines(id)).not.toContain("..");
  });

  it("byl tam: ví to a nenechá si namluvit opak", () => {
    const text = lines("riha");
    expect(text).toContain("byl jsi na něm");
    expect(text).not.toContain("CHYBĚL");
    expect(text).toContain("Dnešní trénink už proběhl");
  });

  it("volno od trenéra není absence, ať ho dal v SMS, nebo na stránce tréninku", () => {
    for (const id of ["rest", "off"]) {
      expect(lines(id)).toContain("volno ti dal trenér");
      expect(lines(id)).not.toContain("CHYBĚL");
      expect(lines(id)).not.toContain(COACH_REST_REASONS[0]);
    }
  });

  it("předem ohlášená neúčast: důvod psaný pro trenéra se do faktů nedostane doslova", () => {
    expect(lines("told")).toContain("předem");
    expect(lines("told")).not.toContain(SKIP_PLEDGE_REASONS[0]);
  });

  it("kdo v docházce není (zraněný, nově příchozí): o své účasti nic, jen kdy se trénuje", () => {
    const text = lines("new");
    expect(text).not.toMatch(/CHYBĚL|byl jsi na něm/);
    expect(text).toContain("Dnešní trénink už proběhl");
    expect(text).toContain("pátek 1. 1.");
  });

  it("hostující hráč: cizí trenér jeho docházku nevidí", () => {
    expect(lines("kozak")).toContain("Trenér to ví z docházky");
    expect(lines("kozak", facts(), false)).not.toContain("Trenér to ví");
    expect(lines("kozak", facts(), false)).toContain("CHYBĚL");
  });

  it("včerejší trénink a trénink ještě dnes (po půlnoci, než hra den spočítá)", () => {
    const night = new Date("2026-12-31T23:30:00Z"); // 1. 1. 0:30 v Praze
    const last = parseLastTraining("2026-12-31T03:00:00Z", result(), night);
    const text = trainingFactLines({ weekdays: [4, 5], last, nextDay: "2027-01-01" }, "riha", { now: night, coachSees: true }).join("\n");
    expect(text).toContain("včera, čtvrtek 31. 12.");
    expect(text).not.toContain("Dnešní trénink už proběhl");
    expect(text).toContain("DNES (pátek 1. 1.)");
  });

  it("trénink starší než týden, chybějící nebo nečitelný záznam se nepoužije", () => {
    expect(parseLastTraining("2026-12-20T03:00:00Z", result(), NOW)).toBeUndefined();
    expect(parseLastTraining(null, null, NOW)).toBeUndefined();
    expect(parseLastTraining(TICK, "{špatně", NOW)).toBeUndefined();
    expect(parseLastTraining("nesmysl", result(), NOW)).toBeUndefined();
    expect(trainingFactLines(undefined, "kozak", { now: NOW, coachSees: true })).toEqual([]);
    expect(trainingFactLines({ weekdays: [] }, "kozak", { now: NOW, coachSees: true })).toEqual([]);
  });
});

const player: PlayerSnapshot = {
  id: "kozak", firstName: "František", lastName: "Kozák", age: 31, position: "DEF",
  morale: 55, condition: 80, coachRelationship: 50, discipline: 50, patriotism: 50, alcohol: 30, temper: 50,
  leadership: 40, workRate: 50, aggression: 50, recentMinutes: 90, recentRatingAvg: 6.5, isCelebrity: false, occupation: "Skladník",
};
const carp = { team: ["Turnaj běží."], players: {}, others: [], rule: "Víš jen tohle.", played: true };

describe("prompt hráče", () => {
  it("nese docházku na poslední trénink", () => {
    const prompt = buildSystemPrompt(player, { teamName: "TJ Jitex", trainingSchedule: "ve středu a v pátek", training: facts() }, NOW);
    expect(prompt).toContain("Vymetá kominík, musí být doma");
    expect(prompt).toContain("Trenér to ví z docházky");
  });

  it("hráči na hostování netvrdí, že trenér docházku vidí", () => {
    const prompt = buildSystemPrompt(player, { teamName: "TJ Jitex", playingFor: { kind: "loan", teamName: "FK Host" }, trainingSchedule: "ve středu", training: facts() }, NOW);
    expect(prompt).toContain("CHYBĚL");
    expect(prompt).not.toContain("Trenér to ví z docházky");
  });

  // Dušek, produkce 30. 12.: „Včera jsme měli na turnaji dva zápasy, v den zápasu se přece netrénuje!“
  it("halový turnaj tréninky neruší, liga, pohár a přátelák ano", () => {
    const withCarp = buildSystemPrompt(player, { teamName: "FK Strojírna", trainingSchedule: "v úterý a ve středu", goldenCarp: carp }, NOW);
    expect(withCarp).toContain("V den ligového zápasu, poháru nebo přáteláku se netrénuje.");
    expect(withCarp).toContain("Halový turnaj tréninky neruší");
    const without = buildSystemPrompt(player, { teamName: "FK Strojírna", trainingSchedule: "v úterý a ve středu" }, NOW);
    expect(without).not.toContain("Halový turnaj");
  });
});
