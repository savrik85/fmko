import type { Metadata } from "next";
import { gameJsonLd, publicPageMetadata, serializeJsonLd } from "@/lib/seo";
import { LANDING_DESCRIPTION, LANDING_TITLE, landingQuestions, type LandingData } from "./landing-content";
import { LandingFields } from "./landing-fields";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

/** Úvod má dvě adresy (`/` a `/vitejte` pro přihlášené), pro vyhledávače je to jedna stránka. */
export const landingMetadata: Metadata = publicPageMetadata({ title: LANDING_TITLE, description: LANDING_DESCRIPTION, path: "/" });

/**
 * Okresy a výsledky zapečené do HTML při sestavení webu: vidí je i roboti bez JavaScriptu a stránka
 * po načtení neposkočí. Čerstvá data si prohlížeč stáhne sám, výpadek API proto sestavení neshodí.
 */
async function loadSeed(): Promise<LandingData | null> {
  try {
    const r = await fetch(`${API}/api/public/landing`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) {
      console.warn("úvod: data se při sestavení nenačetla", r.status);
      return null;
    }
    return (await r.json()) as LandingData;
  } catch (e) {
    console.warn("úvod: data se při sestavení nenačetla", e);
    return null;
  }
}

export async function LandingPage({ redirectPlayers }: { redirectPlayers: boolean }) {
  const seed = await loadSeed();
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(gameJsonLd(LANDING_DESCRIPTION, landingQuestions(seed?.districts ?? []))) }} />
      <LandingFields seed={seed} redirectPlayers={redirectPlayers} />
    </>
  );
}
