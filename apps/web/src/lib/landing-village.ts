/** Obec vybraná na úvodní mapě. Přečká registraci, ať ji nový hráč nemusí hledat podruhé. */
const KEY = "landing_village";

export interface LandingVillageChoice { district: string; name: string }

export function rememberLandingVillage(choice: LandingVillageChoice): void {
  sessionStorage.setItem(KEY, JSON.stringify(choice));
}

/** Vrátí vybranou obec a zapomene ji: při návratu na výběr obce už hráč vybírá sám. */
export function takeLandingVillage(): LandingVillageChoice | null {
  const saved = sessionStorage.getItem(KEY);
  if (!saved) return null;
  sessionStorage.removeItem(KEY);
  try {
    return JSON.parse(saved) as LandingVillageChoice;
  } catch (e) {
    console.warn("Obec z úvodní mapy nejde přečíst:", e);
    return null;
  }
}
