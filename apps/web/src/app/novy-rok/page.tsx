"use client";

/**
 * Novoroční přání a poděkování za hraní. Samo se otevře jednou, jen 1. ledna
 * (viz (hra)/layout.tsx a lib/new-year.ts). Vzhled i zavírání jsou stejné jako u vánoční stránky.
 */

import { Suspense, useCallback, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { NEW_YEAR, isNewYearsDay } from "@okresni-masina/shared";
import { Button, IconButton, PageLoading } from "@/components/ui";
import { trackEvent } from "@/lib/analytics";
import { christmasReturnPath } from "@/lib/christmas-path";
import { ChristmasSky } from "../vanoce/christmas-sky";
import { Fireworks } from "./fireworks";

// Pevné mezery, ať na mobilu nezůstává předložka na konci řádku.
const HEADLINE = `Šťastný nový rok\u00a0${NEW_YEAR}!`;
const WISH = "Do nového roku hodně zdraví, štěstí a\u00a0pohody.";
const THANKS = "Díky, že hraješ Prales";
const HOPE = "Doufám, že tě hra bude pořád bavit.";

export default function NewYearPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <NewYearCard />
    </Suspense>
  );
}

function NewYearCard() {
  const router = useRouter();
  const returnPath = christmasReturnPath(useSearchParams().get("zpet"));
  const close = useCallback(() => router.replace(returnPath), [router, returnPath]);

  useEffect(() => {
    // Jiný den přání neplatí, ani když si na něj někdo schoval odkaz.
    if (!isNewYearsDay(new Date())) { router.replace(returnPath); return; }
    trackEvent("new_year_page_shown");
  }, [router, returnPath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  return (
    <div className="christmas-page relative min-h-dvh overflow-x-clip">
      <ChristmasSky>
        <h1 className="font-heading font-[800] text-4xl sm:text-5xl leading-none text-balance">{HEADLINE}</h1>
        <p className="mt-3 text-base sm:text-lg leading-normal text-white/90 text-balance">{WISH}</p>
        <Fireworks />
      </ChristmasSky>

      <div className="christmas-ground px-4 sm:px-5">
        <section className="christmas-letter relative mx-auto max-w-xl px-5 py-5 sm:px-7 sm:py-6 text-center">
          <h2 className="font-heading font-bold text-2xl leading-tight text-ink">{THANKS}</h2>
          <p className="mt-1.5 text-base text-ink-light text-balance">{HOPE}</p>
          <Button size="md" className="mt-4 w-full" onClick={close}>Pokračovat do hry</Button>
        </section>
      </div>

      <IconButton label="Zavřít" tone="dark" onClick={close} className="christmas-close">✕</IconButton>
    </div>
  );
}
