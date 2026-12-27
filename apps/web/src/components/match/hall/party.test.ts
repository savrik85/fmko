import { describe, expect, it } from "vitest";
import { bodyOf } from "./body";
import { cueAt, replayBroadcast } from "./broadcast";
import { hipHeight, STAND, type Frame } from "./frame";
import { distance } from "./math";
import { ballOwner, runnerAt } from "./motion";
import { ACTS, actFor, endsDown, partOf, thudsOf, type Act, type Party } from "./party";
import type { HallEvent } from "./scenes";
import { COURT, personAt, sideOfFigure, type Clip, type Side } from "./stage";
import type { HallPerson } from "./types";

const person = (id: string, height = 180, weight = 76): HallPerson => ({ id, name: `Karel ${id}`, height, weight, age: 25 });
/** Ve čtveřici, která góly dává, je dlouhán, prcek i pořádný kus; střelcem je první z nich. */
const squad = (side: Side, fat: boolean) => ({ keeper: person(`${side}-k`), fours: [[person(`${side}-00`, 180, fat ? 118 : 76), person(`${side}-01`, 198, 92), person(`${side}-02`, 163, 60), person(`${side}-03`, 178, 118)], ...[1, 2].map((f) => [0, 1, 2, 3].map((i) => person(`${side}-${f}${i}`)))], bench: [], style: "passing" as const });
const event = (minute: number, type: HallEvent["type"], side: Side, player: string): HallEvent => ({ minute, type, side, playerId: `${side}-${player}`, assistId: null, shooterId: null, style: null, text: "", spot: null });
const goals = (side: Side, count = 11): HallEvent[] => Array.from({ length: count }, (_, i) => event(i + 1, i === 4 ? "empty_net" : "goal", side, "00"));
const clipsOf = (matchId: string, events: HallEvent[], fat = false): Clip[] => replayBroadcast({ events, kicks: [], cast: { matchId, home: squad("home", fat), away: squad("away", fat) }, winner: null }).segments.map((s) => s.clip);
interface Show { clip: Clip; party: Party }
const showsOf = (matchId: string, side: Side, fat = false): Show[] => clipsOf(matchId, goals(side), fat).flatMap((clip) => clip.parties.map((party) => ({ clip, party })));
const SHOWS: Show[] = (["home", "away"] as const).flatMap((side) => [0, 1, 2].flatMap((i) => [...showsOf(`party${i}`, side), ...showsOf(`party${i}`, side, true).filter((s) => s.party.act === "bump")]));
const labelOf = ({ party }: Show, f: number, t: number) => `${party.act} ${party.way} role ${party.cast.indexOf(f)} v čase ${(t - party.start).toFixed(2)}`;

describe("společné oslavy gólu", { timeout: 60_000 }, () => {
  it("v zápase se jich vystřídá co nejvíc, pokaždé stejně, a obr svůj první gól slaví břichem", () => {
    const acts = Array.from({ length: ACTS.length - 1 }, (_, nth) => actFor("match", nth, person("x"), true));
    expect(new Set(acts).size).toBe(ACTS.length - 1);
    expect(acts).toEqual(Array.from({ length: ACTS.length - 1 }, (_, nth) => actFor("match", nth, person("x"), true)));
    expect(new Set(Array.from({ length: 40 }, (_, i) => actFor(`m${i}`, 0, null, true))).size).toBeGreaterThan(8);
    expect(actFor("match", 3, person("x", 178, 118), true)).toBe("bump");
    expect(actFor("match", 3, person("x", 178, 118), false)).not.toBe("bump");
    expect(new Set(SHOWS.map((s) => s.party.act))).toEqual(new Set<Act>(ACTS));
    // Ani jeden gól nezůstane bez scénky, ani ten do prázdné branky.
    for (const side of ["home", "away"] as const) expect(showsOf("every", side).length).toBe(11);
  });

  it("hraje ji střelec se spoluhráči, začne po gólu a nezmění, kdy gól padl", () => {
    for (const { clip, party } of SHOWS) {
      const cue = clip.cues.find((c) => c.kind === "goal")!;
      expect(party.from).toBeCloseTo(cue.at, 6);
      expect(party.cast[0]).toBe(cue.figure);
      expect(party.cast.length).toBe(4);
      expect(new Set(party.cast.map(sideOfFigure))).toEqual(new Set([cue.side]));
      expect(party.start - party.from).toBeLessThan(1.65);
      expect(party.to - party.start).toBeGreaterThan(2.3);
      expect(party.to).toBeLessThan(clip.seconds - 1.5);
      expect(cueAt({ segment: { kind: "minute", minute: 1, from: 0, to: clip.seconds, clip }, t: cue.at })).toBe(cue);
      expect(party.cast).not.toContain(ballOwner(clip, party.start + 0.1));
    }
  });

  it("všichni jsou na místě včas, drží se scénky a zůstanou na hřišti", () => {
    const wrong: string[] = [];
    for (const show of SHOWS) for (const f of show.party.cast) for (let t = show.party.start; t < show.party.to - 0.03; t += 0.05) {
      const at = runnerAt(show.clip, f, t), place = partOf(show.party, f, t), far = distance(at, place);
      if (far > 1.6) wrong.push(`${labelOf(show, f, t)}: ${far.toFixed(1)} od místa`);
      if (at.x < COURT.left - 5 || at.x > COURT.right + 5 || at.y < COURT.top - 2 || at.y > COURT.bottom) wrong.push(`${labelOf(show, f, t)}: mimo hřiště ${at.x.toFixed(0)} ${at.y.toFixed(0)}`);
    }
    expect(wrong.slice(0, 12)).toEqual([]);
  });

  it("soupeř se do scénky neplete", () => {
    const wrong: string[] = [];
    for (const show of SHOWS) for (let f = 0; f < 10; f++) if (!show.party.cast.includes(f) && personAt(show.clip, f, show.party.start)) for (let t = show.party.start + 0.6; t < show.party.to; t += 0.1) {
      const near = Math.min(...show.party.cast.map((c) => distance(runnerAt(show.clip, c, t), runnerAt(show.clip, f, t))));
      if (near < 6) wrong.push(`${labelOf(show, f, t)}: ${near.toFixed(1)}`);
    }
    expect(wrong.slice(0, 12)).toEqual([]);
  });

  it("klouby se nerozbijí, nikdo se nepropadne pod podlahu a nic netrhne", () => {
    const wrong: string[] = [];
    for (const show of SHOWS) for (const f of show.party.cast) {
      const { party, clip } = show, body = bodyOf(personAt(clip, f, party.start)!);
      let last: { frame: Frame; height: number; yaw: number } | null = null;
      for (let t = party.start; t < party.to; t += 1 / 60) {
        const part = partOf(party, f, t), frame = part.pose(STAND), height = hipHeight(frame, body) + frame.hop;
        if (!Object.values(frame).every((v) => Number.isFinite(v) && Math.abs(v) < 8)) wrong.push(`${labelOf(show, f, t)} klouby`);
        if (height < body.waist * 0.3) wrong.push(`${labelOf(show, f, t)} propadl se: ${height.toFixed(2)}`);
        if (last) { const turned = Math.abs(Math.sin((frame.tilt - last.frame.tilt) / 2)) * 2, jump = Math.max(turned / 1.5, Math.abs(height - last.height) / 3); if (jump > 0.34) wrong.push(`${labelOf(show, f, t)} trhnutí ${jump.toFixed(2)}`); }
        last = { frame, height, yaw: part.yaw };
      }
    }
    expect(wrong.slice(0, 12)).toEqual([]);
  });

  it("zaduní to jen pod tím, kdo ve scénce padá, a jen když se hraje", () => {
    expect(SHOWS.flatMap(({ party }) => thudsOf(party)).length).toBeGreaterThan(20);
    for (const { party } of SHOWS) for (const { figure, at } of thudsOf(party)) { expect(party.cast).toContain(figure); expect(at).toBeGreaterThan(party.start); expect(at).toBeLessThan(party.to); }
  });

  it("kdo skončil na zemi, ten se zvedne, a v oslabení se slaví taky", () => {
    expect(SHOWS.some(({ party }) => party.cast.some((f) => endsDown(party, f)))).toBe(true);
    const short = clipsOf("short", [event(3, "suspension", "home", "01"), event(4, "goal", "home", "00")]).flatMap((clip) => clip.parties);
    expect(short.map((p) => p.cast.length)).toEqual([3]);
    const alone = clipsOf("alone", [event(3, "suspension", "home", "01"), event(3, "suspension", "home", "02"), event(4, "goal", "home", "00")]);
    expect(alone.flatMap((clip) => clip.cues).filter((c) => c.kind === "goal").length).toBe(1);
  });
});
