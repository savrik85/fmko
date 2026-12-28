import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MATCH_CRONS, RECOVERY_CRONS, ROUND_WATCH_CRON, U21_MATCH_HOUR_PRAGUE, isRoundRecoveryTickNow, matchTickScope, pragueHour, pragueKickoffIso, u21KickoffAfter, u21KickoffAt,
} from "./match-tick-schedule";

describe("pragueHour — hodina v Praze z okamžiku v UTC", () => {
  it("v létě (SELČ) je 16:00 UTC v Praze 18 hodin", () => {
    expect(pragueHour(new Date("2026-10-12T16:00:00Z"))).toBe(18);
  });

  it("po změně času (SEČ, od 25. 10. 2026) je 16:00 UTC v Praze 17 hodin a 17:00 UTC 18 hodin", () => {
    expect(pragueHour(new Date("2026-10-26T16:00:00Z"))).toBe(17);
    expect(pragueHour(new Date("2026-10-26T17:00:00Z"))).toBe(18);
  });
});

describe("matchTickScope: U21 se hraje v 17:00, áčka v 18:00 pražského času", () => {
  it("v zimě hraje U21 cron v 16:xx UTC, v létě v 15:xx UTC", () => {
    expect(matchTickScope("0 16 * * *", 17)).toBe("u21");
    expect(matchTickScope("5 16 * * *", 17)).toBe("u21");
    expect(matchTickScope("0 15 * * *", 17)).toBe("u21");
    expect(matchTickScope("5 15 * * *", 17)).toBe("u21");
  });

  it("áčka hraje v zimě cron v 17:xx UTC, v létě v 16:xx UTC", () => {
    expect(matchTickScope("0 17 * * *", 18)).toBe("all");
    expect(matchTickScope("5 17 * * *", 18)).toBe("all");
    expect(matchTickScope("0 16 * * *", 18)).toBe("all");
    expect(matchTickScope("5 16 * * *", 18)).toBe("all");
  });

  it("cron, který padne mimo 17. a 18. hodinu, nehraje nic", () => {
    expect(matchTickScope("0 15 * * *", 16)).toBeNull();
    expect(matchTickScope("0 17 * * *", 19)).toBeNull();
    expect(matchTickScope("5 17 * * *", 19)).toBeNull();
  });

  it("ruční spuštění (bez cronu) hraje vždy všechno", () => {
    expect(matchTickScope(undefined, 9)).toBe("all");
    expect(matchTickScope("", 9)).toBe("all");
  });

  it("jiné crony zápasy nehrají", () => {
    expect(matchTickScope("0 3 * * *", 18)).toBeNull();
    expect(matchTickScope("20 16 * * *", 18)).toBeNull();
    expect(matchTickScope("15 * * * *", 17)).toBeNull();
  });

  it("když pražská hodina není známá, jede se postaru v 16:xx UTC a hraje se všechno", () => {
    expect(matchTickScope("0 16 * * *", null)).toBe("all");
    expect(matchTickScope("5 16 * * *", null)).toBe("all");
    expect(matchTickScope("0 15 * * *", null)).toBeNull();
    expect(matchTickScope("0 17 * * *", null)).toBeNull();
  });

  // Přechod na zimní čas 25. 10. 2026 a 31. 10. 2027, na letní 28. 3. 2027.
  it.each([
    "2026-10-24", "2026-10-25", "2026-10-26", "2027-03-27", "2027-03-28", "2027-03-29", "2027-10-30", "2027-10-31", "2027-11-01",
  ])("%s: jednou U21 a o hodinu později áčka", (day) => {
    const ticks = MATCH_CRONS.filter((cron) => cron.startsWith("0 ")).map((cron) => {
      const at = new Date(`${day}T${cron.split(" ")[1].padStart(2, "0")}:00:00Z`);
      return { hour: pragueHour(at), scope: matchTickScope(cron, pragueHour(at)) };
    }).filter((tick) => tick.scope !== null);
    expect(ticks).toEqual([{ hour: 17, scope: "u21" }, { hour: 18, scope: "all" }]);
  });
});

describe("isRoundRecoveryTickNow: dohrání zaseklých kol dvacet minut po výkopu U21 i áček", () => {
  it("v 17:20 a v 18:20 pražského času, v létě i v zimě", () => {
    expect(isRoundRecoveryTickNow("20 15 * * *", 17)).toBe(true);
    expect(isRoundRecoveryTickNow("20 16 * * *", 18)).toBe(true);
    expect(isRoundRecoveryTickNow("20 16 * * *", 17)).toBe(true);
    expect(isRoundRecoveryTickNow("20 17 * * *", 18)).toBe(true);
  });

  it("jindy ne", () => {
    expect(isRoundRecoveryTickNow("20 15 * * *", 16)).toBe(false);
    expect(isRoundRecoveryTickNow("20 17 * * *", 19)).toBe(false);
  });

  it("bez známé hodiny jede postaru jen 16:20 UTC", () => {
    expect(isRoundRecoveryTickNow("20 16 * * *", null)).toBe(true);
    expect(isRoundRecoveryTickNow("20 15 * * *", null)).toBe(false);
    expect(isRoundRecoveryTickNow("20 17 * * *", null)).toBe(false);
  });

  it("zápasové crony dohrání nespouští", () => {
    expect(isRoundRecoveryTickNow("0 16 * * *", 18)).toBe(false);
  });
});

describe("plán úloh ve wrangler.toml", () => {
  /** Seznamy cronů produkce a testu, bez komentářů (v nich jsou taky uvozovky). */
  const cronLists = [...readFileSync(new URL("../../wrangler.toml", import.meta.url), "utf8").replace(/#[^\n]*/g, "")
    .matchAll(/^crons = \[([^\]]*)\]/gm)].map((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));

  it("produkce i test mají každý zápasový, záchranný a hlídací cron", () => {
    expect(cronLists).toHaveLength(2);
    for (const list of cronLists) expect(list).toEqual(expect.arrayContaining([...MATCH_CRONS, ...RECOVERY_CRONS, ROUND_WATCH_CRON]));
  });

  it("hlídač kola jede už po výkopu U21, v létě i v zimě", () => {
    const [from, to] = ROUND_WATCH_CRON.split(" ")[1].split("-").map(Number);
    for (const day of ["2027-01-15", "2027-07-15"]) {
      const kickoff = new Date(pragueKickoffIso(day, U21_MATCH_HOUR_PRAGUE)).getUTCHours();
      expect(kickoff).toBeGreaterThanOrEqual(from);
      expect(kickoff + 3).toBeLessThanOrEqual(to);
    }
  });
});

describe("u21KickoffAt: kolo U21 začíná v 17:00 pražského času", () => {
  it("v zimě 16:00 UTC, v létě 15:00 UTC, den zůstává", () => {
    expect(u21KickoffAt(new Date("2026-11-05T17:00:00.000Z")).toISOString()).toBe("2026-11-05T16:00:00.000Z");
    expect(u21KickoffAt(new Date("2027-07-13T16:00:00.000Z")).toISOString()).toBe("2027-07-13T15:00:00.000Z");
  });

  it("po kole áčka je to vždycky další den, i přes změnu času", () => {
    expect(u21KickoffAfter("2026-11-05T17:00:00.000Z").toISOString()).toBe("2026-11-06T16:00:00.000Z");
    expect(u21KickoffAfter("2026-10-24T16:00:00.000Z").toISOString()).toBe("2026-10-25T16:00:00.000Z");
    expect(u21KickoffAfter("2027-03-27T17:00:00.000Z").toISOString()).toBe("2027-03-28T15:00:00.000Z");
  });
});

describe("pragueKickoffIso — přátelák v 18:00 pražského času", () => {
  it("v zimě 17:00 UTC", () => {
    expect(pragueKickoffIso("2026-11-05")).toBe("2026-11-05T17:00:00.000Z");
  });
  it("v létě 16:00 UTC", () => {
    expect(pragueKickoffIso("2026-07-12")).toBe("2026-07-12T16:00:00.000Z");
  });
  it("nesmysl jako den vrátí dosavadních 16:00 UTC", () => {
    expect(pragueKickoffIso("bez-data")).toBe("bez-dataT16:00:00.000Z");
  });
});

describe("výkop poháru v poledne v Praze", () => {
  it("uložené 16:00 UTC i nové kolo ukáže 12:00 pražského času", async () => {
    const { cupKickoffIso } = await import("./match-tick-schedule");
    expect(cupKickoffIso("2026-11-07T16:00:00.000Z")).toBe("2026-11-07T11:00:00.000Z");
    expect(cupKickoffIso("2026-07-11T16:00:00.000Z")).toBe("2026-07-11T10:00:00.000Z");
    expect(cupKickoffIso(null)).toBeNull();
  });
});
