import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isGamePath } from "./game-path";

/** Část Navigation API, kterou potřebujeme. Starší Safari ji nemá, proto záložní stopa níž. */
interface NavigationHistory {
  currentEntry: { index: number } | null;
  entries(): Array<{ url: string | null }>;
}

/** Stránky hry, jak šly v tomhle okně za sebou. Poslední je ta otevřená. */
let trail: string[] = [];
let movedInHistory = false;

/** Když se neví, kde v historii hráč je, stopa se zkrátí: šipka pak vede na Domů, ne ven ze hry. */
export function nextTrail(previous: string[], pathname: string, viaHistory: boolean): string[] {
  if (previous[previous.length - 1] === pathname) return previous;
  if (!viaHistory) return [...previous, pathname];
  const index = previous.lastIndexOf(pathname);
  return index >= 0 ? previous.slice(0, index + 1) : [pathname];
}

/** Je předchozí záznam v historii prohlížeče stránka hry? */
export function previousIsGame(navigation: NavigationHistory | undefined, pages: string[]): boolean {
  if (!navigation?.currentEntry) return pages.length > 1;
  const url = navigation.entries()[navigation.currentEntry.index - 1]?.url;
  return Boolean(url) && isGamePath(new URL(url as string).pathname);
}

/** Zapisuje průchod hrou. Patří do obalu hry, při odchodu z ní se stopa zahodí. */
export function useGameTrail(): void {
  const pathname = usePathname();
  useEffect(() => {
    const onPopState = () => { movedInHistory = true; };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      trail = [];
      movedInHistory = false;
    };
  }, []);
  useEffect(() => {
    trail = nextTrail(trail, pathname, movedInHistory);
    movedInHistory = false;
  }, [pathname]);
}

/** Tlačítko Zpět uvnitř hry. Nikdy nevede ven, na začátku historie končí na zadané stránce. */
export function useGameBack(fallback = "/prehled"): () => void {
  const router = useRouter();
  return () => {
    const { navigation } = window as Window & { navigation?: NavigationHistory };
    if (previousIsGame(navigation, trail)) router.back();
    else router.replace(fallback);
  };
}
