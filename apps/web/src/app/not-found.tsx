import type { Metadata } from "next";
import Link from "next/link";
import { StayOnMissingPage } from "@/components/stay-on-missing-page";

export const metadata: Metadata = { title: "Stránka nenalezena | Prales", robots: { index: false, follow: true } };

/** Neznámá adresa mimo weby klubů (ty mají vlastní). */
export default function NotFound() {
  return (
    <main className="min-h-dvh flex items-center justify-center bg-pitch-800 text-white p-6">
      <StayOnMissingPage />
      <div className="max-w-md">
        <img src="/brand/logo-wordmark.png" alt="Prales" width={720} height={367} className="w-32 h-auto mb-8" />
        <h1 className="text-h1 mb-3">Tady hřiště není.</h1>
        <p className="text-white/80 text-lg mb-8">Adresa je špatně, nebo se stránka přestěhovala. Do hry se vrátíš jedním kliknutím.</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/" className="btn btn-primary btn-lg">Na úvod</Link>
          <Link href="/prihlaseni" className="btn btn-secondary btn-lg">Přihlásit se</Link>
        </div>
      </div>
    </main>
  );
}
