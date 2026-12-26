import { describe, expect, it } from "vitest";
import { createRng } from "../generators/rng";
import { seatTables } from "./seating";

const clubs = (n: number) => Array.from({ length: n }, (_, i) => `t${i + 1}`);
const pair = (teamA: string, teamB: string, respect: number, heat: number, brothers = false) => ({ teamA, teamB, respect, heat, brothers });

describe("rozsazení ke stolům", () => {
  it("každý sedí právě jednou a u stolu jsou 3 až 5 klubů; málo klubů má jeden stůl", () => {
    for (let n = 1; n <= 40; n++) {
      const tables = seatTables(clubs(n), [], createRng(n));
      expect(tables.flat().sort()).toEqual(clubs(n).sort());
      if (n < 3) expect(tables).toHaveLength(1);
      else for (const table of tables) expect(table.length >= 3 && table.length <= 5, `${n}: ${tables.map((t) => t.length)}`).toBe(true);
    }
    expect(seatTables([], [], createRng(1))).toEqual([]);
    expect(seatTables(clubs(7), [], createRng(1)).map((t) => t.length).sort()).toEqual([3, 4]);
  });

  it("rivalové, spojenci a bratři sedí spolu", () => {
    const pairs = [pair("t1", "t9", 0, 80), pair("t2", "t10", 70, 5), pair("t3", "t11", 0, 10, true), pair("t4", "t5", 5, 10)];
    for (let seed = 1; seed <= 20; seed++) {
      const tables = seatTables(clubs(12), pairs, createRng(seed));
      const together = (a: string, b: string) => tables.some((t) => t.includes(a) && t.includes(b));
      expect([together("t1", "t9"), together("t2", "t10"), together("t3", "t11")], `seed ${seed}`).toEqual([true, true, true]);
    }
  });

  it("bez vztahů sedí pokaždé někdo jiný", () => {
    expect(seatTables(clubs(12), [], createRng(1))).not.toEqual(seatTables(clubs(12), [], createRng(2)));
  });
});
