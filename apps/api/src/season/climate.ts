/** Teplá a studená část roku podle teploty dne (season-weather.ts), ať texty nemají vlastní kalendář. */
export type Climate = "warm" | "cold";

const WARM_FROM = 14;
const COLD_TO = 6;

/** Sedí text vázaný na část roku do dne s touhle teplotou? Bez známé teploty nesedí nikdy. */
export function climateFits(climate: Climate | undefined, temperature: number | undefined): boolean {
  if (!climate) return true;
  if (temperature === undefined) return false;
  return climate === "warm" ? temperature >= WARM_FROM : temperature <= COLD_TO;
}
