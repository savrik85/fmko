/**
 * Vánoční stránka (/vanoce) a dárek pro klub (/vanoce/darek): kdy se stránka hráči sama otevře. Rozhoduje jen databáze
 * (API /api/me/christmas/open), prohlížeč si nic nepamatuje, takže se stránka neukáže
 * znovu na druhém zařízení. Adresu a návrat řeší christmas-path.ts.
 */
import { isChristmasOpen } from "@okresni-masina/shared";
import { apiFetch } from "@/lib/api";

interface ChristmasCard {
  show: boolean;
  wish: string | null;
}

/** Zabere zobrazení v databázi a vrátí přání, které už hráč poslal. */
export function openChristmasCard(): Promise<ChristmasCard> {
  return apiFetch<ChristmasCard>("/api/me/christmas/open", { method: "POST" });
}

/** Ptát se API stačí jednou za načtení hry, ne při každém přechodu mezi stránkami. */
let asked = false;

/** Má se teď hráči vánoční stránka sama otevřít? Ano dostane účet jen jednou. */
export async function claimChristmasPage(): Promise<boolean> {
  if (asked || !isChristmasOpen(new Date())) return false;
  asked = true;
  return (await openChristmasCard()).show;
}

export interface ChristmasGift {
  opened: boolean;
  /** Null, dokud je dárek zabalený. */
  content: { kind: "cash" | "equipment" | "stadium" | "course"; title: string; detail: string; effect: string | null } | null;
}

/** Dárek od Ježíška pro klub, nebo null, když žádný není. */
export async function fetchChristmasGift(): Promise<ChristmasGift | null> {
  return (await apiFetch<{ gift: ChristmasGift | null }>("/api/me/christmas/gift")).gift;
}

/** Rozbalí dárek. Co v něm je, losuje API. */
export async function openChristmasGift(): Promise<ChristmasGift> {
  return (await apiFetch<{ gift: ChristmasGift }>("/api/me/christmas/gift/open", { method: "POST" })).gift;
}
