/**
 * Zimní kabát rozhraní: v prosinci, lednu a únoru (podle kalendáře v Praze) se béžový
 * papír a teplé šedé přebarví do chladna a přibude výzdoba (components/dashboard/winter-decor.tsx).
 * Barvy samy jsou v globals.css pod `html[data-season="winter"]`, tady se jen rozhoduje,
 * kdy atribut nasadit.
 * Vypnutí patří účtu (lib/ui-prefs.ts, /api/me/ui-prefs). Prohlížeč si poslední známou
 * hodnotu drží v localStorage, ať se barvy nasadí hned a nečeká se na odpověď API.
 */

const PREF_KEY = "winterTheme";
/** Událost na `window` po každém nasazení nebo sundání zimního vzhledu. */
export const WINTER_THEME_EVENT = "winter-theme-change";

/** Je v Praze zima (prosinec až únor)? */
export function isWinterSeason(now: Date): boolean {
  const month = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Prague", month: "numeric" }).format(now));
  return month === 12 || month <= 2;
}

/** Má hráč zimní kabát v tomhle prohlížeči zapnutý? Výchozí je zapnuto. */
export function winterThemeEnabled(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== "off";
  } catch (e) {
    console.warn("Předvolbu zimního vzhledu se nepodařilo přečíst z prohlížeče:", e);
    return true;
  }
}

/** Nasadí nebo sundá zimní barvy podle data a předvolby. */
export function applyWinterTheme(): void {
  const root = document.documentElement;
  if (isWinterSeason(new Date()) && winterThemeEnabled()) root.dataset.season = "winter";
  else delete root.dataset.season;
  window.dispatchEvent(new Event(WINTER_THEME_EVENT));
}

export function setWinterThemeEnabled(enabled: boolean): void {
  try {
    if (enabled) localStorage.removeItem(PREF_KEY);
    else localStorage.setItem(PREF_KEY, "off");
  } catch (e) {
    console.warn("Předvolbu zimního vzhledu se nepodařilo uložit do prohlížeče:", e);
  }
  applyWinterTheme();
}

/**
 * Totéž co `applyWinterTheme`, ale jako text do <head>: spustí se před prvním
 * vykreslením, takže stránka neproblikne béžovou. Musí zůstat soběstačný (žádné importy).
 */
export const WINTER_THEME_BOOT_SCRIPT = `(function(){try{var m=Number(new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Prague",month:"numeric"}).format(new Date()));var off=false;try{off=localStorage.getItem("${PREF_KEY}")==="off"}catch(e){}if((m===12||m<=2)&&!off)document.documentElement.dataset.season="winter"}catch(e){console.warn("Zimní vzhled se nepodařilo nasadit:",e)}})();`;
