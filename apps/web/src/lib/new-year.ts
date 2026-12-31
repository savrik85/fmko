/** Novoroční přání (/novy-rok): sama se otevře jen 1. ledna. Jestli ji hráč už viděl, ví databáze, ne prohlížeč. */
import { isNewYearsDay } from "@okresni-masina/shared";
import { apiFetch } from "@/lib/api";

/** Ptát se API stačí jednou za načtení hry, ne při každém přechodu mezi stránkami. */
let asked = false;

/** Má se teď hráči přání samo otevřít? Ano dostane účet jen jednou. */
export async function claimNewYearPage(): Promise<boolean> {
  if (asked || !isNewYearsDay(new Date())) return false;
  asked = true;
  return (await apiFetch<{ show: boolean }>("/api/me/new-year/open", { method: "POST" })).show;
}
