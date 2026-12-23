/**
 * Je řeč o halovém turnaji, ne o ligovém zápase? Sliby docházky a sestavy umí hra ohlídat jen
 * u ligy a poháru: „na turnaj nedorazím“ by jinak hráče omluvilo z ligového kola.
 */
const TOURNAMENT_RE = /\b(turnaj\w*|hal(a|e|u|ou|y|ov\w*)|(na|o) kapra|zlat\w* kap[rř]\w*)\b/;
const LEAGUE_RE = /\b(lig\w*|lize|mistrovsk\w*|pohar\w*)\b/;

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function isAboutTournament(text: string): boolean {
  const t = plain(text);
  return TOURNAMENT_RE.test(t) && !LEAGUE_RE.test(t);
}

/** Odpověď hráče patří k turnaji: mluví o něm sama, nebo na něj odpovídá a ligu nejmenuje. */
export function answersTournament(replyBody: string, coachText: string): boolean {
  return isAboutTournament(replyBody) || (isAboutTournament(coachText) && !LEAGUE_RE.test(plain(replyBody)));
}
