/** Jak dopadá rozptýlené světlo na rovnou zem v průměru ze všech směrů. */
const DIFFUSE_ON_GROUND = 0.41;
/**
 * Síla světla, při které je nezastíněná zem ve vrstvě stínů úplně průhledná. Slabší světlo nechá přes celý
 * areál tmavý závoj (hřiště na mobilu bývalo o třetinu tmavší než na počítači). Čím níž je slunce, tím
 * slaběji na zem svítí, a proto musí být silnější.
 */
export function bakedLightIntensity(sun: [number, number, number], ambient: number): number {
  const sunOnGround = sun[1] / Math.hypot(...sun);
  return 1.26 / ((1 - ambient) * sunOnGround + ambient * DIFFUSE_ON_GROUND);
}
