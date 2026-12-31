"use client";

/**
 * Novoroční přání a poděkování za hraní. Samo se otevře jednou, jen 1. ledna
 * (viz (hra)/layout.tsx a lib/new-year.ts). Klepnutí do nebe odpálí rachejtli. Zavírá se stejně jako vánoční stránka.
 */

import { Suspense, useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { NEW_YEAR, isNewYearsDay } from "@okresni-masina/shared";
import { Button, IconButton, PageLoading } from "@/components/ui";
import { useTeam } from "@/context/team-context";
import { trackEvent } from "@/lib/analytics";
import { christmasReturnPath } from "@/lib/christmas-path";
import { startFireworks, type Fireworks } from "./fireworks";
import { NewYearScene } from "./new-year-scene";

const HEADLINE = "Šťastný nový rok";
// Pevné mezery, ať na mobilu nezůstává předložka na konci řádku.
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
  const { teamName, primaryColor, secondaryColor, isLoading } = useTeam();
  const shirt = primaryColor ?? "#2D5F2D";
  const trim = secondaryColor ?? "#FFFFFF";
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const yearRef = useRef<HTMLDivElement>(null);
  const fireworks = useRef<Fireworks | null>(null);
  const [still, setStill] = useState(false);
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

  useEffect(() => {
    if (isLoading) return;
    let cancelled = false;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setStill(reduced);
    // Letopočet se skládá podle písma nadpisů, proto až po jeho načtení.
    document.fonts.ready
      .then(() => {
        if (cancelled || !canvasRef.current || !yearRef.current) return;
        fireworks.current = startFireworks({
          canvas: canvasRef.current, yearBox: yearRef.current, year: NEW_YEAR, clubColors: [shirt, trim], still: reduced,
        });
      })
      .catch((e) => console.error("Novoroční ohňostroj:", e));
    return () => { cancelled = true; fireworks.current?.stop(); fireworks.current = null; };
  }, [isLoading, shirt, trim]);

  const launchAt = (e: PointerEvent<HTMLDivElement>) => {
    const sky = e.currentTarget.getBoundingClientRect();
    fireworks.current?.launch({ x: e.clientX - sky.left, y: e.clientY - sky.top });
  };
  const launchSalvo = () => { for (let i = 0; i < 4; i++) fireworks.current?.launch(); };

  return (
    <div className="christmas-page relative flex min-h-dvh flex-col overflow-x-clip">
      <div className="christmas-sky relative flex flex-1 flex-col overflow-hidden text-white" onPointerDown={launchAt}>
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
        <div className="pointer-events-none relative mx-auto w-full max-w-4xl px-5 pt-9 text-center select-none new-year-text">
          <h1 className="font-heading font-[800] text-4xl sm:text-6xl leading-none text-balance">
            {HEADLINE}<span className="sr-only"> {NEW_YEAR}!</span>
          </h1>
          <div ref={yearRef} className="new-year-digits font-heading" aria-hidden="true" />
          <p className="text-base sm:text-xl leading-normal text-balance">{WISH}</p>
        </div>
        <div className="min-h-4 flex-1" />
        <NewYearScene teamName={teamName} shirt={shirt} trim={trim} />
      </div>

      <div className="christmas-ground px-4 sm:px-5">
        <section className="christmas-letter relative mx-auto max-w-xl px-5 py-4 text-center">
          <h2 className="font-heading font-bold text-2xl leading-tight text-ink">{THANKS}</h2>
          <p className="mt-1.5 text-base text-ink-light text-balance">{HOPE}</p>
          <div className="mt-3 flex flex-row-reverse gap-2.5">
            <Button size="md" className="flex-1" onClick={close}>Pokračovat do hry</Button>
            {!still && <Button variant="secondary" size="md" className="flex-1" onClick={launchSalvo}>Odpálit rachejtle</Button>}
          </div>
        </section>
      </div>

      <IconButton label="Zavřít" tone="dark" onClick={close} className="christmas-close">✕</IconButton>
    </div>
  );
}
