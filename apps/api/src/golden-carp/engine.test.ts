import { describe, expect, it } from "vitest";
import {
  bestStyle, HALL_STYLES, legsAfterNight, legsFactor, playMatch, STYLE_BEATS, winnerOf,
  type HallMatchInput, type HallPlan, type HallPlayer, type HallTeam,
} from "./engine";

const player = (id: string, hall = 55, over: Partial<HallPlayer> = {}): HallPlayer => ({
  id, name: id, hall, finishing: 50, passing: 50, technique: 50, speed: 45, strength: 45, stamina: 50, workRate: 50,
  discipline: 50, injuryProneness: 50, legs: 100, ...over,
});
const team = (id: string, hall = 55, plan: Partial<HallPlan> = {}, legs = 100): HallTeam => ({
  teamId: id,
  keeper: player(`${id}-gk`, 75),
  fours: [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]].map((ns) => ns.map((n) => player(`${id}-${n}`, hall, { legs }))) as HallTeam["fours"],
  bench: [player(`${id}-13`, hall - 5)],
  plan: { style: "passing", share: 33, timeoutRule: "two_goals", flyingKeeper: true, ...plan },
  captainLeadership: 40,
});
const match = (matchId: string, over: Partial<HallMatchInput> = {}): HallMatchInput => ({
  matchId, home: team("h"), away: team("a"), venue: "main_hall", knockout: false, ...over,
});
/** Podíl výher domácích z `n` zápasů. */
const homeWins = (n: number, make: (i: number) => HallMatchInput) => {
  let wins = 0;
  for (let i = 0; i < n; i++) if (winnerOf(playMatch(make(i))) === "home") wins++;
  return wins / n;
};

describe("halový engine", () => {
  it("stejný zápas vyjde pokaždé stejně, jiný jinak", () => {
    expect(playMatch(match("same"))).toEqual(playMatch(match("same")));
    expect(playMatch(match("other")).events).not.toEqual(playMatch(match("same")).events);
  });

  it("skóre sedí s góly v průběhu a góly dávají jen hráči na soupisce", () => {
    for (let i = 0; i < 200; i++) {
      const s = playMatch(match(`g${i}`));
      for (const side of ["home", "away"] as const) {
        const goals = s.events.filter((e) => e.side === side && (e.type === "goal" || e.type === "empty_net"));
        expect(goals.length).toBe(s[side].score);
        for (const g of goals) {
          expect(g.playerId?.startsWith(side === "home" ? "h-" : "a-")).toBe(true);
          expect(g.assistId).not.toBe(g.playerId);
        }
      }
    }
  });

  it("každý styl jednoho poráží a s jedním prohrává", () => {
    for (const style of HALL_STYLES) {
      const beaten = STYLE_BEATS[style];
      const good = homeWins(1500, (i) => match(`s${i}`, { home: team("h", 55, { style }), away: team("a", 55, { style: beaten }) }));
      const bad = homeWins(1500, (i) => match(`s${i}`, { home: team("h", 55, { style: beaten }), away: team("a", 55, { style }) }));
      expect(good, `${style} proti ${beaten}`).toBeGreaterThan(bad + 0.05);
    }
  }, 30_000); // 3 000 zápasů na styl: na pomalém runneru přes 5 s, 27. 12. to zastavilo nasazení

  it("oddechový čas si lavička vezme nejvýš jednou, podle nastavení po dvou gólech v řadě nebo pod tlakem", () => {
    let taken = 0;
    for (let i = 0; i < 300; i++) for (const timeoutRule of ["two_goals", "pressure"] as const) {
      const s = playMatch(match(`t${i}`, { home: team("h", 45, { timeoutRule }), away: team("a", 65) }));
      const own = s.events.filter((e) => e.type === "timeout" && e.side === "home");
      expect(own.length).toBeLessThanOrEqual(1);
      taken += own.length;
      if (timeoutRule !== "two_goals" || own.length === 0) continue;
      const goals = s.events.slice(0, s.events.indexOf(own[0])).filter((e) => e.type === "goal" || e.type === "empty_net").slice(-2);
      expect(goals.map((g) => g.side)).toEqual(["away", "away"]);
    }
    expect(taken).toBeGreaterThan(200);
  });

  it("letmý brankář naskočí jen na konci a jen týmu, který ho má povolený", () => {
    let flew = 0;
    for (let i = 0; i < 200; i++) {
      const used = playMatch(match(`f${i}`, { home: team("h", 55, { flyingKeeper: false }) })).events.filter((e) => e.type === "flying_keeper");
      for (const e of used) { expect(e.minute).toBeGreaterThanOrEqual(18); expect(e.side).toBe("away"); }
      flew += used.length;
    }
    expect(flew).toBeGreaterThan(20);
  });

  it("zkušený kapitán o přestávce opustí styl, který soupeři sedí, nezkušený ne", () => {
    const styles = (captainLeadership: number) => playMatch(match("c", { home: { ...team("h", 55, { style: "counter" }), captainLeadership }, away: team("a", 55, { style: "passing" }) }))
      .events.filter((e) => e.type === "style" && e.side === "home");
    expect(styles(75)).toMatchObject([{ minute: 11, style: "press" }]);
    expect(styles(40)).toEqual([]);
  });

  it("unavený tým prohrává častěji a kdo spoléhá na první čtveřici, tomu dřív dojdou nohy", () => {
    const fresh = homeWins(1500, (i) => match(`l${i}`));
    const tired = homeWins(1500, (i) => match(`l${i}`, { home: team("h", 55, {}, 40) }));
    expect(tired).toBeLessThan(fresh - 0.05);
    const s = playMatch(match("share", { home: team("h", 55, { share: 60 }) }));
    expect(s.home.legs["h-1"]).toBeLessThan(s.home.legs["h-5"] - 10);
    expect(s.home.legs["h-5"]).toBeLessThan(s.home.legs["h-9"]);
    expect(legsFactor(100)).toBe(1);
    expect(legsAfterNight(50, 80)).toBeGreaterThan(legsAfterNight(50, 20));
    expect(legsAfterNight(100, 99)).toBe(100);
  });

  it("vyřazovací zápas má vždycky vítěze, skupinový může skončit remízou", () => {
    let draws = 0;
    for (let i = 0; i < 400; i++) {
      const s = playMatch(match(`k${i}`, { knockout: true }));
      expect(winnerOf(s)).not.toBeNull();
      expect(s.shootout !== null).toBe(s.home.score === s.away.score);
      if (s.shootout) draws++;
    }
    expect(draws).toBeGreaterThan(20);
  });

  it("za zraněného naskočí žolík, bez lavičky hraje tým dál v menším počtu", () => {
    let seen = 0;
    for (let i = 0; i < 1500 && seen < 20; i++) {
      const s = playMatch(match(`i${i}`));
      const hurt = s.events.filter((e) => e.type === "injury" && e.side === "home");
      if (hurt.length === 0) continue;
      seen++;
      for (const e of hurt) expect(s.home.fours.flat()).not.toContain(e.playerId);
      expect(s.home.fours.flat()).toHaveLength(Math.min(12, 13 - hurt.length));
    }
    expect(seen).toBeGreaterThan(5);
  });

  it("tři stejně vytížené čtveřice skončí stejně unavené a neúplná třetí stojí síly ostatní, ne body navíc", () => {
    const s = playMatch(match("even"));
    const legs = [1, 5, 9].map((n) => s.home.legs[`h-${n}`]);
    expect(Math.max(...legs) - Math.min(...legs)).toBeLessThan(3);
    const [first, second] = team("h").fours;
    const without: HallTeam = { ...team("h"), fours: [first, second, []] };
    const thin = playMatch(match("even", { home: without }));
    expect(thin.home.legs["h-1"]).toBeLessThan(s.home.legs["h-1"] - 5);
    // Samotné chybění třetí čtveřice není postih, tým má pořád čtyři lidi na palubovce.
    expect(homeWins(1500, (i) => match(`x${i}`, { home: without }))).toBeGreaterThan(homeWins(1500, (i) => match(`x${i}`)) - 0.12);
  });

  it("rychlému týmu sedí brejky, v jízdárně na měkkém už ne", () => {
    const fast = Array.from({ length: 8 }, (_, i) => player(`f${i}`, 55, { speed: 85, finishing: 60 }));
    expect(bestStyle(fast, "main_hall")).toBe("counter");
    expect(bestStyle(fast, "riding_hall")).not.toBe("counter");
  });
});
