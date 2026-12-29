/** Kam která adresa patří: veřejný web, zakládání klubu, nebo samotná hra. */
const PUBLIC_PATHS = ["/", "/vitejte", "/prihlaseni", "/registrace", "/zapomenute-heslo", "/pozvanka", "/klub", "/soukromi", "/podminky"];
const PUBLIC_PREFIXES = ["/registrace/", "/zapomenute-heslo/", "/pozvanka/", "/klub/", "/okres/"];

/** Stránka, na kterou se dostane i nepřihlášený. */
export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.includes(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function isGamePath(pathname: string): boolean {
  return !isPublicPath(pathname) && !pathname.startsWith("/onboarding");
}

/**
 * Kam pustit přihlášeného, který skončil na vstupní stránce. Pozvánka z chatu se otevírá opakovaně
 * a bez toho nabídne hráči s účtem novou registraci. Null = na stránce zůstane.
 */
export function signedInTarget(pathname: string, teamId: string | null): string | null {
  // Vlastní pozvánku si trenér smí prohlédnout, než ji pošle dál.
  if (teamId && pathname === `/pozvanka/${teamId}`) return null;
  // Bez klubu se jde z přihlášení přepnout na jiný účet, odhlášení při zakládání není.
  if (pathname === "/prihlaseni") return teamId ? "/prehled" : null;
  if (pathname === "/registrace" || pathname.startsWith("/pozvanka/")) return teamId ? "/prehled" : "/onboarding";
  return null;
}
