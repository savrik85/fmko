/**
 * Výjimka pro starší hráče v U21 (server: apps/api services/u21-older-players.ts).
 * Co karta v Kádru napíše a jestli se dá požádat.
 */

import { plural } from "./plural";
import { untilDay } from "./weekday-text";

export interface OlderPlayerRef { id: string; name: string }
export interface OlderPlayer extends OlderPlayerRef { age: number; position: string; rating: number }

export interface OlderPlayersView {
  /** Kolik hráčů U21 může v příštím zápase nastoupit. */
  available: number;
  /** Kolik jich chybí do jedenácti. */
  missing: number;
  /** Kolik starších jde nejvýš vybrat. */
  maxPlayers: number;
  /** Nejvyšší hodnocení, které smí starší hráč mít. null = v U21 nikdo není. */
  limitRating: number | null;
  candidates: OlderPlayer[];
  /** Hráči áčka do 21 let, které jde poslat hned a bez žádosti. */
  youngInFirstTeam: number;
  state: "none" | "waiting" | "running" | "used";
  /** Poslední den, kdy se o žádosti rozhoduje (YYYY-MM-DD). */
  decideBy: string | null;
  untilWeek: number | null;
  players: OlderPlayerRef[];
  rejectedReason: string | null;
}

export interface OlderPlayersText { title: string; lines: string[]; canAsk: boolean }

const playersMissing = (n: number) => `chybí ${n} ${plural(n, "hráč", "hráči", "hráčů")}`;
/** 4. pád: „poslat 1 hráče, 3 hráče, 5 hráčů“. */
const playersAccusative = (n: number) => `${n} ${plural(n, "hráče", "hráče", "hráčů")}`;

/** null = karta nemá co říct a neukáže se. */
export function olderPlayersText(view: OlderPlayersView, gameDate: string | null): OlderPlayersText | null {
  const { missing, youngInFirstTeam: young } = view;
  const sendYoung = missing > 0 && young > 0 && `Z áčka jde hned poslat ${playersAccusative(young)} do 21 let.`;
  const text = (title: string, lines: Array<string | false | null>, canAsk = false): OlderPlayersText =>
    ({ title, lines: lines.filter((line): line is string => !!line), canAsk });

  if (view.state === "waiting" && view.decideBy) {
    return text("Výjimka pro starší hráče čeká na rozhodnutí", [
      `Rozhodne se ${untilDay(view.decideBy, gameDate)}. Když se nikdo nevyjádří, žádost platí.`, sendYoung,
    ]);
  }
  if (view.state === "running") {
    const [self, them] = view.players.length === 1 ? ["se sám", "ho"] : ["se sami", "je"];
    return text(`Výjimka pro starší hráče platí do ${view.untilWeek}. kola`, [
      `Potom ${self} vrátí do áčka. Dřív ${them} vrátíš tlačítkem Povolat do áčka.`,
      missing > 0 && `Na příští zápas přesto ${playersMissing(missing)}.`, sendYoung,
    ]);
  }
  if (missing === 0) return null;

  const cannotAsk = view.state === "used" ? "Výjimku pro starší hráče už klub letos měl."
    : view.candidates.length === 0
      ? `Nikdo starší z áčka jít nemůže.${view.limitRating === null ? "" : ` Hodnocení smí mít nejvýš ${view.limitRating}, jako nejlepší hráč U21.`}`
      : view.maxPlayers === 0 ? "Starší hráče teď poslat nejde, v áčku jich musí zůstat aspoň 11." : null;
  return text(`Na příští zápas U21 ${playersMissing(missing)}`, [
    view.rejectedReason && `Poslední žádost neprošla: „${view.rejectedReason}“`,
    view.available === 0 ? "Nastoupit teď nemůže nikdo." : `Nastoupit jich teď může ${view.available}.`,
    sendYoung,
    cannotAsk ?? "O starší hráče můžeš požádat vedení soutěže, jednou za sezónu a nejvýš na pět kol.",
  ], !cannotAsk);
}

/** Žádost očima toho, kdo o ní rozhoduje: jak na tom klub je a co může udělat i bez výjimky. */
export function olderPlayersRequest({ available, youngInFirstTeam: young, players }: {
  available: number; youngInFirstTeam: number; players: readonly OlderPlayer[];
}): string[] {
  return [
    `Na příští zápas U21 ${available === 0 ? "nemá klub nikoho" : `má klub ${playersAccusative(available)}`} a žádá o ${players.length} ${players.length === 1 ? "staršího" : "starší"} z áčka.`,
    young > 0 ? `Bez výjimky může z áčka poslat ${playersAccusative(young)} do 21 let.` : "Volného hráče do 21 let v áčku nemá.",
  ];
}

/** Hráč áčka na návštěvě v U21: krátce do řádku a větou do rozbaleného detailu. */
export function guestNote(p: { next_match_return: number; u21_return_week: number | null }): { short: string; full: string } | null {
  if (p.next_match_return !== 1) return null;
  return p.u21_return_week === null
    ? { short: "↩ do áčka", full: "Po nejbližším zápase se vrátí do áčka." }
    : { short: `↩ po ${p.u21_return_week}. kole`, full: `Do áčka se vrátí po ${p.u21_return_week}. kole.` };
}
