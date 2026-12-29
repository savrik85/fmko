/** Kluk z U21, který si myslí, že už má na áčko: kdo se ozve, proč, jak často a jakými slovy. */
import { describe, expect, it } from "vitest";
import { createRng } from "../generators/rng";
import { simulateAttendance } from "../season/training";
import { FIRST_TEAM_SULK, SULK_TRAINING_REASONS, isSulking, type BenchPlayer } from "./left-out";
import {
  SKIP_TRAINING_LINES, SULK_AFTER_PLEA_REASONS, believesReady, pickHopeful, pleaTexts, sulkTrainingReasons, type Hopeful,
} from "./wants-first-team";

const BAR = { eleventh: 60, bench: 52, best: 70 };
const kid = (over: Partial<Hopeful> = {}): Hopeful => ({ id: "kid", position: "MID", overallRating: 54, temper: 40, discipline: 50, timesAsked: 0, sentDown: false, ...over });
const sub = (lastName: string, overallRating: number, position = "MID"): BenchPlayer => ({ lastName, overallRating, position });
/** Náhoda, která vždycky vyjde. */
const always = { ...createRng(1), random: () => 0 };
const share = (kids: Hopeful[], bench: BenchPlayer[] = []) => {
  const rng = createRng(7);
  return Array.from({ length: 4000 }, () => pickHopeful(kids, bench, BAR, rng)).filter(Boolean).length / 4000;
};

describe("kdo si myslí, že na áčko má", () => {
  it("ten, kdo by obstál na lavičce; horká hlava si věří i o kousek dřív", () => {
    expect(believesReady(kid({ overallRating: 52 }), BAR)).toBe(true);
    expect(believesReady(kid({ overallRating: 51 }), BAR)).toBe(false);
    expect(believesReady(kid({ overallRating: 50, temper: 80 }), BAR)).toBe(true);
    expect(believesReady(kid({ overallRating: 49, temper: 80 }), BAR)).toBe(false);
  });

  it("nikdo takový v U21 není: neozve se nikdo", () => {
    expect(pickHopeful([kid({ overallRating: 40 })], [], BAR, always)).toBeNull();
    expect(pickHopeful([], [], BAR, always)).toBeNull();
  });
});

describe("proč se ozve", () => {
  it("na lavičce áčka seděl na jeho post někdo znatelně slabší: jmenuje ho", () => {
    const picked = pickHopeful([kid()], [sub("Slabý", 45), sub("Silný", 60)], BAR, always);
    expect(picked).toMatchObject({ reason: "weaker_sub", weaker: { lastName: "Slabý" } });
  });

  it("brankář se s hráčem z pole nesrovnává a o bod horší náhradník křivda není", () => {
    expect(pickHopeful([kid()], [sub("Gólman", 30, "GK")], BAR, always)?.reason).toBe("bench");
    expect(pickHopeful([kid()], [sub("Skoro stejný", 53)], BAR, always)?.reason).toBe("bench");
  });

  it("kdo má na základ, neprosí o lavičku, ani když na ní sedí někdo slabší; kdo se ptal už dřív, připomene to", () => {
    expect(pickHopeful([kid({ overallRating: 61 })], [], BAR, always)?.reason).toBe("starter");
    expect(pickHopeful([kid({ overallRating: 61 })], [sub("Slabý", 45)], BAR, always)?.reason).toBe("starter");
    expect(pickHopeful([kid({ timesAsked: 1 })], [sub("Slabý", 45)], BAR, always)?.reason).toBe("again");
  });

  it("koho trenér poslal z áčka dolů, ten se chce vrátit, ne si o šanci teprve říkat", () => {
    const former = kid({ overallRating: 61, sentDown: true });
    expect(pickHopeful([former], [sub("Slabý", 45)], BAR, always)?.reason).toBe("sent_down");
    expect(pickHopeful([{ ...former, timesAsked: 1 }], [], BAR, always)?.reason).toBe("again");
  });

  it("ozve se ten s největším důvodem, ne první v seznamu", () => {
    const kids = [kid({ id: "calm", overallRating: 53 }), kid({ id: "best", overallRating: 63 }), kid({ id: "weak", overallRating: 40 })];
    expect(pickHopeful(kids, [], BAR, always)?.player.id).toBe("best");
  });
});

describe("jen někdy", () => {
  it("kliďas zřídka, horká hlava přeskočená slabším častěji, nikdy po každém zápase", () => {
    const calm = share([kid({ discipline: 90 })]);
    const usual = share([kid()]);
    const hot = share([kid({ overallRating: 61, temper: 80, timesAsked: 2 })], [sub("Slabý", 45)]);
    expect(calm).toBeLessThan(usual);
    expect(usual).toBeGreaterThan(0.2);
    expect(usual).toBeLessThan(0.3);
    expect(hot).toBeGreaterThan(0.5);
    expect(hot).toBeLessThan(0.75);
  });
});

describe("co napíše", () => {
  const pools = {
    weaker_sub: pleaTexts("weaker_sub", "Slabý"), starter: pleaTexts("starter"), bench: pleaTexts("bench"),
    sent_down: pleaTexts("sent_down"), again: pleaTexts("again"),
  };

  it("ke každému důvodu má osm různých vět, bez čísel a pomlček", () => {
    for (const [reason, texts] of Object.entries(pools)) {
      expect(new Set(texts).size, reason).toBeGreaterThanOrEqual(8);
      for (const text of texts) expect(text.replaceAll("U21", ""), reason).not.toMatch(/\d|[–—]/);
    }
  });

  it("slabšího náhradníka jmenuje v každé větě", () => {
    for (const text of pools.weaker_sub) expect(text).toContain("Slabý");
  });

  it("kdo začne trucovat, řekne, že s dorostem trénovat nebude", () => {
    expect(new Set(SKIP_TRAINING_LINES).size).toBeGreaterThanOrEqual(8);
    for (const line of SKIP_TRAINING_LINES) expect(line).toMatch(/dorost/);
    for (const line of SKIP_TRAINING_LINES) expect(line).toMatch(/tr[ée]n/i);
  });

  it("každá zpráva je o áčku, ne o něčem jiném", () => {
    for (const text of Object.values(pools).flat()) expect(text).toMatch(/áčk|chlap|U21|dorost/);
  });
});

describe("truc na trénincích U21", () => {
  it("vymlouvá se na áčko, ne na nominaci", () => {
    expect(sulkTrainingReasons(FIRST_TEAM_SULK)).toBe(SULK_AFTER_PLEA_REASONS);
    expect(sulkTrainingReasons("streak")).toBe(SULK_TRAINING_REASONS);
    expect(sulkTrainingReasons(undefined)).toBe(SULK_TRAINING_REASONS);

    const sulking = { discipline: 90, age: 18, alcohol: 5, morale: 60, isCelebrity: false, leftOutSulk: true, sulkReason: FIRST_TEAM_SULK };
    const attendance = simulateAttendance(createRng(42), Array.from({ length: 200 }, () => ({ ...sulking })) as never[], "balanced");
    const missed = attendance.filter((d) => !d.attended);
    expect(missed.length).toBeGreaterThan(130);
    for (const d of missed) expect(SULK_AFTER_PLEA_REASONS).toContain(d.reason);
  });

  it("po povýšení do áčka truc neplatí, patřil k U21", () => {
    const sulk = { since: "2026-12-29", until: "2027-01-05", matchId: "m1", teamId: "u21", reason: FIRST_TEAM_SULK };
    expect(isSulking(sulk, "2026-12-30", "u21")).toBe(true);
    expect(isSulking(sulk, "2026-12-30", "club")).toBe(false);
  });
});
