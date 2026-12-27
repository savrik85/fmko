import { describe, expect, it } from "vitest";
import { strikesOf } from "./action";
import { bodyOf } from "./body";
import { replayBroadcast, waitingBroadcast } from "./broadcast";
import { stepAt } from "./footwork";
import { plantedLegs } from "./legs";
import { distance } from "./math";
import { ballOwner, hitAt, hitsOf, runnerAt } from "./motion";
import type { HallCast, HallEvent, HallEventType } from "./scenes";
import { ballAt, FIGURES, personAt, poseAt, seededRandom, sideOfFigure, sizeAt, slotOfFigure, type Clip, type Side } from "./stage";
import type { HallPerson } from "./types";

const squad = (side: Side) => {
  const person = (id: string, n: number): HallPerson => ({ id: `${side}-${id}`, name: `Karel ${side}${id}`, height: 165 + (n % 5) * 7, weight: 62 + (n % 6) * 9, age: 20 + n });
  return { keeper: person("k", 3), fours: [0, 1, 2].map((f) => [0, 1, 2, 3].map((i) => person(`${f}${i}`, f * 4 + i))), bench: [], style: "passing" as const };
};
const castOf = (matchId: string): HallCast => ({ matchId, home: squad("home"), away: squad("away") });
const TYPES: HallEventType[] = ["goal", "save", "miss", "post"];
function matchOf(matchId: string): Clip[] {
  const random = seededRandom(matchId), events: HallEvent[] = [];
  for (let minute = 1; minute <= 20; minute++) if (random() < 0.65) {
    const side: Side = random() < 0.5 ? "home" : "away", rival: Side = side === "home" ? "away" : "home", type = TYPES[Math.floor(random() * TYPES.length)], id = `0${Math.floor(random() * 4)}`;
    events.push({ minute, type, side, playerId: `${side}-${type === "save" ? "k" : id}`, assistId: null, shooterId: type === "save" ? `${rival}-${id}` : null, style: null, text: "", spot: null });
  }
  return replayBroadcast({ events, kicks: [], cast: castOf(matchId), winner: null }).segments.filter((s) => s.kind === "minute").map((s) => s.clip);
}
const MATCHES = ["contact0", "contact1", "contact2"].map(matchOf), everyone = Array.from({ length: FIGURES }, (_, f) => f);
const STEP = 1 / 60;
const upright = (clip: Clip, f: number, t: number) => !poseAt(clip, f, t) && !hitAt(clip, f, t)?.fall;

/** Projde zápas snímek po snímku: kde má hráč nohy a jak je drží. */
function walk(clips: Clip[], visit: (x: { clip: Clip; f: number; t: number; speed: number; leg: number; feet: { x: number; y: number; planted: boolean; early: boolean; ankle: { x: number; y: number } }[]; height: number }) => void) {
  for (const clip of clips) for (const f of everyone) for (let t = 0; t < clip.seconds; t += STEP) {
    const person = personAt(clip, f, t), step = person && stepAt(clip, f, t);
    if (!person || !step || !upright(clip, f, t)) continue;
    const at = runnerAt(clip, f, t), body = bodyOf(person), scale = sizeAt(at.y), legs = plantedLegs(step, at, scale, at.face, body, body.leg * 0.93, 0);
    const feet = ([["near", step.near], ["far", step.far]] as const).map(([side, foot]) => {
      const leg = legs[side];
      return { x: foot.x, y: foot.y, planted: foot.stance !== null, early: foot.stance !== null && foot.stance < 0.5, ankle: { x: at.x + leg.ankle[0] * scale, y: at.y + (leg.ankle[1] - legs.height) * scale } };
    });
    visit({ clip, f, t, speed: Math.hypot(at.vx, at.vy), leg: body.leg, feet, height: legs.height });
  }
}

describe("došlap", { timeout: 60_000 }, () => {
  it("noha na zemi stojí a hráč na ni dosáhne", () => {
    let frames = 0, off = 0, low = 0, worst = 0;
    walk(MATCHES[0], ({ feet, height, leg }) => {
      for (const foot of feet) if (foot.early) { const gap = distance(foot, foot.ankle); frames++; if (gap > 0.15) off++; worst = Math.max(worst, gap); }
      if (height < leg * 0.62) low++;
    });
    expect(frames).toBeGreaterThan(20_000);
    expect(off / frames).toBeLessThan(0.01);
    expect(worst).toBeLessThan(1.5);
    expect(low / frames).toBeLessThan(0.01);
  });

  it("mezi došlapem a odrazem se chodidlo nepohne; dřív ujelo stejný kus jako hráč", () => {
    let slid = 0, ran = 0;
    const last = new Map<number, { clip: Clip; x: number; feet: { x: number; y: number; planted: boolean; ankle: { x: number } }[] }>();
    walk(MATCHES[1], ({ clip, f, t, speed, feet }) => {
      const before = last.get(f), x = runnerAt(clip, f, t).x;
      if (before?.clip === clip && speed > 6) {
        ran += Math.abs(x - before.x);
        feet.forEach((foot, i) => { if (foot.planted && before.feet[i].planted && distance(foot, before.feet[i]) < 1e-6 && feet[i]) slid += foot.planted && before.feet[i].planted ? Math.max(0, Math.abs(foot.ankle.x - before.feet[i].ankle.x) - 0.12) : 0; });
      }
      last.set(f, { clip, x, feet });
    });
    expect(ran).toBeGreaterThan(1000);
    expect(slid / ran).toBeLessThan(0.05);
  });

  it("kdo jde, má aspoň jednu nohu na zemi; kdo sprintuje, je chvílemi celý ve vzduchu", () => {
    const air = { slow: 0, slowAll: 0, fast: 0, fastAll: 0 };
    walk(MATCHES[0], ({ speed, feet }) => {
      const flying = feet.every((x) => !x.planted);
      if (speed < 5) { air.slowAll++; if (flying) air.slow++; }
      if (speed > 24) { air.fastAll++; if (flying) air.fast++; }
    });
    expect(air.slow / air.slowAll).toBeLessThan(0.02);
    expect(air.fast / air.fastAll).toBeGreaterThan(0.12);
    expect(air.fast / air.fastAll).toBeLessThan(0.65);
  });

  it("na přelomu minuty noha neposkočí", () => {
    for (const clips of MATCHES) clips.slice(1).forEach((next, n) => {
      if (n === 9) return;
      const clip = clips[n];
      for (const f of everyone) {
        if (!personAt(next, f, 0) || personAt(next, f, 0)?.id !== personAt(clip, f, clip.seconds)?.id) continue;
        const a = stepAt(clip, f, clip.seconds - 0.001)!, b = stepAt(next, f, 0.001)!;
        for (const side of ["near", "far"] as const) expect(distance(a[side], b[side]), `minuta ${n + 1} hráč ${f} ${side}`).toBeLessThan(0.6);
      }
    });
  });

  it("při ráně z běhu stojí druhá noha pevně na zemi", () => {
    let kicks = 0, held = 0;
    for (const clips of MATCHES) for (const clip of clips) for (const f of everyone) for (const { at, thrown } of strikesOf(clip, f)) {
      const r = runnerAt(clip, f, at);
      if (thrown || at < 0.6 || at > clip.seconds - 0.2 || Math.hypot(r.vx, r.vy) < 4 || !upright(clip, f, at)) continue;
      kicks++;
      if (stepAt(clip, f, at)!.far.stance !== null) held++;
    }
    expect(kicks).toBeGreaterThan(60);
    expect(held / kicks).toBeGreaterThan(0.9);
  });

  it("při vedení si hráč míč předkopne ve chvíli, kdy má nohu vpředu", () => {
    let pushes = 0, reached = 0;
    for (const clip of MATCHES[0]) for (let t = 0.6; t < clip.seconds - 0.6; t += STEP) {
      const owner = ballOwner(clip, t);
      if (owner === null || slotOfFigure(owner) === 0 || ballOwner(clip, t - 0.3) !== owner || ballOwner(clip, t + 0.3) !== owner) continue;
      const gap = (at: number) => { const r = runnerAt(clip, owner, at); return (ballAt(clip, at).x - r.x) * r.face; };
      const r = runnerAt(clip, owner, t);
      if (Math.hypot(r.vx, r.vy) < 12 || Math.abs(r.face) < 1 || ballAt(clip, t).h > 0.1) continue;
      // Míč byl nejblíž u hráče a teď odskakuje: to je dotyk.
      if (!(gap(t) <= gap(t - STEP) && gap(t + STEP) > gap(t) + 0.12)) continue;
      pushes++;
      if ((stepAt(clip, owner, t)!.near.x - r.x) * r.face > 0) reached++;
    }
    expect(pushes).toBeGreaterThan(10);
    expect(reached / pushes).toBeGreaterThan(0.85);
  });
});

describe("souboje", { timeout: 60_000 }, () => {
  it("soupeři do sebe narážejí: většinou to ustojí, občas někdo jde k zemi", () => {
    for (const clips of MATCHES) {
      const hits = clips.flatMap((clip) => everyone.flatMap((f) => hitsOf(clip, f)));
      const falls = hits.filter((h) => h.fall);
      expect(hits.length).toBeGreaterThan(15);
      expect(falls.length).toBeGreaterThan(0);
      expect(falls.length).toBeLessThan(12);
    }
  });

  it("lehčího to odhodí víc než těžšího", () => {
    let pairs = 0;
    for (const clips of MATCHES) for (const clip of clips) for (const f of everyone) for (const hit of hitsOf(clip, f)) {
      const other = hitsOf(clip, hit.by).find((h) => h.by === f && h.at === hit.at)!;
      expect(sideOfFigure(hit.by)).not.toBe(sideOfFigure(f));
      const mine = personAt(clip, f, hit.at)!.weight!, theirs = personAt(clip, hit.by, hit.at)!.weight!;
      if (mine >= theirs) continue;
      pairs++;
      expect(hit.speed).toBeGreaterThan(other.speed);
    }
    expect(pairs).toBeGreaterThan(20);
  });

  it("nepadá ten, kdo má míč nebo ho za chvíli dostane, a kdo upadne, zase vstane", () => {
    for (const clips of MATCHES) for (const clip of clips) for (const f of everyone) for (const { at, until, fall } of hitsOf(clip, f)) {
      if (!fall) continue;
      expect(slotOfFigure(f)).not.toBe(0);
      expect(until).toBeLessThan(clip.seconds - 0.4);
      for (let t = at; t < until + 0.4; t += 0.05) expect(ballOwner(clip, t), `v čase ${t.toFixed(2)}`).not.toBe(f);
      expect(hitAt(clip, f, until + 0.01)?.fall ?? false).toBe(false);
    }
  });

  it("před zápasem ani po něm do sebe nikdo nevráží", () => {
    const finale = replayBroadcast({ events: [], kicks: [], cast: castOf("calm"), winner: "home" }).segments.at(-1)!.clip, warmUp = waitingBroadcast("calm", castOf("calm")).segments[0].clip;
    for (const clip of [finale, warmUp]) for (const f of everyone) expect(hitsOf(clip, f)).toEqual([]);
  });
});
