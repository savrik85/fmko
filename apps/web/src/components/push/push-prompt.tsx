"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { currentPushSubscription, enablePush, isMobileDevice, pushAvailability } from "@/lib/push";
import { dismissPushPrompt, openPushPrompt } from "@/lib/push-prompt";
import { trackEvent } from "@/lib/analytics";

type View = "hidden" | "offer" | "ios" | "enabling" | "done" | "denied" | "failed";

/** Kdy se odběr naposledy obnovil. Záznam drží i začátek přihlašovacího tokenu, ten do analytiky nepatří. */
function lastSyncAt(): string | null {
  try {
    const at = (JSON.parse(localStorage.getItem("push_synced") ?? "null") as { at?: number } | null)?.at;
    return at ? new Date(at).toISOString() : null;
  } catch (e) {
    console.warn("Upozornění: neplatný záznam o obnově odběru:", e);
    return null;
  }
}

/**
 * Výzva k zapnutí upozornění na Přehledu. Dřív šlo upozornění zapnout jen v Nastavení,
 * kam skoro nikdo nechodí, a odběr mělo 4 z 20 klubů. Komu upozornění chodí, výzvu nevidí.
 * Po odklepnutí, po zapnutí nebo po třech dnech bez reakce skončí napořád, hlídá to server.
 */
export function PushPrompt() {
  const [view, setView] = useState<View>("hidden");

  useEffect(() => {
    let alive = true;
    const decide = async () => {
      // Na počítači výzva nemá co dělat, upozornění jde zapnout v Nastavení.
      if (!isMobileDevice()) return;
      const availability = pushAvailability();
      if (availability === "unsupported") return;
      if (availability === "supported") {
        // Zakázané v prohlížeči se z Přehledu napravit nedá, to vysvětlí Nastavení.
        if (Notification.permission === "denied") return;
        if (await currentPushSubscription()) return;
      }
      if (!alive || !(await openPushPrompt()) || !alive) return;
      if (availability === "ios_install") { setView("ios"); return; }
      setView("offer");
      // Komu výzva naskakuje pořád dokola, tomu prohlížeč odběr zahazuje. Stav povolení
      // a service workeru ukáže proč: "default" = povolení zmizelo, "granted" = jen odběr.
      const reg = await navigator.serviceWorker.getRegistration("/")
        .catch((e) => { console.warn("Upozornění: zjištění service workeru selhalo:", e); return undefined; });
      trackEvent("push_prompt_shown", {
        permission: Notification.permission,
        has_registration: !!reg,
        enabled_flag: localStorage.getItem("push_enabled"),
        last_sync_at: lastSyncAt(),
      });
    };
    // Radši výzvu neukázat než otravovat někoho, kdo ji už odklepl.
    decide().catch((e) => console.error("Výzva k upozorněním: zjištění stavu selhalo:", e));
    return () => { alive = false; };
  }, []);

  if (view === "hidden") return null;

  const dismiss = () => {
    setView("hidden");
    dismissPushPrompt().catch((e) => console.error("Výzva k upozorněním: odklepnutí se neuložilo:", e));
  };
  const turnOn = async () => {
    setView("enabling");
    const result = await enablePush("prompt");
    setView(result === "enabled" ? "done" : result === "denied" ? "denied" : result === "failed" ? "failed" : "offer");
  };

  const primary = "px-4 py-2 rounded-soft text-sm font-heading font-bold bg-pitch-500 text-white hover:bg-pitch-600 disabled:opacity-50 transition-colors";
  const secondary = "px-3 py-2 rounded-soft text-sm font-heading font-bold text-muted hover:bg-gray-100 transition-colors";

  if (view === "ios") {
    return (
      <div className="card p-4" role="status">
        <div className="font-heading font-bold text-base">🔔 Upozornění na iPhonu</div>
        <p className="text-sm mt-1">
          Na iPhonu chodí upozornění jen z Pralesu přidaného na plochu. Klepni dole na Sdílet,
          vyber „Přidat na plochu“ a Prales pak otevírej z plochy. Tam upozornění zapneš jedním klepnutím.
        </p>
        <div className="flex flex-wrap gap-2 mt-3">
          <Link href="/aplikace" className={primary}>Jak na to</Link>
          <button type="button" onClick={dismiss} className={secondary}>Teď ne</button>
        </div>
      </div>
    );
  }

  if (view === "done") {
    return (
      <div className="card p-4" role="status">
        <div className="font-heading font-bold text-base">🔔 Upozornění zapnutá</div>
        <p className="text-sm mt-1">Nabídky, výsledky a připomenutí sestavy ti teď přijdou i se zavřenou hrou.</p>
        <div className="mt-3">
          <button type="button" onClick={() => setView("hidden")} className={secondary}>OK</button>
        </div>
      </div>
    );
  }

  if (view === "denied") {
    return (
      <div className="card p-4" role="status">
        <div className="font-heading font-bold text-base">🔕 Prohlížeč upozornění zablokoval</div>
        <p className="text-sm mt-1">Povolíš je v nastavení prohlížeče u stránky prales.fun, pak je tady zapneš znovu.</p>
        <div className="mt-3">
          <button type="button" onClick={dismiss} className={secondary}>OK</button>
        </div>
      </div>
    );
  }

  return (
    <div className="card p-4" role="status">
      <div className="font-heading font-bold text-base">🔔 Upozornění do mobilu</div>
      <p className="text-sm mt-1">
        Ať ti neuteče nabídka na hráče, výsledek zápasu nebo připomenutí sestavy, i když hru nemáš otevřenou.
        Zapnout je můžeš i později v Nastavení.
      </p>
      {view === "failed" && <p className="text-sm mt-2 text-card-red">Zapnout se nepovedlo. Zkus to prosím znovu.</p>}
      <div className="flex flex-wrap gap-2 mt-3">
        <button type="button" onClick={turnOn} disabled={view === "enabling"} className={primary}>
          {view === "enabling" ? "Zapínám…" : "Zapnout upozornění"}
        </button>
        <button type="button" onClick={dismiss} disabled={view === "enabling"} className={secondary}>Teď ne</button>
      </div>
    </div>
  );
}
