import { describe, expect, it } from "vitest";
import { bakedLightIntensity } from "./baked-light";

describe("světlo pro spočítané stíny na mobilu", () => {
  it("nízké slunce potřebuje silnější světlo, jinak by areál zůstal pod závojem", () => {
    const noon = bakedLightIntensity([30, 50, 20], 0.3);
    const dusk = bakedLightIntensity([50, 14, -35], 0.3);
    expect(noon).toBeGreaterThan(1.67);
    expect(dusk).toBeGreaterThan(noon * 2);
  });
});
