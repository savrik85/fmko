import { describe, expect, it } from "vitest";
import { replayBroadcast } from "./broadcast";
import { namedFigures } from "./draw";
import { distance } from "./math";
import { runnerAt, substitutesAt } from "./motion";
import { partOf, partyOf } from "./party";
import type { HallEvent } from "./scenes";
import { FIGURES, personAt, poseAt, sideOfFigure, type Clip, type Side } from "./stage";
import type { HallPerson } from "./types";

const squad = (side: Side) => {
  const person = (id: string, n: number): HallPerson => ({ id: `${side}-${id}`, name: `Karel ${side}${id}`, height: 165 + (n % 5) * 7, weight: 62 + (n % 6) * 9, age: 20 + n });
  return { keeper: person("k", 3), fours: [0, 1, 2].map((f) => [0, 1, 2, 3].map((i) => person(`${f}${i}`, f * 4 + i))), bench: [], style: "passing" as const };
};
const event = (minute: number, type: HallEvent["type"], side: Side, player: string, over: Partial<HallEvent> = {}): HallEvent => ({ minute, type, side, playerId: `${side}-${player}`, assistId: null, shooterId: null, style: null, text: "", spot: null, ...over });
const EVENTS = [event(3, "goal", "home", "11"), event(6, "suspension", "away", "02"), event(9, "save", "home", "k", { shooterId: "away-20" }), event(13, "injury", "home", "03"), event(16, "goal", "away", "12", { assistId: "away-13" })];
const matchOf = (matchId: string, events = EVENTS) => replayBroadcast({ events, kicks: [], cast: { matchId, home: squad("home"), away: squad("away") }, winner: null }).segments;
const minutesOf = (matchId: string) => matchOf(matchId).filter((s) => s.kind === "minute");
const everyone = Array.from({ length: FIGURES }, (_, f) => f);
const lying = (clip: Clip, f: number, t: number) => [t - 0.6, t, t + 0.1].some((at) => ["dive", "slip", "down"].includes(poseAt(clip, f, at)?.pose ?? ""));
/** Ve společné oslavě zrovna letí, padá nebo leží. */
const flying = (clip: Clip, f: number, t: number) => [t - 0.1, t, t + 0.1].some((at) => { const party = partyOf(clip.parties, f, at); return party !== null && at >= party.start && partOf(party, f, at).loose === true; });

describe("pohyb hráčů po hale", { timeout: 30_000 }, () => {
  it("nikdo neskáče: rozbíhá se, brzdí a zatáčí jen tak rychle, jak to nohy dovolí", () => {
    const wrong: string[] = [];
    for (let i = 0; i < 4; i++) for (const { clip, minute } of minutesOf(`human${i}`)) for (const f of everyone) for (let t = 0.1; t < clip.seconds - 0.1; t += 0.1) {
      if (personAt(clip, f, t - 0.1)?.id !== personAt(clip, f, t + 0.1)?.id || !personAt(clip, f, t) || lying(clip, f, t) || flying(clip, f, t)) continue;
      const a = runnerAt(clip, f, t - 0.05), b = runnerAt(clip, f, t + 0.05), speed = Math.hypot(b.vx, b.vy), push = Math.hypot(b.vx - a.vx, b.vy - a.vy) / 0.1;
      if (speed > 60 || push > 220) wrong.push(`${i} minuta ${minute} hráč ${f} v čase ${t.toFixed(1)}: rychlost ${speed.toFixed(0)}, zrychlení ${push.toFixed(0)}`);
    }
    expect(wrong).toEqual([]);
  });

  it("kdo střídá, ten doběhne z lavičky a vystřídaný na ni odběhne; nikdo se nepromění na místě", () => {
    let changes = 0;
    for (let i = 0; i < 4; i++) for (const { clip, minute } of minutesOf(`change${i}`)) for (const f of everyone) clip.stints[f].slice(1).forEach(({ from, person }, n) => {
      const before = clip.stints[f][n].person, label = `${i} minuta ${minute} místo ${f}`;
      if (before?.id === person?.id || (clip.stints[f][n + 2]?.from ?? Infinity) <= from + 0.1 || clip.stints[f][n].from >= from - 0.1) return;
      changes++;
      const placeAt = (id: string, t: number) => { const on = everyone.find((x) => personAt(clip, x, t)?.id === id); return on === undefined ? substitutesAt(clip, t).find((x) => x.person.id === id) : runnerAt(clip, on, t); };
      if (person) expect(distance(placeAt(person.id, from - 0.05) ?? { x: -99, y: 0 }, runnerAt(clip, f, from + 0.001)), `${label} přibíhá`).toBeLessThan(5);
      if (before) expect(distance(placeAt(before.id, from + 0.05) ?? { x: -99, y: 0 }, runnerAt(clip, f, from - 0.03)), `${label} odbíhá`).toBeLessThan(5);
    });
    expect(changes).toBeGreaterThan(40);
  });

  it("střídající není v obraze dvakrát a na přelomu minuty nikdo neskočí ani se neotočí", () => {
    for (let i = 0; i < 4; i++) {
      const minutes = minutesOf(`seam${i}`);
      minutes.forEach(({ clip, minute }, n) => {
        for (let t = 0; t < clip.seconds; t += 0.1) {
          const ids = [...everyone.map((f) => personAt(clip, f, t)?.id).filter(Boolean), ...substitutesAt(clip, t).map((s) => s.person.id)];
          expect(new Set(ids).size, `${i} minuta ${minute} v čase ${t.toFixed(1)}`).toBe(ids.length);
        }
        const next = minutes[n + 1];
        if (!next || minute === 10) return;
        for (const f of everyone) {
          const a = runnerAt(clip, f, clip.seconds), b = runnerAt(next.clip, f, 0);
          expect(personAt(next.clip, f, 0)?.id, `${i} minuta ${minute} místo ${f}`).toBe(personAt(clip, f, clip.seconds)?.id);
          if (!personAt(next.clip, f, 0)) continue;
          expect(distance(a, b)).toBeLessThan(0.5);
          expect(Math.abs(a.face - b.face)).toBeLessThan(0.3);
        }
      });
    }
  });
});

describe("u koho je jméno", () => {
  const { clip } = minutesOf("names")[4];
  it("vlastní hráči ho mají, soupeř ne, ani když je zrovna u míče", () => {
    for (const mine of ["home", "away"] as const) for (let t = 0; t < clip.seconds; t += 0.5) {
      const named = namedFigures(clip, t, null, mine);
      expect(named.length).toBeGreaterThan(3);
      expect(named.every((f) => sideOfFigure(f) === mine)).toBe(true);
    }
  });

  it("v cizím zápase ho má nejvýš jeden hráč: ten, o kom je řeč, jinak ten s míčem", () => {
    for (let t = 0; t < clip.seconds; t += 0.25) expect(namedFigures(clip, t, null, null).length).toBeLessThanOrEqual(1);
    const goal = matchOf("names").find((s) => s.clip.cues.some((c) => c.kind === "goal"))!.clip, cue = goal.cues.find((c) => c.kind === "goal")!;
    expect(namedFigures(goal, cue.at + 0.5, cue, null)).toEqual([cue.figure]);
  });

  it("o přestávce u dětí žádná jména nejsou", () => {
    const kids = matchOf("names").find((s) => s.kind === "break")!.clip;
    expect(namedFigures(kids, 3, null, "home")).toEqual([]);
  });
});
