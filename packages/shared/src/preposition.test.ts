import { describe, expect, it } from "vitest";
import { fromPreposition } from "./preposition";

describe("fromPreposition", () => {
  it("dá „ze“ před číslovky na č, š a s", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 10, 14, 21, 45].map(fromPreposition)).toEqual(["z", "z", "z", "ze", "z", "ze", "ze", "z", "ze", "z", "ze"]);
  });
});
