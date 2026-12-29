import { describe, it, expect } from "vitest";
import { DEFAULT_RULES, type CompetitionRules } from "./defaults";
import {
  matchCount, placementSum, placementReward, expectedBonusPerMatch, worstBonusPerMatch,
  projectSeasonCost, subsidyFor, checkBudget, teamImpact, payoutRatio,
  outstandingCommitments, freeBalance, scaledRewards, u21PlacementReward, u21PlacementSum, enableCost,
} from "./projection";

const R = DEFAULT_RULES as unknown as CompetitionRules;
const rules = (over: Partial<CompetitionRules> = {}): CompetitionRules => ({ ...R, ...over });

describe("projekce rozpočtu soutěže", () => {
  it("14 týmů hraje 182 zápasů, tedy 26 kol", () => {
    expect(matchCount(14)).toBe(182);
    expect(matchCount(14) / 7).toBe(26);
  });

  it("součet odměn za umístění odpovídá geometrické řadě", () => {
    // 150000 × (1 − 0,8^14) / 0,2 = 717 015; floor 6 000 se při 14 týmech neuplatní
    expect(placementSum(R, 14, "okresni_prebor")).toBe(717_015);
    expect(placementReward(R, 1, "okresni_prebor")).toBe(150_000);
    expect(placementReward(R, 14, "okresni_prebor")).toBeGreaterThan(R.place_floor);
  });

  it("floor se uplatní až u velmi dlouhé tabulky", () => {
    expect(placementReward(R, 20, "okresni_prebor")).toBe(R.place_floor);
  });

  it("násobič úrovně soutěže se propíše do odměn", () => {
    expect(placementReward(R, 1, "krajsky_prebor")).toBe(262_500);
    expect(placementReward(R, 1, "okresni_soutez")).toBe(127_500);
  });

  it("očekávaná prémie na zápas je 450 Kč, nejhorší případ 500", () => {
    expect(expectedBonusPerMatch(R)).toBe(450);
    expect(worstBonusPerMatch(R)).toBe(500);
  });

  it("náklady sezóny při výchozích sazbách sedí na kalibraci", () => {
    const c = projectSeasonCost(R, 14, "okresni_prebor");
    expect(c.placement).toBe(717_015);
    expect(c.bonus).toBe(81_900);
    expect(c.referees).toBe(209_300);
    expect(c.u21Placement).toBe(71_703);
    expect(c.u21Minutes).toBe(0);
    expect(c.total).toBe(1_079_918);
  });

  it("svazová dotace drží výchozí bilanci kladnou i v nejhorším průběhu", () => {
    const subsidy = subsidyFor(14, "okresni_prebor");
    expect(subsidy).toBe(896_016);

    const worst = projectSeasonCost(R, 14, "okresni_prebor", true);
    const income = subsidy + 14 * R.entry_fee;
    expect(income - worst.total).toBeGreaterThan(0);
  });

  it("dotace škáluje s počtem týmů i úrovní soutěže", () => {
    expect(subsidyFor(10, "okresni_prebor")).toBeLessThan(subsidyFor(14, "okresni_prebor"));
    expect(subsidyFor(14, "krajsky_prebor")).toBeGreaterThan(subsidyFor(14, "okresni_prebor"));
  });

  it("výchozí sazby projdou stropem i s nulovým volným zůstatkem", () => {
    const check = checkBudget({ rules: R, teams: 14, level: "okresni_prebor", balance: 0 });
    expect(check.ok).toBe(true);
    expect(check.deficit).toBe(0);
  });

  it("na začátku sezóny je volný zůstatek malý, ale kladný, a strop projde", () => {
    const balance = subsidyFor(14, "okresni_prebor") + 14 * R.entry_fee;
    const free = freeBalance(balance, R, 14, "okresni_prebor", 0);
    expect(free).toBeGreaterThan(0);
    expect(checkBudget({ rules: R, teams: 14, level: "okresni_prebor", balance: free }).ok).toBe(true);
  });

  it("zvýšení odměny za výhru se musí zaplatit vyšším startovným", () => {
    const balance = subsidyFor(14, "okresni_prebor") + 14 * R.entry_fee;
    const free = freeBalance(balance, R, 14, "okresni_prebor", 0);
    const richer = rules({ win_bonus: 900 });
    const check = checkBudget({ rules: richer, teams: 14, level: "okresni_prebor", balance: free });
    expect(check.ok).toBe(false);
    expect(check.requiredEntryFee).toBeGreaterThan(R.entry_fee);

    const fixed = rules({ win_bonus: 900, entry_fee: check.requiredEntryFee });
    expect(checkBudget({ rules: fixed, teams: 14, level: "okresni_prebor", balance: free }).ok).toBe(true);
  });

  it("přestřelený návrh strop neprojde a řekne, kolik chybí", () => {
    const greedy = rules({ win_bonus: 1000, draw_bonus: 300, place_top: 200_000 });
    const check = checkBudget({ rules: greedy, teams: 14, level: "okresni_prebor", balance: 0 });
    expect(check.ok).toBe(false);
    expect(check.deficit).toBeGreaterThan(300_000);
    expect(check.requiredEntryFee).toBeGreaterThan(greedy.entry_fee);
  });

  it("zvednuté startovné dokáže dražší sazebník zaplatit", () => {
    const greedy = rules({ win_bonus: 1000, draw_bonus: 300, place_top: 200_000 });
    const need = checkBudget({ rules: greedy, teams: 14, level: "okresni_prebor", balance: 0 }).requiredEntryFee;
    const fixed = rules({ ...greedy, entry_fee: need });
    expect(checkBudget({ rules: fixed, teams: 14, level: "okresni_prebor", balance: 0 }).ok).toBe(true);
  });

  it("sazba rozhodčím se do stropu započítává", () => {
    const cheap = checkBudget({ rules: rules({ referee_fee: 600 }), teams: 14, level: "okresni_prebor", balance: 0 });
    const pricey = checkBudget({ rules: rules({ referee_fee: 2500 }), teams: 14, level: "okresni_prebor", balance: 0 });
    expect(cheap.projected - pricey.projected).toBe(182 * (2500 - 600));
  });

  it("dopad na klub počítá odměny minus startovné a rozhodčí ignoruje", () => {
    const base = { rules: R, teams: 14, level: "okresni_prebor", expectedPos: 6, expectedWins: 12, expectedDraws: 6, u21Level: "okresni_prebor", u21Pos: 3, youngMinutesShare: 0.2 };
    const impact = teamImpact(base);
    expect(impact.matchBonus).toBe(12 * 500 + 6 * 150);
    expect(impact.placeReward).toBe(placementReward(R, 6, "okresni_prebor"));
    expect(impact.entryFee).toBe(15_000);
    expect(impact.u21Reward).toBe(u21PlacementReward(R, 3, "okresni_prebor"));
    expect(impact.net).toBe(impact.matchBonus + impact.placeReward + impact.u21Reward - 15_000);

    // Sazba rozhodčím na klubový rozpočet nesmí mít vliv — platí ji soutěž.
    expect(teamImpact({ ...base, rules: rules({ referee_fee: 2500 }) }).net).toBe(impact.net);
  });

  it("zvýšení odměn prospěje lídrovi a poškodí zadní klub", () => {
    const richer = rules({ win_bonus: 2000, entry_fee: 34_300 });
    const leader = { teams: 14, level: "okresni_prebor", expectedPos: 1, expectedWins: 20, expectedDraws: 3, u21Level: "okresni_prebor", u21Pos: 7, youngMinutesShare: 0 };
    const tail = { teams: 14, level: "okresni_prebor", expectedPos: 13, expectedWins: 5, expectedDraws: 5, u21Level: "okresni_prebor", u21Pos: 7, youngMinutesShare: 0 };
    expect(teamImpact({ ...leader, rules: richer }).net).toBeGreaterThan(teamImpact({ ...leader, rules: R }).net);
    expect(teamImpact({ ...tail, rules: richer }).net).toBeLessThan(teamImpact({ ...tail, rules: R }).net);
  });

  it("dopad návrhu Ředitele U21 se počítá z místa U21 a z minut mladých, ne z umístění áčka", () => {
    const base = { teams: 14, level: "okresni_prebor", expectedPos: 14, expectedWins: 0, expectedDraws: 0, u21Level: "okresni_prebor", u21Pos: 1, youngMinutesShare: 0.25 };
    const today = teamImpact({ ...base, rules: R });
    const voted = teamImpact({ ...base, rules: rules({ u21_reward_pct: 30, u21_minutes_pot: 40_001 }) });
    expect(today.u21Reward).toBe(15_000);
    expect(voted.u21Reward).toBe(45_000 + 10_000);
    expect(voted.net - today.net).toBe(40_000);
  });

  it("závazky rozehrané sezóny klesají s počtem odehraných zápasů", () => {
    const start = outstandingCommitments(R, 14, "okresni_prebor", 0);
    const half = outstandingCommitments(R, 14, "okresni_prebor", 91);
    const end = outstandingCommitments(R, 14, "okresni_prebor", 182);

    // Na začátku sezóny visí celý náklad, na konci už jen odměny za umístění.
    expect(start.total).toBe(projectSeasonCost(R, 14, "okresni_prebor", true).total);
    expect(end.total).toBe(717_015 + 71_703);
    expect(half.total).toBeGreaterThan(end.total);
    expect(half.total).toBeLessThan(start.total);
  });

  it("volný zůstatek nepočítá peníze, které se letos ještě rozdají", () => {
    // Pokladna právě dostala celou dotaci a nic z ní zatím neutratila.
    const balance = subsidyFor(14, "okresni_prebor") + 14 * R.entry_fee;
    const free = freeBalance(balance, R, 14, "okresni_prebor", 0);
    expect(free).toBeLessThan(balance);
    expect(free).toBe(balance - outstandingCommitments(R, 14, "okresni_prebor", 0).total);
  });

  it("plná pokladna v půlce sezóny neuživí trvalé zdražení odměn", () => {
    const balance = subsidyFor(14, "okresni_prebor") + 14 * R.entry_fee;
    const greedy = rules({ place_top: 250_000 });

    // Hrubý zůstatek by návrh pustil — a to je právě ta past.
    expect(checkBudget({ rules: greedy, teams: 14, level: "okresni_prebor", balance }).ok).toBe(true);

    // S volným zůstatkem (letošní odměny se teprve vyplatí) neprojde.
    const free = freeBalance(balance, R, 14, "okresni_prebor", 0);
    expect(checkBudget({ rules: greedy, teams: 14, level: "okresni_prebor", balance: free }).ok).toBe(false);
  });

  it("při dostatku peněz se odměny neškrtí", () => {
    const table = Array.from({ length: 14 }, (_, i) => ({ teamId: `t${i}`, pos: i + 1 }));
    const out = scaledRewards(R, table, "okresni_prebor", 1_000_000);
    expect(out.ratio).toBe(1);
    expect(out.total).toBe(717_015);
    expect(out.rewards.get("t0")).toBe(150_000);
  });

  it("krácení nikdy nevyplatí víc, než je v pokladně", () => {
    const table = Array.from({ length: 14 }, (_, i) => ({ teamId: `t${i}`, pos: i + 1 }));
    for (const balance of [0, 1, 12_345, 250_000, 717_014]) {
      const out = scaledRewards(R, table, "okresni_prebor", balance);
      expect(out.total).toBeLessThanOrEqual(balance);
      expect(out.ratio).toBeLessThan(1);
    }
  });

  it("krácení zasáhne všechny stejným poměrem a zachová pořadí", () => {
    const table = Array.from({ length: 14 }, (_, i) => ({ teamId: `t${i}`, pos: i + 1 }));
    const out = scaledRewards(R, table, "okresni_prebor", 358_500);   // zhruba polovina
    expect(out.ratio).toBeCloseTo(0.5, 2);

    const amounts = table.map((t) => out.rewards.get(t.teamId)!);
    for (let i = 1; i < amounts.length; i++) {
      expect(amounts[i]).toBeLessThanOrEqual(amounts[i - 1]);   // první místo pořád bere nejvíc
    }
    // Zaokrouhluje se dolů na stovky, takže o pár desetikorun níž než přesná polovina.
    expect(amounts[0]).toBeGreaterThan(74_000);
    expect(amounts[0]).toBeLessThanOrEqual(75_000);
    expect(amounts[0] % 100).toBe(0);
  });

  it("prázdná pokladna nevyplatí nic, ale nespadne", () => {
    const table = [{ teamId: "a", pos: 1 }, { teamId: "b", pos: 2 }];
    const out = scaledRewards(R, table, "okresni_prebor", -50_000);
    expect(out.total).toBe(0);
    expect(out.rewards.get("a")).toBe(0);
  });

  it("krácení odměn je poměrné a nikdy záporné", () => {
    expect(payoutRatio(1000, 1000)).toBe(1);
    expect(payoutRatio(2000, 1000)).toBe(1);
    expect(payoutRatio(500, 1000)).toBe(0.5);
    expect(payoutRatio(-100, 1000)).toBe(0);
    expect(payoutRatio(0, 0)).toBe(1);
  });
});

describe("odměny U21", () => {
  /** Prachatice si odhlasovaly strmější rozdělení, Praha hraje podle výchozího. */
  const prachatice = rules({ place_decay: 0.7 });
  const places = (r: CompetitionRules, level: string) => [1, 2, 3, 14].map((pos) => u21PlacementReward(r, pos, level));

  it("klub bere desetinu dospělé odměny za stejné místo", () => {
    expect(places(prachatice, "okresni_prebor")).toEqual([15_000, 10_500, 7_350, 600]);
    expect(places(prachatice, "okresni_soutez")).toEqual([12_750, 8_925, 6_248, 510]);
    expect(places(prachatice, "iv_trida")).toEqual([10_500, 7_350, 5_145, 420]);
    expect(places(R, "okresni_prebor")).toEqual([15_000, 12_000, 9_600, 825]);
  });

  it("součet za celou tabulku je součet toho, co se opravdu vyplatí", () => {
    expect(u21PlacementSum(prachatice, 14, "okresni_prebor")).toBe(50_988);
    expect(u21PlacementSum(prachatice, 14, "okresni_soutez")).toBe(43_340);
    expect(u21PlacementSum(prachatice, 14, "iv_trida")).toBe(35_692);
    expect(u21PlacementSum(R, 14, "okresni_prebor")).toBe(71_703);
  });

  it("vyšší podíl zvedne odměny, nula je vypne", () => {
    expect(u21PlacementReward(rules({ u21_reward_pct: 25 }), 1, "okresni_prebor")).toBe(37_500);
    expect(u21PlacementSum(rules({ u21_reward_pct: 0 }), 14, "okresni_prebor")).toBe(0);
  });

  it("základních 10 % platí svaz: dotace stoupne a nová pokladna s výchozím sazebníkem vyjde na všech úrovních", () => {
    const adultOnly = Math.round(1.03 * (717_015 + 81_900 + 209_300 - 14 * R.entry_fee));
    expect(subsidyFor(14, "okresni_prebor") - adultOnly).toBe(73_855);
    for (const level of ["okresni_prebor", "okresni_soutez", "iv_trida"]) for (const teams of [10, 14, 16, 18]) {
      const fresh = subsidyFor(teams, level) + teams * R.entry_fee;
      const check = checkBudget({ rules: R, teams, level, balance: freeBalance(fresh, R, teams, level, 0) });
      expect(check.ok, `${level}, ${teams} klubů`).toBe(true);
    }
  });

  it("co je nad 10 %, zaplatí soutěž ze svého", () => {
    const cost = (pct: number) => checkBudget({ rules: rules({ u21_reward_pct: pct }), teams: 14, level: "okresni_prebor", balance: 0 });
    expect(cost(20).income).toBe(cost(10).income);
    // Každé místo se zaokrouhluje zvlášť, proto to není přesně dvojnásobek (143 402 a 71 703).
    expect(cost(10).projected - cost(20).projected).toBe(71_699);
  });

  it("dokud se nevyplatí, jsou odměny U21 i prémie za minuty závazek rozehrané sezóny", () => {
    const withPot = rules({ u21_minutes_pot: 30_000 });
    const end = outstandingCommitments(withPot, 14, "okresni_prebor", 182);
    expect(end).toMatchObject({ u21Placement: 71_703, u21Minutes: 30_000, total: 717_015 + 71_703 + 30_000 });
    expect(projectSeasonCost(withPot, 14, "okresni_prebor").total - projectSeasonCost(R, 14, "okresni_prebor").total).toBe(30_000);
  });

  it("samospráva zapnutá uprostřed sezóny dostane na odměny U21 celou částku", () => {
    const { subsidy } = enableCost(14, "okresni_prebor", 182);
    expect(subsidy).toBe(Math.round(1.03 * (717_015 + 71_703)));
  });
});

import { hasMajority } from "./meeting";

describe("většina při hlasování", () => {
  it("prostá většina potřebuje ostře víc hlasů pro", () => {
    expect(hasMajority(5, 4, 0.5)).toBe(true);
    expect(hasMajority(4, 4, 0.5)).toBe(false);   // rovnost neprojde
    expect(hasMajority(4, 5, 0.5)).toBe(false);
    expect(hasMajority(0, 0, 0.5)).toBe(false);
  });

  it("kvalifikovaná většina projde přesně na dvou třetinách", () => {
    const q = 2 / 3;
    expect(hasMajority(8, 4, q)).toBe(true);      // přesně 2/3
    expect(hasMajority(7, 4, q)).toBe(false);
    expect(hasMajority(9, 4, q)).toBe(true);
    expect(hasMajority(2, 1, q)).toBe(true);
    expect(hasMajority(3, 2, q)).toBe(false);
  });

  it("zdržel se do většiny nevstupuje", () => {
    // 3 pro, 2 proti, 9 se zdrželo → prostá většina projde
    expect(hasMajority(3, 2, 0.5)).toBe(true);
  });
});
