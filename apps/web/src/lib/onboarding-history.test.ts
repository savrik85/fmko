import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pushStep, replaceStep, seedSteps, stepInHistory } from "./onboarding-history";

let entries: unknown[];
let index: number;

beforeEach(() => {
  entries = ["pozvánka", { __NA: true }];
  index = 1;
  vi.stubGlobal("window", { history: {
    get state() { return entries[index]; },
    pushState(state: unknown) { entries = [...entries.slice(0, index + 1), state]; index++; },
    replaceState(state: unknown) { entries[index] = state; },
  } });
});
afterEach(() => vi.unstubAllGlobals());

const steps = () => entries.slice(1).map((entry) => (entry as { onboardingStep?: number }).onboardingStep);

describe("kroky zakládání klubu v historii", () => {
  it("každý krok má vlastní záznam", () => {
    seedSteps(1); pushStep(2); pushStep(3);
    expect(steps()).toEqual([1, 2, 3]);
    expect(stepInHistory()).toBe(3);
    replaceStep(5);
    expect(steps()).toEqual([1, 2, 5]);
  });

  it("rozdělané zakládání doplní předchozí kroky jen jednou", () => {
    seedSteps(3); seedSteps(3);
    expect(steps()).toEqual([1, 2, 3]);
  });

  it("cizí záznam krok nemá", () => {
    expect(stepInHistory()).toBeNull();
    index = 0;
    expect(stepInHistory()).toBeNull();
  });
});
