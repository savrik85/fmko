import { describe, expect, it } from "vitest";
import { isGuarding, strikeAt } from "./action";
import { bodyOf, celebrationOf, paceOf } from "./body";
import { replayBroadcast } from "./broadcast";
import { aim, inside, WIDE } from "./camera";
import { drawPicture, keeperShirts, newGait, surnames } from "./draw";
import { blend, frameOf, gripOf, hipHeight, hipsOf, type Frame, type Motion } from "./frame";
import { bentLegs, mixLegs, plantedLegs } from "./legs";
import { stepAt } from "./footwork";
import { trainAt } from "./scenes";
import { runnerAt } from "./motion";
import { ballAt, COURT, DEPTH, FIGURES, personAt, poseAt, sizeAt, VIEW, winnerOf, type Pose } from "./stage";
import type { HallPerson } from "./types";

const person = (id: string, height?: number, weight?: number, over: Partial<HallPerson> = {}): HallPerson => ({ id, name: `Karel ${id}`, height, weight, age: 25, ...over });
const NORMAL = person("normal", 180, 76), FAT = person("fat", 178, 110), THIN = person("thin", 180, 60), TALL = person("tall", 198, 92), SMALL = person("small", 163, 62);
const still: Motion = { run: 0, phase: 0, ahead: 1, push: 0, pose: null, since: 0, clock: 0, luck: 0, party: "jump", strike: null, thrown: false, power: 1, trap: null, lunge: null, rising: null, shoved: null, guard: false, holding: false, save: null, act: null };
const values = (f: Frame) => Object.values(f) as number[];

describe("postava hráče v hale", () => {
  it("tlustý je širší a má břicho, hubený užší, čahoun vyšší než prcek", () => {
    const [normal, fat, thin, tall, small] = [NORMAL, FAT, THIN, TALL, SMALL].map(bodyOf);
    expect(fat.waist).toBeGreaterThan(normal.waist * 1.4);
    expect(fat.belly).toBeGreaterThan(1.5);
    expect(normal.belly).toBe(0);
    expect(thin.waist).toBeLessThan(normal.waist * 0.85);
    expect(thin.limb).toBeLessThan(normal.limb);
    const height = (b: typeof normal) => b.leg + b.torso + b.head * 2;
    expect(height(tall)).toBeGreaterThan(height(normal) * 1.08);
    expect(height(small)).toBeLessThan(height(normal) * 0.9);
  });

  it("hráč bez výšky a váhy vypadá normálně", () => {
    const unknown = bodyOf(person("unknown"));
    expect(unknown.waist).toBeCloseTo(1.5, 1);
    expect(values(frameOf(still, unknown)).every(Number.isFinite)).toBe(true);
  });

  it("obr dobíhá pomaleji a gól slaví břichem, každý hráč pokaždé stejně", () => {
    expect(paceOf(FAT)).toBeLessThan(paceOf(NORMAL));
    expect(celebrationOf(FAT, false)).toBe("belly");
    expect(celebrationOf(NORMAL, true)).toBe(celebrationOf(NORMAL, true));
  });
});

describe("pohyb hráče", { timeout: 30_000 }, () => {
  const POSES: (Pose | null)[] = [null, "cheer", "dive", "slip", "down", "limp", "listen", "sad", "shake", "train"];
  it("v žádné póze ani chvíli se klouby nerozbijí a tělo se nepropadne pod podlahu", () => {
    for (const who of [NORMAL, FAT, THIN, TALL, SMALL]) for (const pose of POSES) for (const run of [0, 0.5, 1]) for (let i = 0; i < 24; i++) {
      const body = bodyOf(who), frame = frameOf({ ...still, pose, run, since: i * 0.1, clock: i * 0.31, phase: i * 0.7, luck: (i % 7) / 7, party: celebrationOf(who, i % 2 === 0) }, body);
      expect(values(frame).every((v) => Number.isFinite(v) && Math.abs(v) < 8), `${who.id} ${pose}`).toBe(true);
      expect(hipHeight(frame, body), `${who.id} ${pose}`).toBeGreaterThan(-0.01);
      expect(hipHeight(frame, body)).toBeLessThanOrEqual(body.leg + 0.6);
    }
  });

  it("po ráně zavrávorá nebo spadne na tu stranu, kam ho poslali, a klouby u toho vydrží", () => {
    for (const who of [NORMAL, FAT, THIN, TALL, SMALL]) for (const fall of [true, false]) for (const push of [-1, -0.4, 0.4, 1]) for (let i = 0; i < 30; i++) {
      const body = bodyOf(who), frame = frameOf({ ...still, run: 0.6, phase: i * 0.7, shoved: { since: i * 0.05, push, side: push / 2, force: 1, fall } }, body);
      expect(values(frame).every((v) => Number.isFinite(v) && Math.abs(v) < 8), `${who.id} ${fall} ${push}`).toBe(true);
      expect(hipHeight(frame, body)).toBeGreaterThan(-0.01);
    }
    const lying = (push: number) => frameOf({ ...still, shoved: { since: 0.6, push, side: 0, force: 1, fall: true } }, bodyOf(NORMAL));
    expect(Math.sign(lying(1).tilt)).toBe(-Math.sign(lying(-1).tilt));
    expect(lying(1).lie).toBeGreaterThan(0.8);
    expect(frameOf({ ...still, shoved: { since: 0.15, push: 1, side: 0, force: 1, fall: false } }, bodyOf(NORMAL)).lie).toBeLessThan(0.1);
  });

  it("nakreslená noha stojí tam, kde došlápla, a nenatahuje se", () => {
    const squad = (side: string) => ({ keeper: person(`${side}-k`, 185, 85), fours: [0, 1, 2].map((f) => [0, 1, 2, 3].map((i) => person(`${side}-${f}-${i}`, 165 + i * 11, 60 + i * 16))), bench: [], style: "passing" as const });
    const { segments } = replayBroadcast({ events: [], kicks: [], cast: { matchId: "legs-test", home: squad("home"), away: squad("away") }, winner: null });
    // Pohled šikmo shora nohu mířící k divákovi protáhne nejvýš takhle.
    const longest = Math.hypot(1, DEPTH);
    let standing = 0, stretch = 0, off = 0;
    for (const { clip } of segments.filter((s) => s.kind === "minute").slice(0, 4)) for (let f = 0; f < FIGURES; f++) for (let t = 0; t < clip.seconds; t += 0.05) {
      const who = personAt(clip, f, t), step = stepAt(clip, f, t), at = runnerAt(clip, f, t);
      if (!who || !step) continue;
      const body = bodyOf(who), scale = sizeAt(at.y), motion = { ...still, run: 0.6 }, frame = frameOf(motion, body), firm = gripOf(motion);
      const planted = plantedLegs(step, at, scale, at.yaw, body, hipsOf(motion, frame, body, step.share, step.contact), 0), legs = mixLegs(bentLegs(frame, body, at.yaw), planted, firm.near, firm.far);
      for (const side of ["near", "far"] as const) {
        const { hip, knee, ankle } = legs[side], half = body.leg / 2;
        stretch = Math.max(stretch, Math.hypot(knee[0] - hip[0], knee[1] - hip[1]) / half, Math.hypot(ankle[0] - knee[0], ankle[1] - knee[1]) / half);
        if (step[side].stance === null || step[side].stance > 0.5) continue;
        standing++;
        off = Math.max(off, Math.abs(at.x + ankle[0] * scale - step[side].x));
      }
    }
    expect(stretch).toBeLessThan(longest + 0.01);
    expect(off).toBeLessThan(0.35);
    expect(standing).toBeGreaterThan(2000);
  });

  it("kop švihne nohou zezadu dopředu a přechod mezi pózami je plynulý", () => {
    const body = bodyOf(NORMAL), back = frameOf({ ...still, strike: -0.1 }, body), through = frameOf({ ...still, strike: 0.12 }, body);
    expect(back.hipNear).toBeLessThan(-0.5);
    expect(through.hipNear).toBeGreaterThan(0.9);
    expect(blend(back, through, 0.5).hipNear).toBeCloseTo((back.hipNear + through.hipNear) / 2, 5);
  });
});

describe("jmenovky, dresy a kamera", () => {
  it("břicho se houpe, ale při pauze záznamu neroste", () => {
    const heavy = (id: string) => person(id, 178, 115), squad = (side: string) => ({ keeper: heavy(`${side}-k`), fours: [[0, 1, 2, 3].map((i) => heavy(`${side}-0${i}`))], bench: [], style: "passing" as const });
    const kit = (shirt: string) => ({ shirt, secondary: "#fff", pattern: "solid", shorts: "#fff", socks: shirt }), kits = { home: kit("#B91C1C"), away: kit("#1D4ED8") } as unknown as Parameters<typeof keeperShirts>[0];
    const { clip } = replayBroadcast({ events: [], kicks: [], cast: { matchId: "pause", home: squad("home"), away: squad("away") }, winner: null }).segments.find((s) => s.kind === "minute")!;
    const canvas = {} as Record<string, unknown>, ctx = new Proxy(canvas, { get: (o, key) => o[key as string] ?? (() => ({ addColorStop: () => undefined, width: 1 })), set: (o, key, value) => { o[key as string] = value; return true; } }) as unknown as CanvasRenderingContext2D;
    const gait = newGait(), bellies = () => [...gait.limbs.values()].map((l) => l.frame.belly);
    let now = 0;
    const draw = (t: number) => { now += 1 / 60; drawPicture(ctx, { clip, t, now, venue: "sokol_hall", kits, keepers: keeperShirts(kits), fans: [], cue: null, shoutFrom: null, shootout: false, scorers: new Set(), trophy: false, mine: "nobody", still: false, pixel: 0.2 } as unknown as Parameters<typeof drawPicture>[1], gait); };
    let swung = 0;
    for (let t = 0; t < 3; t += 1 / 60) { draw(t); swung = Math.max(swung, ...bellies().map(Math.abs)); }
    expect(swung).toBeGreaterThan(0.5);
    expect(swung).toBeLessThan(6);
    const before = bellies();
    for (let i = 0; i < 300; i++) draw(3);
    bellies().forEach((belly, i) => expect(Math.abs(belly - before[i])).toBeLessThan(1));
  });

  it("pod hráčem je příjmení, dvě stejná příjmení rozliší začáteční písmeno", () => {
    expect(surnames([person("a", 180, 75, { name: "David Hájek" }), person("b", 180, 75, { name: "Filip Hájek" }), person("c", 180, 75, { name: "Jan van Dyk" }), null])).toEqual(["D. Hájek", "F. Hájek", "Dyk", null]);
  });

  it("brankáři mají každý jinou barvu, a ne barvu dresů", () => {
    const kit = (shirt: string) => ({ shirt, secondary: "#ffffff", pattern: "solid" as const, shorts: shirt, socks: shirt });
    const shirts = keeperShirts({ home: kit("#FACC15"), away: kit("#22C55E") });
    expect(shirts.home).not.toBe(shirts.away);
    expect(["#FACC15", "#22C55E"]).not.toContain(shirts.home);
    expect(["#FACC15", "#22C55E"]).not.toContain(shirts.away);
  });

  it("záběr nikdy nevyjede z obrázku", () => {
    for (const x of [-20, 0, 80, 160, 190]) for (const y of [-20, 50, 130]) for (const zoom of [0.8, 1, 1.55]) {
      const shot = inside({ x, y, zoom });
      expect(shot.x - VIEW.width / 2 / shot.zoom).toBeGreaterThanOrEqual(-1e-9);
      expect(shot.x + VIEW.width / 2 / shot.zoom).toBeLessThanOrEqual(VIEW.width + 1e-9);
      expect(shot.y - VIEW.height / 2 / shot.zoom).toBeGreaterThanOrEqual(-1e-9);
      expect(shot.y + VIEW.height / 2 / shot.zoom).toBeLessThanOrEqual(VIEW.height + 1e-9);
    }
  });
});

describe("po závěrečném hvizdu", () => {
  const squad = (side: string) => ({ keeper: person(`${side}-k`, 185, 85), fours: [0, 1, 2].map((f) => [0, 1, 2, 3].map((i) => person(`${side}-${f}-${i}`, 178, 75))), bench: [], style: "passing" as const });
  const finale = (winner: "home" | "away" | null) => {
    const { segments } = replayBroadcast({ events: [], kicks: [], cast: { matchId: "finale-test", home: squad("home"), away: squad("away") }, winner });
    return segments[segments.length - 1].clip;
  };

  it("vítěz jede mašinku dokola bez skoku, poražení věší hlavu, při remíze si plácnou", () => {
    const clip = finale("away");
    expect(winnerOf(clip)).toBe("away");
    for (let f = 0; f < FIGURES; f++) expect(poseAt(clip, f, 1)?.pose).toBe(f < FIGURES / 2 ? "sad" : "train");
    for (const slot of [0, 1, 2, 3, 4] as const) {
      const start = trainAt(0, slot), end = trainAt(clip.seconds, slot);
      expect(end.x).toBeCloseTo(start.x, 4);
      expect(end.y).toBeCloseTo(start.y, 4);
      expect(start.y).toBeGreaterThan(COURT.top);
      expect(start.y).toBeLessThan(COURT.bottom);
    }
    const draw = finale(null);
    expect(winnerOf(draw)).toBeNull();
    expect(poseAt(draw, 0, 1)?.pose).toBe("shake");
  });

  it("kamera na konci vidí celou oslavu a bez pohybu zůstává celek", () => {
    const clip = finale("home"), shot = aim({ clip, cue: null, ball: ballAt(clip, 1), figures: [], shootout: false, compact: true, show: null });
    expect(shot.zoom).toBeLessThan(1.2);
    expect(WIDE.zoom).toBe(1);
  });

  it("když dá někdo gól, předtím ho opravdu kopl", () => {
    const cast = { matchId: "strike-test", home: squad("home"), away: squad("away") }, scorer = "home-0-3";
    const { segments } = replayBroadcast({ events: [{ minute: 2, type: "goal", side: "home", playerId: scorer, assistId: null, shooterId: null, style: null, text: "", spot: null }], kicks: [], cast, winner: "home" });
    const { clip } = segments.find((s) => s.clip.cues.some((c) => c.kind === "goal"))!;
    const goal = clip.cues.find((c) => c.kind === "goal")!, figure = goal.figure!;
    expect(personAt(clip, figure, goal.at)?.id).toBe(scorer);
    const kicked = Array.from({ length: 30 }, (_, i) => goal.at - i * 0.05).some((t) => t > 0 && strikeAt(clip, figure, t));
    expect(kicked).toBe(true);
    expect(isGuarding(clip, figure, goal.at)).toBe(false);
  });
});
