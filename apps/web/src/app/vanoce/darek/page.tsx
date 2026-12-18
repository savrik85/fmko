"use client";

/**
 * Dárek od Ježíška pro klub. Odkaz chodí SMS na Štědrý den (api christmas/gifts.ts), rozbalit
 * ho jde kdykoli potom. Co v něm je, losuje a pamatuje si databáze: druhé zařízení ukáže totéž.
 */

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, ErrorBox, IconButton, PageLoading } from "@/components/ui";
import { useTeam } from "@/context/team-context";
import { trackEvent } from "@/lib/analytics";
import { fetchChristmasGift, openChristmasGift, type ChristmasGift } from "@/lib/christmas";
import { christmasReturnPath } from "@/lib/christmas-path";
import { ChristmasSky } from "../christmas-sky";
import { GiftBox } from "./gift-box";

/** Jak dlouho se balíček při rozbalování aspoň třese, i když API odpoví hned. */
const UNWRAP_MS = 900;
const DEFAULT_RIBBON = "#B7372B";

type GiftKind = NonNullable<ChristmasGift["content"]>["kind"];

function giftLink(kind: GiftKind, teamId: string): { href: string; label: string } {
  switch (kind) {
    case "equipment": return { href: "/vybaveni", label: "Otevřít vybavení" };
    case "stadium": return { href: "/stadion", label: "Otevřít stadion" };
    case "course": return { href: `/manazer/${teamId}?tab=vzdelani`, label: "Vybrat kurz" };
    case "cash": return { href: "/finance", label: "Otevřít finance" };
  }
}

export default function ChristmasGiftPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ChristmasGiftCard />
    </Suspense>
  );
}

function ChristmasGiftCard() {
  const router = useRouter();
  const returnPath = christmasReturnPath(useSearchParams().get("zpet"));
  const { teamId, teamName, primaryColor, refreshTeam } = useTeam();
  /** undefined = ještě se načítá, null = klub žádný dárek nemá. */
  const [gift, setGift] = useState<ChristmasGift | null | undefined>(undefined);
  const [unwrapping, setUnwrapping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = useCallback(() => router.replace(returnPath), [router, returnPath]);

  const load = useCallback(() => {
    setError(null);
    fetchChristmasGift().then(setGift).catch((e) => {
      console.error("Načtení dárku od Ježíška:", e);
      setError("Dárek se nepodařilo načíst, zkus to znovu.");
    });
  }, []);

  useEffect(() => { if (teamId) load(); }, [teamId, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  const unwrap = async () => {
    if (unwrapping || gift?.opened) return;
    setUnwrapping(true);
    setError(null);
    try {
      const [opened] = await Promise.all([openChristmasGift(), new Promise((resolve) => setTimeout(resolve, UNWRAP_MS))]);
      trackEvent("christmas_gift_opened", { kind: opened.content?.kind });
      setGift(opened);
      // Hotovost z dárku se má hned ukázat i v liště s penězi.
      refreshTeam().catch((e) => console.error("Obnovení klubu po rozbalení dárku:", e));
    } catch (e) {
      console.error("Rozbalení dárku od Ježíška:", e);
      setError("Dárek se nepodařilo rozbalit, zkus to znovu.");
    } finally {
      setUnwrapping(false);
    }
  };

  const content = gift?.content ?? null;
  const link = content && teamId ? giftLink(content.kind, teamId) : null;

  return (
    <div className="christmas-page relative min-h-dvh overflow-x-clip">
      <ChristmasSky>
        <h1 className="font-heading font-[800] text-4xl sm:text-5xl leading-none text-balance">Dárek od Ježíška</h1>
        <p className="mt-3 text-base sm:text-lg leading-normal text-white/90">Veselé Vánoce celému klubu!</p>
      </ChristmasSky>

      <div className="christmas-ground px-4 sm:px-5">
        <section className="relative mx-auto max-w-xl">
          {gift && (
            // Klepnutí na krabici je jen zkratka, ovládat jde všechno tlačítkem níž.
            <div className={`christmas-gift-spot ${gift.opened ? "" : "cursor-pointer"}`} onClick={unwrap}>
              <GiftBox state={gift.opened ? "open" : unwrapping ? "unwrapping" : "wrapped"} ribbon={primaryColor ?? DEFAULT_RIBBON} />
            </div>
          )}

          <div className="christmas-letter px-5 py-5 sm:px-7 sm:py-6 text-center">
            {error && <div className="mb-4 text-left"><ErrorBox message={error} /></div>}

            {gift === undefined && (error
              ? <Button size="md" className="w-full" onClick={load}>Zkusit znovu</Button>
              : <p className="py-6 text-base text-ink-light" role="status">Hledám pod stromečkem…</p>)}

            {gift === null && (
              <>
                <h2 className="font-heading font-bold text-2xl leading-tight text-ink text-balance">Pod stromečkem zatím nic není</h2>
                <p className="mt-1.5 text-base text-ink-light text-pretty">Až Ježíšek dárek pro klub přinese, přijde o něm SMS.</p>
                <Button size="md" className="mt-4 w-full" onClick={close}>Pokračovat do hry</Button>
              </>
            )}

            {gift && !content && (
              <>
                <h2 className="font-heading font-bold text-2xl leading-tight text-ink text-balance">Balíček pro {teamName ?? "tvůj klub"}</h2>
                <p className="mt-1.5 text-base text-ink-light text-pretty">Co v něm je, uvidíš po rozbalení.</p>
                <Button size="lg" className="mt-4 w-full" onClick={unwrap} disabled={unwrapping}>
                  {unwrapping ? "Rozbaluju…" : "Rozbalit dárek"}
                </Button>
                <Button variant="secondary" size="md" className="mt-2.5 w-full" onClick={close}>Nechat na později</Button>
              </>
            )}

            {content && link && (
              <div role="status">
                <p className="text-base text-ink-light">V balíčku je</p>
                <h2 className="mt-0.5 font-heading font-[800] text-3xl leading-tight text-ink text-balance">{content.title}</h2>
                <p className="mt-2 text-base text-ink-light text-pretty">{content.detail}</p>
                {content.effect && <p className="mt-1.5 text-base font-semibold text-pitch-600 text-pretty">{content.effect}</p>}
                <div className="mt-5 flex flex-col gap-2.5 sm:flex-row-reverse">
                  <Link href={link.href} className="btn btn-primary btn-md w-full sm:flex-1">{link.label}</Link>
                  <Button variant="secondary" size="md" className="w-full sm:flex-1" onClick={close}>Pokračovat do hry</Button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      <IconButton label="Zavřít" tone="dark" onClick={close} className="christmas-close">✕</IconButton>
    </div>
  );
}
