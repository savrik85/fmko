import { describe, expect, it } from "vitest";
import { rowsWithOwn } from "./widget-heights";

const table = Array.from({ length: 14 }, (_, i) => i + 1);
const excerpt = (own: number, count: number) => rowsWithOwn(table, count, (pos) => pos === own);

describe("výřez tabulky s vlastním týmem", () => {
  it("tým nahoře: prostě první řádky", () => {
    expect(excerpt(3, 6)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(excerpt(6, 6)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("tým, který by se nevešel, je vidět i s jedním soupeřem pod sebou", () => {
    expect(excerpt(9, 6)).toEqual([5, 6, 7, 8, 9, 10]);
    expect(excerpt(9, 2)).toEqual([9, 10]);
  });

  it("poslední tým: konec tabulky", () => {
    expect(excerpt(14, 6)).toEqual([9, 10, 11, 12, 13, 14]);
  });

  it("na jediný řádek zbyde vlastní tým", () => {
    expect(excerpt(9, 1)).toEqual([9]);
  });

  it("cizí tabulka a krátká tabulka se berou odshora", () => {
    expect(rowsWithOwn(table, 3, () => false)).toEqual([1, 2, 3]);
    expect(rowsWithOwn([1, 2], 6, (pos) => pos === 2)).toEqual([1, 2]);
  });
});
