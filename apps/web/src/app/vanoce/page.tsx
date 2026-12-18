"use client";

/**
 * Vánoční stránka: poděkování za hraní, přání k svátkům a nepovinný dopis Ježíškovi.
 * Sama se otevře jednou (viz (hra)/layout.tsx a lib/christmas.ts). Zavřít jde křížkem,
 * tlačítkem, Escapem i tlačítkem Zpět, bez vyplnění a bez potvrzování.
 */

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CHRISTMAS_WISH_MAX, isChristmasOpen } from "@okresni-masina/shared";
import { AutoGrowTextarea, Button, ErrorBox, IconButton, PageLoading } from "@/components/ui";
import { useTeam } from "@/context/team-context";
import { apiFetch } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { openChristmasCard } from "@/lib/christmas";
import { christmasReturnPath } from "@/lib/christmas-path";
import { ChristmasSky } from "./christmas-sky";

// Pevné mezery, ať na mobilu nezůstává předložka na konci řádku.
const HEADLINE = "Veselé Vánoce a\u00a0šťastný nový rok!";
const THANKS = "Díky, že hraješ Prales. Užij si svátky v\u00a0klidu a\u00a0pohodě. Do nového roku hodně zdraví, v\u00a0kádru málo zraněných a\u00a0v\u00a0tabulce spoustu bodů.";
const GIFT = "24.\u00a0prosince odpoledne si přijď rozbalit drobný dárek.";
const WISH_PROMPT = "Chybí ti v\u00a0Pralesu něco, nebo by mělo něco fungovat jinak? Napiš to a\u00a0Ježíšek zkusí přání splnit.";

export default function ChristmasPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ChristmasCard />
    </Suspense>
  );
}

function ChristmasCard() {
  const router = useRouter();
  const returnPath = christmasReturnPath(useSearchParams().get("zpet"));
  const { teamId, teamName } = useTeam();
  const [text, setText] = useState("");
  const [sentWish, setSentWish] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = useCallback(() => router.replace(returnPath), [router, returnPath]);

  useEffect(() => {
    if (!teamId) return;
    // Po Štědrém dni už stránka neplatí, ani když si na ni někdo schoval odkaz.
    if (!isChristmasOpen(new Date())) { router.replace(returnPath); return; }
    trackEvent("christmas_page_shown");
    openChristmasCard()
      .then((card) => setSentWish(card.wish))
      .catch((e) => console.error("Vánoční stránka: načtení přání selhalo:", e));
  }, [teamId, router, returnPath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  const send = async () => {
    const wish = text.trim();
    if (!wish) return;
    setSending(true);
    setError(null);
    try {
      await apiFetch("/api/me/christmas/wish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: wish }),
      });
      trackEvent("christmas_wish_sent", { length: wish.length });
      setSentWish(wish);
    } catch (e) {
      console.error("Odeslání přání Ježíškovi:", e);
      const status = (e as { status?: number }).status;
      setError(status && status < 500 ? (e as Error).message : "Přání se nepodařilo odeslat, zkus to znovu.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="christmas-page relative min-h-dvh overflow-x-clip">
      <ChristmasSky>
        <h1 className="font-heading font-[800] text-4xl sm:text-5xl leading-none text-balance">
          {HEADLINE}
        </h1>
        <p className="mt-3 text-base sm:text-lg leading-normal text-white/90 text-pretty">
          {THANKS}
        </p>
        <p className="mt-2 text-base sm:text-lg leading-normal font-semibold text-gold-300 text-balance">{GIFT}</p>
      </ChristmasSky>

      <div className="christmas-ground px-4 sm:px-5">
        <section className="christmas-letter relative mx-auto max-w-xl px-5 py-5 sm:px-7 sm:py-6">
          {sentWish === null ? (
            <>
              <h2 className="font-heading font-bold text-2xl leading-tight text-ink">Přání Ježíškovi</h2>
              <p className="mt-1.5 text-base text-ink-light text-pretty">
                {WISH_PROMPT}
              </p>
              <AutoGrowTextarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxRows={10}
                maxLength={CHRISTMAS_WISH_MAX}
                placeholder="Milý Ježíšku, do Pralesu si přeju…"
                aria-label="Přání Ježíškovi"
                className="christmas-lines mt-3 block w-full"
              />
              {teamName && <p className="mt-2 text-right text-base text-ink-light">{teamName}</p>}
              {error && <div className="mt-3"><ErrorBox message={error} /></div>}
              <div className="mt-4 flex flex-col gap-2.5 sm:flex-row-reverse">
                <Button size="md" className="w-full sm:flex-1" onClick={send} disabled={sending || !text.trim()}>
                  {sending ? "Posílám…" : "Poslat Ježíškovi"}
                </Button>
                <Button variant="secondary" size="md" className="w-full sm:flex-1" onClick={close}>Pokračovat do hry</Button>
              </div>
            </>
          ) : (
            <div role="status">
              <h2 className="font-heading font-bold text-2xl leading-tight text-ink">Přání je u Ježíška</h2>
              <p className="mt-1.5 text-base text-ink-light">Přečte si ho a zkusí ho splnit.</p>
              <p className="christmas-lines mt-3 whitespace-pre-wrap break-words">{sentWish}</p>
              {teamName && <p className="mt-2 text-right text-base text-ink-light">{teamName}</p>}
              <Button size="md" className="mt-4 w-full" onClick={close}>Pokračovat do hry</Button>
            </div>
          )}
        </section>
      </div>

      <IconButton label="Zavřít" tone="dark" onClick={close} className="christmas-close">✕</IconButton>
    </div>
  );
}
