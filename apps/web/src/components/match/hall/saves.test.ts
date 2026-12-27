import { describe, expect, it } from "vitest";
import { bodyOf } from "./body";
import { replayBroadcast } from "./broadcast";
import { blend, hipHeight, type Frame } from "./frame";
import { runnerAt } from "./motion";
import { contactOf, graspOf, savingFrame, type Save, type SaveKind, type Saving } from "./saves";
import type { HallEvent, Kick } from "./scenes";
import { ballAt, DEPTH, HELD, personAt, poseAt, saveAt, sizeAt, type Clip, type Side } from "./stage";
import type { HallPerson } from "./types";

const SIZES: [number, number][] = [[180, 76], [178, 118], [180, 60], [198, 92], [163, 62]];
const person = (id: string, [height, weight]: [number, number] = [180, 76]): HallPerson => ({ id, name: `Karel ${id}`, height, weight, age: 25 });
const squad = (side: Side, size?: [number, number]) => ({ keeper: person(`${side}-k`, size), fours: [0, 1, 2].map((f) => [0, 1, 2, 3].map((i) => person(`${side}-${f}${i}`))), bench: [], style: "passing" as const });
const TEXTS: [string, SaveKind, Save["outcome"]][] = [
  ["vyrazil střelu z dálky", "dive", "parried"], ["byl u tyče včas dole", "dive", "held"], ["zůstal sám proti útočníkovi a chytil to", "chest", "held"], ["chytil to obličejem", "face", "parried"], ["vytáhl nohu", "leg", "parried"],
  ["se rozplácl přes celou branku. Drží to", "dive", "held"], ["srazil nad", "tip", "parried"], ["zavřel krám", "star", "parried"], ["natáhl ruku dál", "tip", "parried"], ["vyrazil zadkem", "bum", "parried"],
  ["chytil střelu v rukavicích na lyže", "dive", "held"], ["chytá, jako by za to byla známka", "dive", "held"], ["vylovil jako kapra z kádě", "dive", "held"], ["ho poslal zpátky odesílateli", "dive", "parried"], ["stál v brance jako hřebec a chytil to", "chest", "held"],
];
const saveEvent = (minute: number, side: Side, text: string): HallEvent => ({ minute, type: "save", side, playerId: `${side}-k`, assistId: null, shooterId: `${side === "home" ? "away" : "home"}-01`, style: null, text, spot: null });
const clipsOf = (matchId: string, events: HallEvent[], kicks: Kick[] = [], size?: [number, number]): Clip[] => replayBroadcast({ events, kicks, cast: { matchId, home: squad("home", size), away: squad("away", size) }, winner: null }).segments.map((s) => s.clip);
/** Brankář v čase `t`, jak ho vidí postava. */
function savingAt(clip: Clip, save: Save, t: number): { saving: Saving; at: ReturnType<typeof runnerAt>; scale: number } {
  const at = runnerAt(clip, save.figure, t), scale = sizeAt(at.y);
  return { at, scale, saving: { kind: save.kind, since: t - save.hit, until: save.to - save.hit, side: (save.way * Math.sign(Math.cos(at.yaw))) as 1 | -1, close: save.way > 0, ball: (save.spot.h + 1) / scale - 0.3, outcome: save.outcome } };
}
/** Jak daleko na obrázku má brankář od míče to, čím ho chytá. */
function missedBy(clip: Clip, save: Save): number {
  const { saving, at, scale } = savingAt(clip, save, save.hit), body = bodyOf(personAt(clip, save.figure, save.hit)!), frame = savingFrame(saving, body), touch = contactOf(saving, frame, body, at.yaw), ball = ballAt(clip, save.hit);
  return Math.hypot(at.x + touch[0] * scale - ball.x, at.y + touch[1] * DEPTH * scale - (hipHeight(frame, body) + frame.hop + touch[2] + 0.3) * scale - (ball.y - ball.h - 1));
}

describe("zákroky brankářů", { timeout: 60_000 }, () => {
  it("co o zákroku říká komentář, to se stane", () => {
    for (const [text, kind, outcome] of TEXTS) for (const side of ["home", "away"] as const) {
      const [save] = clipsOf(`told-${side}`, [saveEvent(3, side, text)]).flatMap((c) => c.saves);
      expect([save.kind, save.outcome], text).toEqual([kind, outcome]);
      expect(save.figure).toBe(side === "home" ? 0 : 5);
    }
  });

  it("brankář je u míče včas a dotkne se ho tím, čím má: rukama, nohou, tělem", () => {
    const wrong: string[] = [], kinds = new Set<string>();
    for (const size of SIZES) for (let i = 0; i < 4; i++) for (const clip of clipsOf(`meet${i}`, TEXTS.map(([text], n) => saveEvent(1 + n * 2, (n + i) % 2 ? "home" : "away", text)), [], size)) for (const save of clip.saves) {
      if (save.outcome === "beaten") continue;
      kinds.add(save.kind);
      const far = missedBy(clip, save);
      if (far > 1.5) wrong.push(`${size} ${i} ${save.kind} ${save.way}: ${far.toFixed(1)}`);
    }
    expect(wrong).toEqual([]);
    expect(kinds.size).toBe(7);
  });

  it("pak má míč v rukou a hra jede dál ve stejný čas", () => {
    for (const [text] of TEXTS) for (const clip of clipsOf("after", [saveEvent(5, "home", text)])) for (const save of clip.saves) {
      expect(clip.cues.find((c) => c.kind === "save")!.at).toBeCloseTo(save.hit, 6);
      expect(ballAt(clip, save.back + 0.01).h).toBeCloseTo(HELD, 0);
      expect(save.to).toBeLessThan(clip.seconds);
      expect(saveAt(clip, save.figure, save.hit)).toBe(save);
      expect(poseAt(clip, save.figure, save.hit)?.pose).toBe("dive");
    }
  });

  it("v žádném zákroku se klouby nerozbijí, tělo se nepropadne a nic netrhne", () => {
    const wrong: string[] = [], kinds: SaveKind[] = ["dive", "tip", "leg", "star", "chest", "face", "bum", "frozen"], step = 1 / 60;
    for (const size of SIZES) for (const kind of kinds) for (const outcome of ["held", "parried", "beaten"] as const) for (const side of [1, -1] as const) for (const ball of [0.8, 4, 7, 10]) {
      const body = bodyOf(person("x", size));
      let last: Frame | null = null;
      for (let since = -0.41; since < 1.22; since += step) {
        const saving: Saving = { kind, since, until: 1.2, side, close: side > 0, ball, outcome }, frame = savingFrame(saving, body), height = hipHeight(frame, body) + frame.hop, label = `${size} ${kind} ${outcome} ${side} ${ball} ${since.toFixed(2)}`;
        if (!Object.values(frame).every((v) => Number.isFinite(v) && Math.abs(v) < 9)) wrong.push(`${label} klouby`);
        if (height < body.waist * 0.6) wrong.push(`${label} propadl se ${height.toFixed(2)}`);
        if (last) { const jump = Math.max(Math.abs(frame.roll - last.roll), Math.abs(frame.lean - last.lean), Math.abs(height - (hipHeight(last, body) + last.hop)) / 4); if (jump > 0.32) wrong.push(`${label} trhnutí ${jump.toFixed(2)}`); }
        last = frame;
        const grasp = graspOf(saving, 0.95);
        expect(Object.values(grasp).every((v) => v >= 0 && v <= 1), label).toBe(true);
      }
    }
    expect(wrong.slice(0, 12)).toEqual([]);
  });

  it("na gól nedosáhne, a to pokaždé jinak; v rozstřelu a na rozcvičce chytá stejně jako ve hře", () => {
    const goals = Array.from({ length: 24 }, (_, i) => clipsOf(`beat${i}`, [{ ...saveEvent(4, "home", ""), type: "goal", playerId: "home-01", shooterId: null }])).flat().flatMap((clip) => clip.saves.map((save) => ({ clip, save })));
    expect(goals.length).toBe(24);
    for (const { clip, save } of goals) { expect(save.outcome).toBe("beaten"); expect(graspOf(savingAt(clip, save, save.hit).saving, 1)).toMatchObject({ near: 0, far: 0 }); }
    expect(new Set(goals.map(({ save }) => save.kind))).toEqual(new Set(["dive", "frozen"]));
    const kicks: Kick[] = Array.from({ length: 10 }, (_, i) => ({ side: i % 2 ? "away" : "home", playerId: `${i % 2 ? "away" : "home"}-0${i % 4}`, goal: i % 3 === 0 }) as Kick);
    const shootout = clipsOf("kicks", [], kicks).flatMap((clip) => clip.saves.map((save) => ({ clip, save })));
    expect(shootout.length).toBe(10);
    expect(shootout.some(({ save }) => save.outcome !== "beaten")).toBe(true);
    for (const { clip, save } of shootout) if (save.outcome !== "beaten") expect(missedBy(clip, save)).toBeLessThan(1.5);
  });

  it("přechod do póz a zpátky nemá volný konec", () => {
    const body = bodyOf(person("x")), frame = savingFrame({ kind: "dive", since: 1.2, until: 1.2, side: 1, close: true, ball: 3, outcome: "held" }, body);
    expect(Math.abs(frame.roll)).toBeLessThan(0.05);
    expect(blend(frame, frame, 0.5)).toEqual(frame);
  });
});
