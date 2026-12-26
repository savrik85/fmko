/**
 * Krátká zpráva o vlastním zápase nahoře ve Zpravodaji. Skládá se při čtení z výsledku, proto
 * stejný zápas musí dát pokaždé stejnou větu (výběr podle id zápasu). Klub stojí v 1. pádě a bez
 * minulého času, jeho rod hra nezná. Text nesmí začínat číslem: Zpravodaj z prvního znaku dělá iniciálu.
 */
import { seedFromString } from "../lib/seed";

export type MatchOutcome = "win" | "draw" | "loss";

export interface OwnMatch {
  id: string;
  team: string;
  opponent: string;
  /** Skóre z pohledu klubu: vlastní góly první, i když se hrálo venku. */
  score: string;
  /** Totéž z pohledu soupeře, do vět, kde je podmětem on („SK Lhota vyhrává 3:1“). */
  opponentScore: string;
  isHome: boolean;
  round: number | null;
  outcome: MatchOutcome;
}

const HEADLINES: Record<MatchOutcome, ReadonlyArray<(m: OwnMatch) => string>> = {
  win: [
    (m) => `${m.team} bere tři body: ${m.score}!`,
    (m) => `${m.team} slaví, soupeř ${m.opponent} ne (${m.score})`,
    (m) => `Výhra ${m.score}! ${m.team} má důvod k úsměvu`,
    (m) => `${m.opponent} nestačí, ${m.team} vyhrává ${m.score}`,
    (m) => `Tři body jsou doma, ${m.score}. Soupeř: ${m.opponent}`,
    (m) => `${m.team} vítězí ${m.score} a v kabině se zpívá`,
  ],
  draw: [
    (m) => `${m.team} a ${m.opponent} si dělí body, ${m.score}`,
    (m) => `Remíza ${m.score}. Soupeř: ${m.opponent}`,
    (m) => `Bod sem, bod tam: ${m.team} vs ${m.opponent} ${m.score}`,
    (m) => `${m.team} bere bod za ${m.score}`,
    (m) => `Smír ${m.score}, spokojený není nikdo. Soupeř: ${m.opponent}`,
  ],
  loss: [
    (m) => `${m.team} padá ${m.score}, body bere ${m.opponent}`,
    (m) => `Prohra ${m.score}. ${m.opponent} je nad síly`,
    (m) => `${m.opponent} vyhrává ${m.opponentScore}, ${m.team} zpytuje svědomí`,
    (m) => `Bez bodu: ${m.team} prohrává ${m.score}`,
    (m) => `${m.team} odchází s prázdnou (${m.score})`,
    (m) => `Tentokrát se slaví jinde. ${m.opponent} bere výhru ${m.opponentScore}`,
  ],
};

const BODIES: Record<MatchOutcome, readonly string[]> = {
  win: [
    "Fanoušci slaví a hospodský naráží další sud.",
    "V kabině je hlasitěji než na tribuně.",
    "Domů se jelo s písničkou a oknem dokořán.",
    "Kdo nepřišel, dneska poslouchá vyprávění ostatních.",
    "Takhle by to mohlo vypadat každý týden.",
    "Body se počítají a tentokrát rády.",
  ],
  draw: [
    "Spravedlivá dělba bodů, i když každý tvrdí něco jiného.",
    "Bod je bod, shodli se u stánku.",
    "Půlka lidí mluví o ztrátě, druhá o zisku.",
    "Nikdo nejásá, nikdo nebrečí a pivo teče normálně.",
    "Na vítězný gól se čekalo do konce. Nepřišel.",
  ],
  loss: [
    "V kabině bylo slyšet jen sprchu.",
    "U stánku mají jasno, čí to byla chyba. Každý jinou.",
    "Do dalšího kola je času dost, aspoň na přemýšlení.",
    "Nejlepším momentem dne zůstala klobása.",
    "Hlavy dolů, tašky přes rameno a příště znovu.",
    "Rozebírat se to bude dlouho a nahlas.",
  ],
};

export function ownMatchNews(m: OwnMatch): { headline: string; body: string } {
  const pick = <T,>(pool: readonly T[], salt: string): T => pool[seedFromString(`${m.id}|${salt}`) % pool.length];
  const place = `${m.isHome ? "Domácí zápas" : "Zápas venku"}${m.round ? ` ${m.round}. kola` : ""}, soupeř ${m.opponent}.`;
  return { headline: pick(HEADLINES[m.outcome], "headline")(m), body: `${place} ${pick(BODIES[m.outcome], "body")}` };
}
