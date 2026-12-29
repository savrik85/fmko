"use client";

/**
 * Lišta se souhlasem s měřením. Ukazuje se jen přihlášenému s novým účtem, který ještě nevolil.
 * Kdo už účet měl, ji vidět nesmí. Obě tlačítka jsou stejná, odmítnout musí jít stejně snadno.
 */

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";
import { useTeam } from "@/context/team-context";
import { consentStatus, subscribeConsent, type AnalyticsChoice, type ConsentStatus } from "@/lib/analytics-consent";
import { chooseAnalytics } from "@/lib/analytics-consent-account";

export function useConsentStatus(): ConsentStatus {
  return useSyncExternalStore<ConsentStatus>(subscribeConsent, consentStatus, () => "unknown");
}

export function AnalyticsConsentBar() {
  const { userId } = useTeam();
  const status = useConsentStatus();
  if (!userId || status !== "ask") return null;
  const account = userId;

  function choose(choice: AnalyticsChoice) {
    chooseAnalytics(choice, account)
      .catch((e) => console.warn("Volbu měření se nepodařilo uložit do účtu, zkusí se při dalším načtení:", e));
  }

  return (
    <section aria-label="Souhlas s měřením"
      className="fixed inset-x-3 bottom-[calc(var(--bottom-nav-h,env(safe-area-inset-bottom,0px))+0.75rem)] z-[var(--z-nav)] mx-auto max-w-[560px] rounded-soft border border-line bg-paper p-4 text-ink shadow-[var(--shadow-modal)]">
      <h2 className="font-heading font-bold text-lg">Smí Prales měřit, jak hraješ?</h2>
      <p className="mt-1 text-sm">
        Pomáhá to hledat chyby a zlepšovat hru. Ukládá se, které stránky otevřeš, na co klikneš, a záznam obrazovky
        i s textem, který napíšeš. Hesla ne. Hrát jde i bez toho.{" "}
        <Link href="/soukromi" className="font-bold text-pitch-600 underline">Podrobnosti</Link>
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" onClick={() => choose("denied")}>Odmítnout</Button>
        <Button type="button" variant="secondary" onClick={() => choose("granted")}>Povolit</Button>
      </div>
    </section>
  );
}
