import { describe, expect, it } from "vitest";
import { actionStarts, attackAt, momentAt, replayBroadcast, toldAt, waitingBroadcast, type MatchFacts } from "./broadcast";
import { lineOf, toneOf } from "./comment";
import { runnerAt } from "./motion";
import type { HallCast, HallEvent, HallEventType, HallSquad, Kick } from "./scenes";
import { ballAt, COURT, distance, figureAt, figureOf, FIGURES, GOAL, personAt, seededRandom, type Side } from "./stage";

const person = (id: string) => ({ id, name: `Hráč ${id}` });
const squad = (side: string, style: HallSquad["style"]): HallSquad => ({
  style, keeper: person(`${side}k`), fours: [0, 4, 8].map((n) => [1, 2, 3, 4].map((i) => person(`${side}${n + i}`))), bench: [person(`${side}13`), person(`${side}14`)],
});
const castOf = (matchId: string): HallCast => ({ matchId, home: squad("h", "passing"), away: squad("a", "press") });
const TYPES: HallEventType[] = ["goal", "goal", "save", "save", "miss", "miss", "post", "slip", "suspension", "injury", "timeout", "style", "flying_keeper", "empty_net"];

/** Vymyšlený zápas: až osm událostí za minutu, zranění i vyloučení, ať se zkusí i přeplněná minuta. */
function matchOf(seed: string, busy = 3): { cast: HallCast; events: HallEvent[] } {
  const random = seededRandom(seed);
  const cast = castOf(seed);
  const hurt = new Set<string>(), flew = new Set<Side>();
  const events: HallEvent[] = [];
  for (let minute = 1; minute <= 20; minute++) for (let n = Math.floor(random() * (busy + 1)); n > 0; n--) {
    const type = TYPES[Math.floor(random() * TYPES.length)], side: Side = random() < 0.5 ? "home" : "away", p = side === "home" ? "h" : "a";
    const free = (prefix: string) => Array.from({ length: 12 }, (_, i) => `${prefix}${i + 1}`).filter((id) => !hurt.has(id));
    const pick = (prefix: string) => free(prefix)[Math.floor(random() * free(prefix).length)];
    const own = pick(p);
    // Jako v enginu: bez gólmana se hraje až v závěru a pak už za ten tým nikdo nechytá.
    if ((type === "flying_keeper" && minute < 18) || (type === "save" && flew.has(side))) continue;
    if (type === "flying_keeper") flew.add(side);
    if (type === "injury") hurt.add(own);
    events.push({
      minute, type, side, playerId: type === "save" ? `${p}k` : own, assistId: type === "goal" ? free(p).find((id) => id !== own) ?? null : null, shooterId: type === "save" ? pick(p === "h" ? "a" : "h") : null,
      style: type === "style" ? "counter" : null, text: type === "post" ? "BŘEVNO!" : "Něco se stalo.", spot: type === "miss" ? (random() < 0.5 ? "tree" : "wide") : null,
    });
  }
  return { cast, events };
}
const facts = (seed: string, busy?: number, more: Partial<MatchFacts> = {}): MatchFacts => ({ ...matchOf(seed, busy), kicks: [], winner: "home", ...more });

// Pohyb celého zápasu se tu počítá stokrát; na vytíženém stroji to trvá déle než výchozích pět vteřin.
describe("záznam halového zápasu", { timeout: 30_000 }, () => {
  it("každá událost se stihne ukázat ve své minutě a popořadě, i když je jich osm", () => {
    for (let i = 0; i < 40; i++) {
      const f = facts(`busy${i}`, 8), b = replayBroadcast(f);
      f.events.forEach((e, n) => {
        const s = b.segments.find((x) => x.kind === "minute" && x.minute === e.minute)!;
        expect(b.revealed[n]).toBeGreaterThan(s.from);
        expect(b.revealed[n]).toBeLessThan(s.to);
      });
      expect(b.revealed).toEqual([...b.revealed].sort((x, y) => x - y));
    }
  });

  it("gól se ukáže, až je míč za čárou správné branky, a brankář není sám v síti", () => {
    let goals = 0;
    for (let i = 0; i < 40; i++) {
      const f = facts(`goal${i}`);
      const b = replayBroadcast(f);
      f.events.forEach((e, n) => {
        if (e.type !== "goal" && e.type !== "empty_net") return;
        goals++;
        const m = momentAt(b, b.revealed[n] + 0.01)!, ball = ballAt(m.segment.clip, m.t);
        if (e.side === "home") expect(ball.x).toBeGreaterThan(COURT.right); else expect(ball.x).toBeLessThan(COURT.left);
        expect(Math.abs(ball.y - COURT.midY)).toBeLessThan(GOAL.half);
        expect(ball.h).toBeLessThan(GOAL.height);
      });
    }
    expect(goals).toBeGreaterThan(100);
  });

  it("u gólu střílí opravdu ten, kdo ho dal, a u zákroku je u míče brankář", () => {
    for (let i = 0; i < 40; i++) {
      const f = facts(`who${i}`), b = replayBroadcast(f);
      f.events.forEach((e, n) => {
        const m = momentAt(b, b.revealed[n] + 0.01)!, cue = m.segment.clip.cues.find((c) => c.event === n)!;
        if (["goal", "empty_net", "miss", "post", "slip", "suspension", "injury"].includes(e.type)) expect(personAt(m.segment.clip, cue.figure!, cue.at)?.id).toBe(e.playerId);
        if (e.type === "save") {
          expect(cue.figure).toBe(figureOf(e.side, 0));
          expect(distance(figureAt(m.segment.clip, cue.figure!, m.t), ballAt(m.segment.clip, m.t))).toBeLessThan(9);
        }
      });
    }
  });

  it("střela, o které komentář říká, že trefila stromeček, u stromečku skončí", () => {
    let hits = 0;
    for (let i = 0; i < 6; i++) {
      const f = facts(`tree${i}`, 6), b = replayBroadcast(f);
      f.events.forEach((e, n) => {
        if (e.spot !== "tree") return;
        hits++;
        const m = momentAt(b, b.revealed[n] + 0.01)!;
        expect(ballAt(m.segment.clip, m.t).x).toBeLessThan(18);
      });
    }
    expect(hits).toBeGreaterThan(5);
  });

  it("minuty na sebe navazují: hráči ani míč na přelomu neposkočí", () => {
    for (let i = 0; i < 20; i++) {
      const b = replayBroadcast(facts(`seam${i}`, 5));
      const minutes = b.segments.filter((s) => s.kind === "minute");
      minutes.slice(1).forEach((next, n) => {
        const before = minutes[n];
        if (next.minute === 11) return;
        for (let p = 0; p < FIGURES; p++) if (personAt(before.clip, p, 99) && personAt(next.clip, p, 0)) expect(distance(figureAt(before.clip, p, 99), figureAt(next.clip, p, 0))).toBeLessThan(0.5);
        expect(distance(ballAt(before.clip, 99), ballAt(next.clip, 0))).toBeLessThan(0.5);
      });
    }
  });

  it("nikdo neběhá mimo halu a míč se nikam neteleportuje", () => {
    const wrong: string[] = [];
    for (let i = 0; i < 12; i++) {
      const f = facts(`inside${i}`, 4);
      for (const s of replayBroadcast(f).segments) {
        let last = ballAt(s.clip, 0);
        for (let t = 0; t <= s.clip.seconds; t += 0.1) {
          const ball = ballAt(s.clip, t);
          if (distance(last, ball) > 24) wrong.push(`míč ${i} ${s.kind} ${s.minute} v čase ${t.toFixed(1)} skočil o ${distance(last, ball).toFixed(0)} ${f.events.filter((e) => e.minute === s.minute).map((e) => e.type)} ${JSON.stringify(s.clip.ball.filter((x) => x.from <= t + 0.05 && x.to >= t - 0.15))}`);
          last = ball;
          for (let p = 0; p < FIGURES; p++) {
            const at = figureAt(s.clip, p, t);
            if (at.x < COURT.left - 6 || at.x > COURT.right + 6 || at.y < COURT.top - 6 || at.y > 98) wrong.push(`hráč ${p} ${s.kind} ${s.minute} v čase ${t.toFixed(1)}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("nikdo není na hřišti dvakrát, ani když se vrací vyloučený nebo střídá celá čtveřice", () => {
    for (let i = 0; i < 25; i++) for (const s of replayBroadcast(facts(`twice${i}`, 5)).segments) for (let t = 0; t <= s.clip.seconds; t += 0.2) {
      const ids = Array.from({ length: FIGURES }, (_, f) => personAt(s.clip, f, t)?.id).filter(Boolean);
      expect(new Set(ids).size, `${s.kind} ${s.minute} v čase ${t.toFixed(1)}`).toBe(ids.length);
    }
  });

  it("vyloučený dvě minuty chybí a pak se vrátí; gól soupeře ho pustí dřív", () => {
    const { cast } = matchOf("short");
    const red: HallEvent = { minute: 3, type: "suspension", side: "home", playerId: "h2", assistId: null, shooterId: null, style: null, text: "", spot: null };
    const goal: HallEvent = { ...red, minute: 4, type: "goal", side: "away", playerId: "a1" };
    const visible = (events: HallEvent[], minute: number) => {
      const s = replayBroadcast({ cast, events, kicks: [], winner: null }).segments.find((x) => x.kind === "minute" && x.minute === minute)!;
      return [0, 1, 2, 3, 4].filter((slot) => personAt(s.clip, slot, 0)).length;
    };
    expect([3, 4, 5, 6].map((m) => visible([red], m))).toEqual([5, 4, 4, 5]);
    expect([4, 5].map((m) => visible([red, goal], m))).toEqual([4, 5]);
  });

  it("skóre se připíše až s gólem a na konci sedí i s penaltami", () => {
    const kicks: Kick[] = [{ side: "home", playerId: "h1", goal: true }, { side: "away", playerId: "a1", goal: false }, { side: "home", playerId: "h2", goal: true }, { side: "away", playerId: "a2", goal: true }];
    const f = facts("score", 4, { kicks }), b = replayBroadcast(f), goals = f.events.filter((e) => e.type === "goal" || e.type === "empty_net");
    const first = f.events.indexOf(goals[0]);
    expect(toldAt(b, f, b.revealed[first] - 0.05).score).toEqual({ home: 0, away: 0 });
    expect(toldAt(b, f, b.revealed[first]).score[goals[0].side]).toBe(1);
    const shootout = b.segments.find((x) => x.kind === "shootout")!.from;
    expect(toldAt(b, f, shootout).pens).toEqual({ home: 0, away: 0 });
    const end = toldAt(b, f, b.end);
    expect(end.score).toEqual({ home: goals.filter((e) => e.side === "home").length, away: goals.filter((e) => e.side === "away").length });
    expect(end.pens).toEqual({ home: 2, away: 1 });
    expect(b.end).toBeGreaterThan(shootout + 8);
  });

  it("v rozstřelu není nikdo na hřišti dvakrát a míč se vrací na značku, nepřeskakuje", () => {
    const order = [["home", 1], ["away", 5], ["home", 2], ["away", 1], ["home", 1], ["away", 2], ["home", 7], ["away", 5]] as const;
    const kicks: Kick[] = order.map(([side, n], i) => ({ side, playerId: `${side === "home" ? "h" : "a"}${n}`, goal: i % 3 !== 0 }));
    const s = replayBroadcast(facts("pens", 2, { kicks })).segments.find((x) => x.kind === "shootout")!;
    let last = ballAt(s.clip, 0);
    for (let t = 0; t <= s.clip.seconds; t += 0.1) {
      const ids = Array.from({ length: FIGURES }, (_, f) => personAt(s.clip, f, t)?.id).filter(Boolean);
      expect(new Set(ids).size, `v čase ${t.toFixed(1)}`).toBe(ids.length);
      const ball = ballAt(s.clip, t);
      expect(distance(last, ball), `v čase ${t.toFixed(1)}`).toBeLessThan(24);
      last = ball;
    }
    s.clip.cues.filter((c) => c.kick !== null).forEach((c) => expect(personAt(s.clip, c.figure!, c.at)?.id).toBe(kicks[c.kick!].playerId));
  });

  it("stejný zápas vypadá pokaždé stejně", () => {
    expect(replayBroadcast(facts("same"))).toEqual(replayBroadcast(facts("same")));
  });

  it("v klidných minutách si vystřídají celé čtveřice", () => {
    let changes = 0;
    for (let i = 0; i < 10; i++) for (const s of replayBroadcast(facts(`quiet${i}`, 1)).segments.filter((x) => x.kind === "minute" && x.clip.cues.every((c) => c.event === null))) {
      const who = (t: number) => [1, 2, 3, 4].map((slot) => personAt(s.clip, slot, t)?.id).join();
      const guests = (t: number) => [1, 2, 3, 4].map((slot) => personAt(s.clip, figureOf("away", slot as 1), t)?.id).join();
      if (who(0) !== who(s.clip.seconds) || guests(0) !== guests(s.clip.seconds)) changes++;
    }
    expect(changes).toBeGreaterThan(20);
  });

  it("před výkopem střílí na každé straně jeden hráč na svého brankáře a míče neskáčou", () => {
    const { cast } = facts("warm");
    const { clip } = waitingBroadcast("warm", cast).segments[0];
    expect(clip).toMatchObject({ kids: false, party: false, loop: true, cues: [] });
    const on = Array.from({ length: FIGURES }, (_, f) => personAt(clip, f, 3)?.id ?? null);
    expect(on.filter(Boolean)).toHaveLength(4);
    expect([on[figureOf("home", 0)], on[figureOf("away", 0)]]).toEqual([cast.home.keeper?.id, cast.away.keeper?.id]);
    for (const [phases, half] of [[clip.ball, -1], [clip.secondBall!, 1]] as const) {
      let last = ballAt(clip, clip.seconds - 0.05, phases);
      for (let t = 0; t < clip.seconds; t += 0.05) {
        const ball = ballAt(clip, t, phases);
        expect(Math.sign(ball.x - COURT.midX)).toBe(half);
        // Nejrychlejší je střela, přes půl haly letí čtvrt vteřiny.
        expect(distance(last, ball)).toBeLessThan(12);
        last = ball;
      }
    }
  });

  it("před výkopem stojí střelci na obou stranách čelem k bráně, na kterou střílí", () => {
    for (const id of ["warm", "left", "right"]) {
      const { clip } = waitingBroadcast(id, facts(id).cast).segments[0];
      for (const [side, phases, goalward] of [["home", clip.ball, -1], ["away", clip.secondBall!, 1]] as const) {
        for (const shot of phases.filter((p) => p.kind === "fly" && p.arc > 0)) expect(runnerAt(clip, figureOf(side, 4), shot.from).face * goalward).toBe(1);
        for (let t = 0; t < clip.seconds; t += 0.05) expect(runnerAt(clip, figureOf(side, 4), t).face * goalward).toBeGreaterThan(0);
      }
    }
  });

  it("dokud se neví, kdo nastoupí, kopou si na palubovce děti, ať je do zápasu den, nebo vteřina", () => {
    const b = waitingBroadcast("wait", null);
    for (const at of [-86_400, -30, -0.1]) {
      const m = momentAt(b, at)!;
      expect(m.segment.clip.kids).toBe(true);
      expect(m.t).toBeGreaterThanOrEqual(0);
      expect(m.t).toBeLessThan(m.segment.clip.seconds);
    }
  });

  it("záznam je sestřih na pár minut a skoky na akce jdou popořadě", () => {
    const f = facts("replay", 3), b = replayBroadcast(f), starts = actionStarts(b, f);
    expect(b.end).toBeLessThan(420);
    expect(starts).toEqual([...starts].sort((x, y) => x - y));
    expect(starts.length).toBe(f.events.filter((e) => e.type !== "style").length);
  });

  it("pruh hlásí útok toho, kdo střílí, a jakmile je jasno, přestane", () => {
    for (let i = 0; i < 12; i++) {
      const f = facts(`attack${i}`, 3);
      const b = replayBroadcast(f);
      f.events.forEach((e, n) => {
        const shooter = ["goal", "empty_net", "miss", "post", "slip"].includes(e.type) ? e.side : e.type === "save" ? (e.side === "home" ? "away" : "home") : null;
        if (!shooter) return;
        expect(attackAt(momentAt(b, b.revealed[n] - 0.05)!), `${e.type} v ${e.minute}. minutě`).toBe(shooter);
        expect(attackAt(momentAt(b, b.revealed[n] + 0.05)!)).toBeNull();
      });
    }
  });

  it("výkřik na začátku věty zazní v pruhu jen jednou", () => {
    const say = (type: HallEventType, text: string) => { const l = lineOf({ minute: 3, type, side: "home", playerId: "h1", text } as HallEvent); return [l.lead?.text ?? null, l.text]; };
    expect(say("goal", "GÓL! Jan Novák to poslal mezi nohy. Přihrával Petr Malý.")).toEqual(["GÓÓÓL!", "Jan Novák to poslal mezi nohy. Přihrával Petr Malý."]);
    expect(say("empty_net", "GÓL do prázdné! Jan Novák měl čas vzít si i cukroví.")).toEqual(["GÓL DO PRÁZDNÉ!", "Jan Novák měl čas vzít si i cukroví."]);
    expect(say("empty_net", "GÓL! Branka zela prázdnotou.")).toEqual(["GÓL DO PRÁZDNÉ!", "Branka zela prázdnotou."]);
    expect(say("save", "Zákrok! Jan Novák vyrazil střelu.")).toEqual(["Zákrok!", "Jan Novák vyrazil střelu."]);
    expect(say("save", "Jan Novák drží.")).toEqual(["Zákrok!", "Jan Novák drží."]);
    expect(say("post", "BŘEVNO! Jan Novák se chytá za hlavu.")).toEqual(["BŘEVNO!", "Jan Novák se chytá za hlavu."]);
    expect(say("post", "Zazvonilo to. Jan Novák a tyč.")).toEqual(["TYČ!", "Zazvonilo to. Jan Novák a tyč."]);
    expect(say("suspension", "Vyloučení na dvě minuty: Jan Novák řekl rozhodčímu, co si myslí.")).toEqual(["Vyloučení!", "Jan Novák řekl rozhodčímu, co si myslí."]);
    expect(say("timeout", "Klub: oddechový čas.")).toEqual([null, "Klub: oddechový čas."]);
    expect(TYPES.map((type) => toneOf({ type } as HallEvent))).not.toContain(undefined);
  });

  it("tým bez náhradníků a s neúplnou čtveřicí záznam nerozbije", () => {
    const { cast, events } = matchOf("thin", 4);
    const thin: HallCast = { ...cast, away: { ...cast.away, fours: [cast.away.fours[0].slice(0, 3), [], []], bench: [] } };
    const own = events.filter((e) => e.side === "home" && e.type !== "save");
    expect(() => replayBroadcast({ cast: thin, events: own, kicks: [], winner: "home" })).not.toThrow();
  });
});
