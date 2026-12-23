/** O zlatého kapra: závěr. Umístění, odměny, trofej, ceny pro hráče, reportáž a co s kaprem. */

import { logger } from "../lib/logger";
import { sendSystemSMS } from "../messaging/system-sms";
import { decidedTie, type StoredSetup } from "./play";
import { placeAfter, PRIZES, prizeMoney, SCALE_PRIZE, SPONSOR, type FinalPlace } from "./prizes";
import { CARP_PATH, CARP_TITLE, isAiClub, loadEntrants, M, money, payFee, payOnce, sendCaretakerMessage, type CarpMatchRow, type CarpRow, type EntrantRow } from "./store";

const NEWS_DESK = "Redakce Zpravodaje";
/** Obrázek kapra je součástí webu (apps/web/public). */
const MASCOT_IMAGE = "/images/golden-carp.svg";
/** Kolik zápasů musí čtveřice odehrát, aby si kluci k sobě našli cestu, a co jim to dá. */
const BOND_MATCHES = 6;
const BOND_START = 40;
const BOND_GAIN = 5;
/** Nových kamarádství nejvýš tolik na klub, jinak by turnaj zvedl počet vazeb v kabině o polovinu. */
const BOND_NEW_MAX = 3;

export type AwardKey = "scorer" | "keeper" | "veteran" | "youngster";
export const AWARDS: Record<AwardKey, { name: string; what: string }> = {
  scorer: { name: "Zlatá šupina", what: "nejlepší střelec" },
  keeper: { name: "Podběrák", what: "nejlepší brankář" },
  veteran: { name: "Starej sumec", what: "nejlepší hráč nad 35 let" },
  youngster: { name: "Plůdek", what: "nejlepší hráč do 19 let" },
};

export const FATE_OPTIONS = [
  { id: "fate:river", label: "Pustit do Blanice", text: "Pustíme ho do Blanice." },
  { id: "fate:dinner", label: "Sníst s kabinou", text: "Dáme si ho s kabinou." },
  { id: "fate:bathtub", label: "Nechat ve vaně", text: "Necháme si ho ve vaně." },
];

interface PlayerStat { player_id: string; team_id: string; name: string; team: string; age: number; matches: number; goals: number; assists: number; saves: number; conceded: number }

/** Kdo bere kterou cenu. Při shodě rozhodne víc nahrávek, pak míň zápasů. */
export function pickAwards(stats: PlayerStat[]): Partial<Record<AwardKey, { player: PlayerStat; value: number }>> {
  const by = (score: (p: PlayerStat) => number, pool: PlayerStat[]) => {
    const best = [...pool].sort((a, b) => score(b) - score(a) || b.assists - a.assists || a.matches - b.matches || a.player_id.localeCompare(b.player_id))[0];
    return best && score(best) > 0 ? { player: best, value: score(best) } : undefined;
  };
  // Brankář: podíl chycených střel, aspoň sedm zápasů z nejméně osmi, ať nevyhraje náhradník po jednom.
  const keepers = stats.filter((p) => p.saves > 0 && p.matches >= 7);
  return {
    scorer: by((p) => p.goals, stats),
    keeper: by((p) => Math.round((100 * p.saves) / Math.max(1, p.saves + p.conceded)), keepers),
    veteran: by((p) => p.goals + p.assists, stats.filter((p) => p.age >= 35)),
    youngster: by((p) => p.goals + p.assists, stats.filter((p) => p.age <= 19)),
  };
}

const scoreLine = (m: CarpMatchRow) => `${m.home_score}:${m.away_score}${m.home_pens != null ? ` (penalty ${m.home_pens}:${m.away_pens})` : ""}`;

/** Komu tímhle zápasem turnaj skončil, tomu se zapíše umístění a pošle odměna. Opakování nic nezdvojí. */
export async function settleMatch(db: D1Database, carp: CarpRow, match: CarpMatchRow): Promise<Map<string, FinalPlace>> {
  const tie = decidedTie(match);
  const settled = new Map<string, FinalPlace>();
  if (match.stage === "scale") await payOnce(db, tie.winner, "carp_prize", SCALE_PRIZE, `${CARP_TITLE}: kapří šupina`, `${carp.id}-scale`, match.play_day);
  for (const [teamId, won] of [[tie.winner, true], [tie.loser, false]] as const) {
    const place = placeAfter(match, won);
    if (!place) continue;
    await db.prepare("UPDATE golden_carp_entries SET final_place = ? WHERE carp_id = ? AND team_id = ?").bind(place, carp.id, teamId).run();
    await payOnce(db, teamId, "carp_prize", PRIZES[place].prize, `${CARP_TITLE}: ${PRIZES[place].label}`, `${carp.id}-prize`, match.play_day);
    // Kdo při losu na startovné neměl, platí ho teď. Zaplacené se podruhé nestrhne.
    await payFee(db, carp, teamId, match.play_day, "prize");
    settled.set(teamId, place);
  }
  return settled;
}

export async function finishCarp(db: D1Database, carp: CarpRow, matches: CarpMatchRow[], now: Date): Promise<boolean> {
  const get = (bracket: string, stage: string) => matches.find((m) => m.bracket === bracket && m.stage === stage && m.status === "done");
  const final = get("carp", "final");
  const third = get("carp", "third");
  const salad = get("salad", "final");
  if (!final || !third || !salad || !get("salad", "third")) return false;
  const top = decidedTie(final);
  const bronze = decidedTie(third);
  const saladTop = decidedTie(salad);

  const entrants = await loadEntrants(db, carp.id);
  const byId = new Map(entrants.map((e) => [e.team_id, e]));
  const name = (id: string) => byId.get(id)?.name ?? "?";
  // Platby mají referenci, umístění a ceny pevný klíč: spadlý běh se smí celý zopakovat, proto se turnaj zavírá až na konci.
  // Vyřazení dostali odměnu hned po zápase; tady se dorovná, co by utnutý běh vynechal.
  for (const m of matches) if (m.status === "done") await settleMatch(db, carp, m);
  await addTrophy(db, carp, top.winner);

  const stats = await db.prepare(
    `SELECT g.player_id, g.team_id, p.first_name || ' ' || p.last_name AS name, t.name AS team, p.age, g.matches, g.goals, g.assists, g.saves, g.conceded
       FROM golden_carp_players g JOIN players p ON p.id = g.player_id JOIN teams t ON t.id = g.team_id WHERE g.carp_id = ? AND g.matches > 0`,
  ).bind(carp.id).all<PlayerStat>();
  const awards = pickAwards(stats.results);
  const awardRows = Object.entries(awards).filter((a): a is [AwardKey, { player: PlayerStat; value: number }] => !!a[1]);
  if (awardRows.length) {
    await db.batch(awardRows.map(([key, a]) => db.prepare(
      "INSERT OR IGNORE INTO golden_carp_awards (carp_id, award, player_id, team_id, player_name, team_name, value) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(carp.id, key, a.player.player_id, a.player.team_id, a.player.name, a.player.team, a.value)));
  }

  const purse = prizeMoney(carp.entry_fee);
  const goals = matches.reduce((sum, m) => sum + (m.home_score ?? 0) + (m.away_score ?? 0), 0);
  const headline = `Zlatého kapra veze domů ${name(top.winner)}`;
  const body = [
    `Pět hracích dnů, ${carp.team_count} týmů, ${matches.length} zápasů a ${goals} gólů. Vánoční turnaj ${CARP_TITLE} má vítěze a je jím ${name(top.winner)}.`,
    `Ve finále ve velké hale v Prachaticích se hrálo ${name(final.home_team_id)} proti ${name(final.away_team_id)} a skončilo to ${scoreLine(final)}. `
      + `Vítěz bere ${money(PRIZES.winner.prize)} a k tomu živého kapra, poražený finalista ${money(PRIZES.final.prize)}. Třetí místo a ${money(PRIZES.third.prize)} má ${name(bronze.winner)}, čtvrtý skončil ${name(bronze.loser)} a odváží si ${money(PRIZES.fourth.prize)}.`,
    `O Bramborový salát hráli ${name(salad.home_team_id)} a ${name(salad.away_team_id)}, výsledek ${scoreLine(salad)}. Mísu salátu a ${money(PRIZES.salad_winner.prize)} si odváží ${name(saladTop.winner)}.`,
    `Rozdalo se ${money(purse.total)}, z toho ${money(purse.sponsor)} dal hlavní sponzor ${SPONSOR}. S prázdnou neodjel nikdo z účastníků.`,
    awardRows.length ? `Ceny pro hráče: ${awardRows.map(([key, a]) => `${AWARDS[key].name} (${AWARDS[key].what}) ${a.player.name}, ${a.player.team}`).join("; ")}.` : "",
  ].filter(Boolean).join("\n\n");
  await publishReport(db, carp, entrants, top.winner, headline, body);

  const winner = byId.get(top.winner);
  const res = await db.prepare(
    `UPDATE golden_carps SET status = 'finished', finished_at = ?, winner_team_id = ?, salad_winner_team_id = ?, carp_fate = COALESCE(carp_fate, ?) WHERE id = ? AND status = 'knockout'`,
  ).bind(now.toISOString(), top.winner, saladTop.winner, winner && isAiClub(winner) ? "river" : null, carp.id).run();
  // Až za uzavřením turnaje: opakovaný závěr by vztahy zesílil podruhé.
  if (res.meta.changes) {
    await bondFours(db, matches, new Set(entrants.filter((e) => !isAiClub(e)).map((e) => e.team_id)))
      .catch((e) => logger.error({ module: M }, "vztahy čtveřic po turnaji", e));
  }
  if (res.meta.changes && winner?.conv_id && !isAiClub(winner)) {
    await sendCaretakerMessage(db, winner.conv_id, "Gratuluju, kapr je váš! Plave tady v kbelíku a kouká na mě. Co s ním bude?", { type: "golden_carp", carpId: carp.id, options: FATE_OPTIONS });
  }
  logger.info({ module: M }, `turnaj ${carp.year} dohrán, vítěz ${name(top.winner)}`);
  return true;
}

/** Dvojice, které spolu odehrály v jedné čtveřici aspoň BOND_MATCHES zápasů, podle klubů. Nejčastější první. */
export function pairsFromFours(matches: Array<Pick<CarpMatchRow, "setup" | "home_team_id" | "away_team_id">>): Map<string, Array<[string, string]>> {
  const together = new Map<string, Map<string, number>>();
  for (const m of matches) {
    if (!m.setup) continue;
    const setup = JSON.parse(m.setup) as StoredSetup;
    if (setup.forfeit) continue;
    for (const [teamId, team] of [[m.home_team_id, setup.home], [m.away_team_id, setup.away]] as const) {
      const pairs = together.get(teamId) ?? new Map<string, number>();
      for (const four of team.fours) {
        const ids = four.map((p) => p.id).sort();
        for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.set(`${ids[i]}|${ids[j]}`, (pairs.get(`${ids[i]}|${ids[j]}`) ?? 0) + 1);
      }
      together.set(teamId, pairs);
    }
  }
  return new Map([...together].map(([teamId, pairs]) => [teamId,
    [...pairs].filter(([, n]) => n >= BOND_MATCHES).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key]) => key.split("|") as [string, string])]));
}

/** Kdo spolu odehrál turnaj, má k sobě blíž: stávající vztah zesílí, jinak vznikne kamarádství od piva. Rivalové zůstanou rivaly. */
async function bondFours(db: D1Database, matches: CarpMatchRow[], humanTeams: Set<string>): Promise<void> {
  for (const [teamId, pairs] of pairsFromFours(matches)) {
    if (!humanTeams.has(teamId) || pairs.length === 0) continue;
    const ids = [...new Set(pairs.flat())];
    const marks = ids.map(() => "?").join(",");
    const known = await db.prepare(
      `SELECT id, player_a_id, player_b_id, type FROM relationships WHERE player_a_id IN (${marks}) AND player_b_id IN (${marks})`,
    ).bind(...ids, ...ids).all<{ id: string; player_a_id: string; player_b_id: string; type: string }>();
    const byPair = new Map(known.results.map((r) => [[r.player_a_id, r.player_b_id].sort().join("|"), r]));
    let fresh = 0;
    const statements = pairs.flatMap(([a, b]) => {
      const row = byPair.get(`${a}|${b}`);
      if (!row) return ++fresh > BOND_NEW_MAX ? [] : [db.prepare("INSERT OR IGNORE INTO relationships (id, player_a_id, player_b_id, type, strength) VALUES (?, ?, ?, 'drinking_buddies', ?)").bind(`carp-${a}-${b}`, a, b, BOND_START)];
      return row.type === "rivals" ? [] : [db.prepare("UPDATE relationships SET strength = MIN(100, strength + ?) WHERE id = ?").bind(BOND_GAIN, row.id)];
    });
    if (statements.length) await db.batch(statements);
  }
}

async function addTrophy(db: D1Database, carp: CarpRow, teamId: string): Promise<void> {
  const row = await db.prepare("SELECT trophies FROM teams WHERE id = ?").bind(teamId).first<{ trophies: string | null }>();
  let list: Array<Record<string, unknown>> = [];
  try {
    list = JSON.parse(row?.trophies ?? "[]") as Array<Record<string, unknown>>;
  } catch (e) {
    // Nečitelnou vitrínu nepřepisovat, zmizely by dřívější trofeje.
    logger.error({ module: M }, `nečitelné trofeje týmu ${teamId}, kapr se do vitríny nezapsal`, e);
    return;
  }
  if (list.some((x) => x.leagueId === carp.id)) return;
  list.push({ seasonNumber: carp.season_number, leagueId: carp.id, leagueName: `${CARP_TITLE} ${carp.year}`, place: 1, title: `Vítěz: ${CARP_TITLE} ${carp.year}` });
  await db.prepare("UPDATE teams SET trophies = ? WHERE id = ?").bind(JSON.stringify(list), teamId).run();
}

/** Reportáž do soutěží všech účastníků a SMS od Redakce jejich trenérům. Podruhé nic. */
async function publishReport(db: D1Database, carp: CarpRow, entrants: EntrantRow[], winnerId: string, headline: string, body: string): Promise<void> {
  const leagues = await db.prepare(
    "SELECT t.id AS team_id, t.league_id FROM teams t JOIN golden_carp_entries e ON e.team_id = t.id WHERE e.carp_id = ? AND e.status = 'registered' AND t.league_id IS NOT NULL",
  ).bind(carp.id).all<{ team_id: string; league_id: string }>();
  const coaches = new Set(entrants.filter((e) => !isAiClub(e)).map((e) => e.team_id));
  for (const leagueId of new Set(leagues.results.map((r) => r.league_id))) {
    const newsId = `${carp.id}-report-${leagueId}`;
    const res = await db.prepare(
      `INSERT OR IGNORE INTO news (id, league_id, team_id, type, headline, body, season_number, created_at) VALUES (?, ?, ?, 'golden_carp', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
    ).bind(newsId, leagueId, winnerId, headline, body, carp.season_number).run();
    if (!res.meta.changes) continue;
    for (const r of leagues.results.filter((x) => x.league_id === leagueId && coaches.has(x.team_id))) {
      await sendSystemSMS(db, r.team_id, NEWS_DESK, `📰 Ve Zpravodaji je reportáž z vánočního turnaje: „${headline}“`, { type: "guide", href: `/zpravodaj?article=${newsId}`, label: "Otevřít Zpravodaj", newsId })
        .catch((e) => logger.warn({ module: M, teamId: r.team_id }, "SMS o reportáži z turnaje", e));
    }
  }
}

/** Co vítěz udělá s kaprem. Pustit = fanoušci, sníst = kabina, vana = maskot se jménem. */
export async function decideFate(db: D1Database, carp: CarpRow, teamId: string, fate: string): Promise<string> {
  if (carp.winner_team_id !== teamId) return "Kapra má vítěz turnaje, s tím vám nepomůžu.";
  if (fate !== "river" && fate !== "dinner" && fate !== "bathtub") return "Co s ním tedy bude?";
  const res = await db.prepare("UPDATE golden_carps SET carp_fate = ? WHERE id = ? AND carp_fate IS NULL").bind(fate, carp.id).run();
  if (!res.meta.changes) return "O kaprovi už je rozhodnuto.";
  const fans = (delta: number) => db.prepare("UPDATE fans SET satisfaction = MIN(100, satisfaction + ?) WHERE team_id = ?").bind(delta, teamId).run();
  const { shiftSquadMorale } = await import("../community/manager-relations");
  if (fate === "river") {
    await fans(5);
    return "Pustili jsme ho pod jezem, koukalo na to půl města. Fanoušci si to budou dlouho vyprávět.";
  }
  if (fate === "dinner") {
    await shiftSquadMorale(db, teamId, 5);
    return "Tak dobrou chuť! Kabina má náladu jako po postupu.";
  }
  await fans(2);
  await shiftSquadMorale(db, teamId, 2);
  return "Vana je napuštěná. Jak se bude jmenovat? Napište mi jméno.";
}

export async function nameCarp(db: D1Database, carp: CarpRow, text: string): Promise<string> {
  const name = text.replace(/[^\p{L}\p{N} .'-]/gu, "").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 24) return "To jméno se mi na cedulku nevejde. Zkuste něco od dvou do čtyřiadvaceti písmen.";
  const res = await db.prepare("UPDATE golden_carps SET mascot_name = ? WHERE id = ? AND mascot_name IS NULL").bind(name, carp.id).run();
  if (!res.meta.changes) {
    // Dvě zprávy naráz: jméno dala ta první, `carp` ho ještě nezná.
    const named = await db.prepare("SELECT mascot_name FROM golden_carps WHERE id = ?").bind(carp.id).first<{ mascot_name: string }>();
    return `Už se jmenuje ${named?.mascot_name}, na jiné jméno by neslyšel.`;
  }
  // Maskotem se stane sám jen v klubu, který žádného vybraného nemá. Jinak čeká ve výběru.
  await db.prepare(
    `INSERT OR IGNORE INTO team_mascots (id, team_id, name, animal, style, story, image_url, is_selected)
     SELECT ?, ?, ?, 'carp', 'cartoon', ?, ?, CASE WHEN EXISTS (SELECT 1 FROM team_mascots WHERE team_id = ? AND is_selected = 1) THEN 0 ELSE 1 END`,
  ).bind(`${carp.id}-mascot`, carp.winner_team_id, name, `${name} bydlí ve vaně v klubovně. Přijel z vánočního turnaje ${CARP_TITLE} ${carp.year} v kbelíku a na salát už nikdy nepůjde.`, MASCOT_IMAGE, carp.winner_team_id).run();
  return `${name}, to se povedlo. Cedulku nad vanu už píšu a najdete ho i mezi maskoty na webu klubu.`;
}
