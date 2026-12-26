/**
 * Pozvánka k rozhovoru od redakce Zpravodaje (telefon trenéra).
 *
 * Každá musí říct, že otázky jsou pod tlačítkem ve zprávě. Klub stojí jen za slovem „tým“,
 * šablony nemají skloňovadlo.
 */

export const PRE_MATCH_INVITES: ReadonlyArray<(opponent: string) => string> = [
  (o) => `Redaktor Zpravodaje se chce zeptat před zápasem s týmem ${o}. Otázky otevřeš tlačítkem pod zprávou, článek vyjde ve Zpravodaji.`,
  (o) => `Čeká vás tým ${o} a redakce by ráda slyšela, jak to vidíš. Otázky jsou pod tlačítkem, odpovědi vyjdou ve Zpravodaji.`,
  (o) => `Dobrý den, tady Zpravodaj. Chystáme článek o zápase s týmem ${o} a chybí nám trenér. Otázky najdeš pod zprávou.`,
  (o) => `Píšeme o vašem dalším soupeři (${o}). Pár vět od tebe by se hodilo, klepni na tlačítko a odpověz.`,
  (o) => `Zpravodaj má volné místo na stránce a pár otázek k zápasu s týmem ${o}. Otevřeš je tlačítkem pod zprávou.`,
  (o) => `Než nastoupíte proti týmu ${o}, zeptáme se. Nebude to bolet. Otázky jsou pod tlačítkem, článek vyjde ve Zpravodaji.`,
  (o) => `Čtenáři chtějí vědět, jak jdete do zápasu s týmem ${o}. My taky. Otázky otevřeš pod zprávou.`,
];

export const POST_MATCH_INVITES: ReadonlyArray<(opponent: string, score: string) => string> = [
  (o, s) => `Po zápase s týmem ${o} (${s}) chce Zpravodaj rozhovor. Otázky otevřeš tlačítkem pod zprávou.`,
  (o, s) => `Dohráno, ${s}. Redakce má pár otázek k zápasu s týmem ${o}, najdeš je pod tlačítkem.`,
  (o, s) => `Výsledek ${s} máme v tabulce, chybí nám k němu tvoje slova. Soupeř: ${o}. Otázky jsou pod zprávou.`,
  (o, s) => `Zápas s týmem ${o} skončil ${s} a čtenáři se ptají. Odpovíš jim? Otázky otevřeš tlačítkem.`,
  (o, s) => `Než ti vychladne hlava: jak vidíš ${s} s týmem ${o}? Otázky Zpravodaje jsou pod tlačítkem.`,
  (o, s) => `Uzávěrka se blíží a o zápase s týmem ${o} (${s}) bychom nechtěli psát bez trenéra. Otázky jsou pod zprávou.`,
];

export const POST_MATCH_INCIDENT_INVITES: ReadonlyArray<(opponent: string, minute: number) => string> = [
  (o, m) => `Po zápase s týmem ${o} se ptá redaktor Zpravodaje, hlavně na tu situaci v ${m}. minutě. Otázky otevřeš tlačítkem pod zprávou.`,
  (o, m) => `O ${m}. minutě se mluví víc než o výsledku. Zpravodaj by chtěl tvůj pohled na zápas s týmem ${o}, otázky jsou pod tlačítkem.`,
  (o, m) => `Zápas s týmem ${o} má jedno téma: ${m}. minuta. Otázky Zpravodaje najdeš pod zprávou.`,
  (o, m) => `Na redakčním stole leží ${m}. minuta zápasu s týmem ${o}. Co jsi viděl ty? Odpovíš po klepnutí na tlačítko.`,
  (o, m) => `Rozhodčí si svoje zapsal, teď jsi na řadě ty. Ptáme se na ${m}. minutu zápasu s týmem ${o}, otázky jsou pod tlačítkem.`,
];

export const SEASON_INVITES: ReadonlyArray<(season: number) => string> = [
  (n) => `Redaktor Zpravodaje se chce ohlédnout za ${n}. sezónou. Otázky otevřeš tlačítkem pod zprávou, vyjde bilanční rozhovor.`,
  (n) => `Sezóna číslo ${n} je za námi a redakce chystá velké ohlédnutí. Tvoje otázky čekají pod tlačítkem.`,
  (n) => `Než se začne počítat od nuly: jaká byla ${n}. sezóna? Otázky Zpravodaje najdeš pod zprávou, vyjde z nich bilanční rozhovor.`,
  (n) => `Do bilančního čísla nám chybí trenér. Ptáme se na ${n}. sezónu, otázky otevřeš tlačítkem.`,
];

/** Vybere pozvánku podle seedu zápasu, ať opakovaný běh dá tutéž větu. */
export function pickInvite<A extends unknown[]>(pool: ReadonlyArray<(...args: A) => string>, seed: number, ...args: A): string {
  return `📰 ${pool[seed % pool.length](...args)}`;
}
