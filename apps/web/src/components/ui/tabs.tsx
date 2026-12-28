"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Záložky — jedna komponenta místo dvanácti ručních variant.
 *
 * Co dělá jinak než ty původní:
 *
 * 1. Stav drží v URL (`?tab=`). Systémové tlačítko zpět se tak vrací na
 *    předchozí záložku místo aby zavřelo celou stránku, odkaz na konkrétní
 *    záložku jde poslat a obnovení stránky nehodí člověka zpátky na první tab.
 *
 * 2. Nepoužívá `flex-1`. Původní bary roztahovaly každou položku na stejný
 *    díl šířky, takže šest záložek na 375px displeji vyšlo po 60 px a aktivní
 *    pilulka se ořízla. Tady se položky roztáhnou jen když je místa dost,
 *    jinak se lišta scrolluje do strany.
 *
 * 3. Klávesnice: šipky vlevo/vpravo přepínají, Home/End skáčou na kraj —
 *    tak, jak to čtečky obrazovky u role="tablist" očekávají.
 */

export interface TabItem<T extends string = string> {
  key: T;
  label: string;
  /** Číslo za popiskem — počet položek, nepřečtených apod. */
  count?: number | null;
  icon?: string;
}

/**
 * Stav záložky v URL bez `useSearchParams`.
 *
 * Záměrně přes `history.pushState` a ne přes router: `useSearchParams`
 * vyžaduje na staticky generovaných stránkách obal `<Suspense>` a musel by
 * se dopisovat na všechny stránky se záložkami. Tohle funguje všude stejně
 * a přepnutí je okamžité, bez překreslení celé stránky.
 *
 * Cenou je jeden snímek s výchozí záložkou při otevření odkazu s `?tab=`.
 * Stránky stejně načítají data přes spinner, takže to není vidět.
 */
export function useTabParam<T extends string>(
  keys: readonly T[],
  param = "tab",
  /** Volitelně: klíč v localStorage, pod kterým si stránka pamatuje poslední záložku. */
  storageKey?: string,
): [T, (value: T) => void] {
  const [active, setActive] = useState<T>(keys[0]);
  const klice = keys.join(",");

  useEffect(() => {
    const readFromUrl = (): T | null => {
      const raw = new URLSearchParams(window.location.search).get(param);
      const found = keys.find((k) => k === raw) ?? null;
      setActive(found ?? keys[0]);
      return found;
    };
    const fromUrl = readFromUrl();
    // Bez záložky v adrese vrátit tu, kterou měl hráč otevřenou naposledy.
    // Jen při otevření stránky: krok zpět (popstate) se řídí adresou.
    if (!fromUrl && storageKey) {
      const saved = keys.find((k) => k === readStoredTab(storageKey));
      if (saved && saved !== keys[0]) {
        setActive(saved);
        const url = new URL(window.location.href);
        url.searchParams.set(param, saved);
        window.history.replaceState(window.history.state, "", url);
      }
    }
    window.addEventListener("popstate", readFromUrl);
    return () => window.removeEventListener("popstate", readFromUrl);
    // klice pokrývá obsah pole; `keys` bývá literál a měnil by se každý render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param, klice, storageKey]);

  const select = useCallback(
    (value: T) => {
      setActive(value);
      if (storageKey) writeStoredTab(storageKey, value);
      const url = new URL(window.location.href);
      // Výchozí záložku v adrese nedržíme — URL zůstane čistá.
      if (value === keys[0]) url.searchParams.delete(param);
      else url.searchParams.set(param, value);
      window.history.pushState({}, "", url);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [param, klice, storageKey],
  );

  return [active, select];
}

/** localStorage umí v anonymním okně nebo s blokovanými daty vyhodit výjimku; záložka je jen pohodlí. */
function readStoredTab(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch (e) {
    console.warn("čtení uložené záložky:", e);
    return null;
  }
}

function writeStoredTab(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch (e) {
    console.warn("uložení záložky:", e);
  }
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  className = "",
  ariaLabel = "Záložky",
  layout = "scroll",
  dense = false,
  mobileIcons = true,
}: {
  items: ReadonlyArray<TabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
  ariaLabel?: string;
  /**
   * "scroll" (výchozí): jedna řada, při nedostatku místa se scrolluje do strany.
   * "grid": na mobilu mřížka 2 sloupce, od sm: jedna řada. Pro 3 až 4 záložky s delšími
   * popisky, kde by se na 375px poslední záložka schovala za kraj.
   */
  layout?: "scroll" | "grid";
  /** Užší okraje na mobilu: podzáložky se čtyřmi popisky a odznaky se vejdou do 375 px bez posouvání. */
  dense?: boolean;
  /**
   * false: ikony až od sm:. Na 375 px se pět záložek s ikonami nevejde a poslední je schovaná
   * za okrajem, kde ji nikdo nenajde (Kádr: Postava).
   */
  mobileIcons?: boolean;
}) {
  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = items.findIndex((t) => t.key === value);
    if (i < 0) return;
    let next = i;
    if (e.key === "ArrowRight") next = (i + 1) % items.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else return;
    e.preventDefault();
    onChange(items[next].key);
  };

  const isGrid = layout === "grid";
  const listRef = useRef<HTMLDivElement>(null);
  // Odznak přijde až s daty a záložku rozšíří: poloha aktivní záložky i přechod se pak počítají znovu.
  const counts = items.map((t) => t.count ?? "").join(",");
  // Aktivní záložka za okrajem pruhu (odkaz na ?tab=postava na mobilu) se posune do zobrazení.
  // Jen vodorovně v pruhu, stránka se nehne.
  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !active || isGrid) return;
    // Pruh je relative, takže offsetLeft je poloha v jeho obsahu nezávislá na posunu.
    const left = active.offsetLeft;
    if (left < list.scrollLeft || left + active.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = left - (list.clientWidth - active.offsetWidth) / 2;
    }
  }, [value, isGrid, counts]);

  // Přechod u pravého kraje jen tehdy, když je vpravo ještě kam posouvat. Kreslený napořád
  // překrýval rámeček poslední záložky, i když se všechny vešly (Tým / Soupeř).
  const [moreRight, setMoreRight] = useState(false);
  useEffect(() => {
    const list = listRef.current;
    if (!list || isGrid) return;
    const update = () => setMoreRight(list.scrollWidth - list.clientWidth - list.scrollLeft > 1);
    update();
    list.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(list);
    return () => {
      list.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [isGrid, items.length, counts]);

  const listClass = isGrid
    ? "grid grid-cols-2 gap-1 bg-surface rounded-card p-1 sm:flex"
    : "relative flex gap-1 bg-surface rounded-card p-1 overflow-x-auto no-scrollbar [overscroll-behavior-x:contain]";
  const itemClass = isGrid
    ? "min-w-0 sm:grow sm:basis-auto min-h-11 px-2 sm:px-3.5 rounded-control text-sm font-heading font-bold leading-tight transition-colors"
    : `shrink-0 grow basis-auto whitespace-nowrap min-h-11 ${dense ? "px-1.5" : "px-2.5"} sm:px-3.5 rounded-control text-xs sm:text-sm font-heading font-bold transition-colors`;

  return (
    <div className={`relative ${className}`}>
      <div
        ref={listRef}
        role="tablist"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        /* no-scrollbar: na dotyku je posuvník stejně překryvný a neviditelný,
           na úzkém okně desktopu ale vykresloval šedý pruh přes celou šířku
           pod záložkami. Že je kam scrollovat, říká uříznutý poslední popisek
           a přechod u pravého kraje. */
        className={listClass}
      >
      {items.map((t) => {
        const isActive = t.key === value;
        return (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(t.key)}
            className={`${itemClass} ${
              // Vzhled B jako volby (ChoiceGroup): světle zelená se zeleným rámečkem.
              isActive ? "bg-pitch-50 text-pitch-600 shadow-[inset_0_0_0_2px_var(--color-pitch-500)]" : "text-muted hover:text-ink"
            }`}
          >
            {t.icon && <span aria-hidden="true" className={mobileIcons ? "mr-1" : "hidden sm:inline mr-1"}>{t.icon}</span>}
            {t.label}
            {t.count != null && (
              // Odznak, ne šedé číslo vedle popisku — jinak si ho nikdo nevšimne.
              <span
                className={`${dense ? "ml-1" : "ml-1.5"} inline-flex items-center justify-center min-w-5 px-1.5 py-0.5 rounded-full tabular-nums text-xs font-bold align-middle ${
                  isActive ? "bg-pitch-500 text-white" : "bg-card-red text-white"
                }`}
              >
                {t.count > 99 ? "99+" : t.count}
              </span>
            )}
          </button>
        );
      })}
      </div>
      {!isGrid && moreRight && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-1 right-1 w-6 rounded-r-card bg-gradient-to-l from-surface to-transparent"
        />
      )}
    </div>
  );
}
