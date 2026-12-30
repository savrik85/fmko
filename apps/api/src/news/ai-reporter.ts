/**
 * AI Redaktor — generuje zpravodajské články po každém kole přes Gemini.
 */

import { calculateStandings, type StandingEntry } from "../stats/standings";
import { baseDistrict, districtCharacter } from "../data/flavor/district-character";
import { logger } from "../lib/logger";
import { druhyPad } from "../lib/league-name";
import type { AiContext } from "../lib/ai-provider";

interface MatchEvent {
  minute: number;
  type: string;
  playerName: string;
  teamId: number;
  description: string;
  detail?: string;
}

export const VILLAGE_FLAVOR: Record<string, string> = {
  "Vlachovo Březí": "městečko s barokním zámkem a pivovarem z roku 1670, městská památková zóna",
  "Vimperk": "brána Šumavy, město knihtisku a sklářství, pod gotickým zámkem",
  "Čkyně": "městečko na řece Volyňce z roku 1243, s gotickým kostelem sv. Maří Magdaleny a keltským hradištěm Věnec",
  "Spůle": "malá šumavská vesnička u Čkyně s 60 obyvateli, první zmínka z roku 1544",
  "Bohumilice": "obec v podhůří Šumavy u řeky Volyňky, se zámkem Skalice z roku 1549",
  "Prachatice": "historické město na Zlaté stezce s renesančním náměstím",
  "Netolice": "jedno z nejstarších měst v Čechách (zmínka z roku 981), rodiště zakladatele rybníkářství Štěpánka Netolického",
  "Lhenice": "městys proslulý třešňovými sady, založený roku 1283",
  "Bavorov": "město s gotickým kostelem a zříceninou hradu Helfenburk, proslulé jahodami",
  "Strunkovice nad Blanicí": "městys na řece Blanici, kde místní říkají Mexiko, v roce 1864 se odtud muži vydali bojovat za císaře Maxmiliána",
  "Stachy": "šumavská obec známá běžkařskými tratěmi",
  "Zdíkov": "obec pod Šumavou s tradicí dřevařství",
  "Horní Vltavice": "šumavská obec u pramenů Vltavy",
  // Českolipsko
  "Česká Lípa": "město na Ploučnici s vodním hradem Lipý, kousek od skalního údolí Peklo",
  "Nový Bor": "město skla pod horou Klíč, se sklářským muzeem",
  "Mimoň": "město na Ploučnici s dostihovým závodištěm a hřebčínem",
  "Doksy": "město u Máchova jezera, za první republiky Severočeská riviéra",
  "Cvikov": "město pod Lužickými horami s obnoveným pivovarem",
  "Stráž pod Ralskem": "město, kolem kterého se do roku 1996 těžil uran",
  "Zákupy": "městečko se zámkem, kde trávil léta bývalý císař Ferdinand V.",
  "Žandov": "městečko v údolí Ploučnice s kašnou z roku 1536",
  "Dubá": "městečko s chmelařskou tradicí a historickými sklípky ve svahu",
  "Brniště": "obec se Stezkou hastrmanů a pochodem Lužická sedmička",
  "Stružnice": "obec na Ploučnici, kde se jezdí vodácké závody Stružnická peřej",
  "Horní Libchava": "obec pod Viničným vrchem, kde stával hrad Klinštejn",
  "Jestřebí": "obec pod skalní zříceninou hradu",
  "Kravaře": "obec s Víseckou rychtou, největším roubeným stavením v Čechách",
  "Svor": "obec u chráněné hory Klíč, s kaplí z roku 1745",
  // Děčínsko
  "Děčín": "město na soutoku Labe a Ploučnice se zámkem na skále",
  "Varnsdorf": "město obklopené ze tří stran Německem, se strojírnou a pivovarem",
  "Rumburk": "město Rumburské vzpoury z května 1918 a tkalcovských podstávkových domů",
  "Šluknov": "nejsevernější město republiky, kde se jezdí motokros",
  "Česká Kamenice": "město mezi Lužickými horami a Českým Švýcarskem, zámek tu s kostelem spojuje krytá chodba",
  "Krásná Lípa": "město u Národního parku České Švýcarsko s pivovarem a pletárnou",
  "Jílové": "město pod stolovou horou Děčínský Sněžník",
  "Jiříkov": "město u německých hranic, kde se vyráběly klavíry",
  "Mikulášovice": "město dlouhé skoro sedm kilometrů, kde se od roku 1794 vyrábějí nože",
  "Velký Šenov": "městečko pod horou Hrazený s nejstarším kostelem Šluknovského výběžku",
  "Horní Podluží": "obec v Lužických horách se sjezdovkou na Šibeničním vrchu",
  "Verneřice": "městečko v Českém středohoří s kostelem svaté Anny a textilní minulostí",
  "Markvartice": "obec v údolí Bystré s renesanční tvrzí z roku 1568",
  "Rybniště": "obec u Velkého rybníka, největší vodní plochy v okrese",
  "Malšovice": "obec kousek od Děčína, ke které patří i Stará a Nová Bohyně",
  // Příbramsko
  "Příbram": "havířské město pod Svatou Horou, kde se jako první na světě dostali kilometr pod zem",
  "Dobříš": "město rukavic s rokokovým zámkem",
  "Sedlčany": "město, odkud pochází sýr Hermelín",
  "Březnice": "město s renesančním zámkem a letní poutí na náměstí",
  "Jince": "městys pod Brdy s trilobitem ve znaku",
  "Milín": "obec kousek od Slivice, kde se v květnu 1945 ještě bojovalo",
  "Nový Knín": "město na Kocábě, kde se rýžovalo zlato",
  "Bohutín": "hornická obec s bývalými doly Řimbaba a Štěpánka",
  "Stará Huť": "obec s domem Karla Čapka nad rybníkem Strž",
  "Kosova Hora": "obec se zámkem a starou synagogou, místní jí říkají Kosovka",
  "Petrovice": "obec s viklanem Husova kazatelna a rozhlednou Kuníček",
  "Dublovice": "obec u rybníka Musík, Vesnice Středočeského kraje 2004",
  "Višňová": "obec, kde se točil seriál Chalupáři",
  "Obecnice": "obec pod Brdy s vodní nádrží Octárna",
  "Podlesí": "obec s přírodním divadlem v bývalém lomu a vlastním pivem",
  // Praha
  "Žižkov": "nejslavnější pražská čtvrť s televizní věží a hospodami na každém rohu",
  "Vršovice": "domov Bohemians, klokánků a Ďolíčku",
  "Vinohrady": "elegantní čtvrť s kavárnami a secesními domy",
  "Smíchov": "průmyslová čtvrť pod Petřínem, dnes plná obchoďáků",
  "Libeň": "dělnická čtvrť s duchem starého Povltaví",
  "Dejvice": "diplomatická čtvrť u Hradčan",
  "Nusle": "čtvrť pod slavným mostem",
  "Braník": "pivovarnická tradice na břehu Vltavy",
  "Letná": "parková čtvrť s nejlepším výhledem na Prahu",
  "Kobylisy": "klidná severní čtvrť s vojenskými kasárnami",
  "Klamovka": "park a čtvrť na pomezí Smíchova a Košíř",
  "Hostivař": "okrajová čtvrť s přehradou a lesoparkem",
  "Karlín": "bývalá dělnická čtvrť, dnes hipsterský ráj s lofty a kavárnami",
  "Vysočany": "průmyslová čtvrť s O2 arenou a novými byty",
  "Modřany": "klidná jižní čtvrť na břehu Vltavy",
  "Kunratice": "zelená čtvrť u Kunratického lesa",
  "Troja": "čtvrť se ZOO, botanickou zahradou a zámkem",
  "Břevnov": "nejstarší pražská čtvrť s klášterem z roku 993",
  "Michle": "rezidenční čtvrť pod Pankrácem",
  "Podolí": "čtvrť se slavným plaveckým stadionem",
  "Dvorce": "malebná čtvrť mezi Podolím a Pankrácem, kdysi samostatná ves s mlýny na Botiči",
  "Hlubočepy": "údolí pod Barrandovem s filmovými ateliéry nedaleko",
  "Zbraslav": "bývalé královské město na soutoku Vltavy a Berounky",
  "Chodov": "sídlištní čtvrť s obřím nákupním centrem",
  "Prosek": "severní sídliště s výhledem na celou Prahu",
  "Stodůlky": "západní sídliště s novým metrem",
  "Háje": "jižní sídliště na konci metra C",
  "Krč": "čtvrť s Thomayerovou nemocnicí a parkem",
  "Střešovice": "vilová čtvrť nad Dejvicemi s historickou tramvají",
  "Malešice": "klidná východní čtvrť s krematoriem a parkem",
  "Kbely": "letecká čtvrť s vojenským muzeem",
  "Radotín": "údolní čtvrť na jihozápadě s cementárnou",
  "Suchdol": "univerzitní čtvrť s ČZU na okraji Prahy",
  "Řeporyje": "vesnická čtvrť na západním okraji Prahy",
  "Uhříněves": "bývalé městečko na jihovýchodě Prahy",
  "Bohdalec": "malá čtvrť mezi Vršovicemi a Strašnicemi",
};

export const WEATHER_CZ: Record<string, string> = {
  sunny: "slunečno",
  cloudy: "zataženo",
  rain: "déšť",
  wind: "vítr",
  snow: "sněžení",
};

/** Model nevrátil použitelný článek. Vyhazuje se, aby fronta pokus zopakovala. */
export class EmptyReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmptyReportError";
  }
}

/** Článek o kole: liga, číslo kola a vznik ode dne, kdy se kolo hrálo (parametry v tomhle pořadí). */
const ROUND_REPORT_EXISTS_SQL =
  "SELECT 1 FROM news WHERE league_id = ? AND game_week = ? AND type = 'ai_report' AND substr(created_at, 1, 10) >= ?";

/** Den, kdy se kolo hrálo (YYYY-MM-DD). Bez kalendáře prázdný řetězec = jakýkoli článek k číslu kola. */
async function roundDayOf(db: D1Database, calendarId: string): Promise<string> {
  const cal = await db.prepare("SELECT scheduled_at FROM season_calendar WHERE id = ?")
    .bind(calendarId).first<{ scheduled_at: string | null }>()
    .catch((e) => { logger.warn({ module: "ai-reporter" }, "den kola pro kontrolu článku", e); return null; });
  return (cal?.scheduled_at ?? "").slice(0, 10);
}

export async function roundReportExists(db: D1Database, leagueId: string, gameWeek: number, roundDay: string): Promise<boolean> {
  const row = await db.prepare(`${ROUND_REPORT_EXISTS_SQL} LIMIT 1`).bind(leagueId, gameWeek, roundDay).first<{ 1: number }>();
  return !!row;
}

export async function generateAiRoundReport(
  db: D1Database,
  geminiApiKey: string,
  leagueId: string,
  calendarId: string,
  gameWeek: number,
  standingsBefore: StandingEntry[],
  aiCtx?: AiContext,
): Promise<void> {
  // 1. Zápasy kola s názvy týmů, obcí a flavor facts
  const matchRows = await db.prepare(
    `SELECT m.id, m.home_team_id, m.away_team_id, m.home_score, m.away_score, m.events, m.attendance, m.stadium_name, m.weather, m.pitch_condition,
            t1.name as home_name, t2.name as away_name,
            v1.name as home_village, v2.name as away_village,
            v1.flavor_facts as home_facts, v2.flavor_facts as away_facts
     FROM matches m
     JOIN teams t1 ON m.home_team_id = t1.id
     JOIN teams t2 ON m.away_team_id = t2.id
     LEFT JOIN villages v1 ON t1.village_id = v1.id
     LEFT JOIN villages v2 ON t2.village_id = v2.id
     WHERE m.calendar_id = ? AND m.status = 'simulated'`
  ).bind(calendarId).all();

  if (matchRows.results.length === 0) return;

  // Článek k tomuhle kolu už vyšel (opakované doručení z fronty, ruční dogenerování):
  // nevolat model znovu. Liga i číslo kola se každou sezónu opakují, proto i datum kola.
  const roundDay = await roundDayOf(db, calendarId);
  if (await roundReportExists(db, leagueId, gameWeek, roundDay)) {
    logger.info({ module: "ai-reporter" }, `článek k ${gameWeek}. kolu ligy ${leagueId} už existuje, přeskakuji`);
    return;
  }

  // 2. Individuální statistiky
  const matchIds = matchRows.results.map((m) => m.id as string);
  const placeholders = matchIds.map(() => "?").join(",");

  // 2b. Autobusy se sváženými fanoušky (volitelný flavor pro AI reportéra)
  const busRows = await db.prepare(
    `SELECT bs.match_id, bs.attendees_brought, v.name as village_name
     FROM bus_subsidies bs
     JOIN villages v ON bs.source_village_id = v.id
     WHERE bs.match_id IN (${placeholders}) AND bs.attendees_brought IS NOT NULL`,
  ).bind(...matchIds).all<{ match_id: string; attendees_brought: number; village_name: string }>()
    .catch((e) => { logger.warn({ module: "ai-reporter" }, "load bus subsidies", e); return { results: [] as Array<{ match_id: string; attendees_brought: number; village_name: string }> }; });
  const busesByMatch: Record<string, Array<{ village: string; attendees: number }>> = {};
  for (const b of busRows.results) {
    if (!busesByMatch[b.match_id]) busesByMatch[b.match_id] = [];
    busesByMatch[b.match_id].push({ village: b.village_name, attendees: b.attendees_brought });
  }

  // 2c. VIP na tribuně — pozvaní představitelé obce, kteří dorazili
  const vipRows = await db.prepare(
    `SELECT vi.match_id, vi.team_id, vo.first_name, vo.last_name, vo.role, vo.personality,
            t.name as team_name
     FROM village_invitations vi
     JOIN village_officials vo ON vo.id = vi.official_id
     JOIN teams t ON t.id = vi.team_id
     WHERE vi.match_id IN (${placeholders}) AND vi.status = 'attended'`,
  ).bind(...matchIds).all<{
    match_id: string; team_id: string; first_name: string; last_name: string;
    role: string; personality: string; team_name: string;
  }>().catch((e) => { logger.warn({ module: "ai-reporter" }, "load VIPs", e); return { results: [] as Array<{ match_id: string; team_id: string; first_name: string; last_name: string; role: string; personality: string; team_name: string }> }; });
  const ROLE_LABEL: Record<string, string> = {
    starosta: "starosta", mistostarosta: "místostarosta",
    zastupitel_1: "zastupitel", zastupitel_2: "zastupitel",
  };
  const vipsByMatch: Record<string, string[]> = {};
  for (const v of vipRows.results) {
    if (!vipsByMatch[v.match_id]) vipsByMatch[v.match_id] = [];
    vipsByMatch[v.match_id].push(
      `${ROLE_LABEL[v.role] ?? "zastupitel"} ${v.first_name} ${v.last_name} (host ${v.team_name}, ${v.personality})`,
    );
  }

  const statsRows = await db.prepare(
    `SELECT mps.match_id, mps.goals, mps.assists, mps.yellow_cards, mps.red_cards, mps.rating,
            COALESCE(p.first_name, dp.first_name) as first_name,
            COALESCE(p.last_name, dp.last_name) as last_name,
            t.name as team_name
     FROM match_player_stats mps
     LEFT JOIN players p ON mps.player_id = p.id
     LEFT JOIN departed_players dp ON mps.player_id = dp.id
     JOIN teams t ON mps.team_id = t.id
     WHERE mps.match_id IN (${placeholders})
     ORDER BY mps.rating DESC`
  ).bind(...matchIds).all();

  // 3. Tabulka po kole
  const standingsAfter = await calculateStandings(db, leagueId);

  // Jména týmů pro tabulku
  const teamNames = await db.prepare(
    "SELECT id, name FROM teams WHERE league_id = ?"
  ).bind(leagueId).all();
  const nameMap: Record<string, string> = {};
  for (const t of teamNames.results) nameMap[t.id as string] = t.name as string;

  // === Sestavení promptu ===

  // Výsledky
  const resultLines: string[] = [];
  for (const m of matchRows.results) {
    const homeName = m.home_name as string;
    const awayName = m.away_name as string;
    const homeVillage = m.home_village as string | null;
    const awayVillage = m.away_village as string | null;
    const hs = m.home_score as number;
    const as_ = m.away_score as number;
    const weather = WEATHER_CZ[(m.weather as string) ?? ""] ?? (m.weather as string);
    const attendance = m.attendance as number | null;
    const stadium = m.stadium_name as string | null;

    // Góly z events
    let events: MatchEvent[] = [];
    try { events = JSON.parse((m.events as string) ?? "[]"); } catch (e) { logger.warn({ module: "ai-reporter" }, "parse match events", e); }
    const goals = events.filter((e) => e.type === "goal");
    const cards = events.filter((e) => e.type === "card");

    const goalStr = goals.length > 0
      ? goals.map((g) => `${g.playerName} ${g.minute}'`).join(", ")
      : "bez gólů";
    const cardStr = cards.length > 0
      ? cards.map((c) => `${c.playerName} (${c.detail === "red" ? "ČK" : "ŽK"})`).join(", ")
      : "";

    const homeFlavor = homeVillage ? VILLAGE_FLAVOR[homeVillage] : null;
    const awayFlavor = awayVillage ? VILLAGE_FLAVOR[awayVillage] : null;
    const homeDesc = homeFlavor ? ` (${homeVillage} ${homeFlavor})` : homeVillage ? ` (${homeVillage})` : "";
    const awayDesc = awayFlavor ? ` (${awayVillage} ${awayFlavor})` : awayVillage ? ` (${awayVillage})` : "";

    let line = `${homeName}${homeDesc} ${hs}:${as_} ${awayName}${awayDesc}, góly: ${goalStr}`;
    if (cardStr) line += `; karty: ${cardStr}`;
    if (attendance) line += `; diváků: ${attendance}`;
    if (stadium) line += `; stadion: ${stadium}`;
    if (weather) line += `; počasí: ${weather}`;
    const buses = busesByMatch[m.id as string];
    if (buses && buses.length > 0) {
      const busStr = buses.map((b) => `${b.village} (${b.attendees})`).join(", ");
      line += `; svezeno autobusem: ${busStr}`;
    }
    const vips = vipsByMatch[m.id as string];
    if (vips && vips.length > 0) {
      line += `\n  • VIP na tribuně (zmiň alespoň jednou v reportu): ${vips.join("; ")}`;
    }
    // Flavor facts o obcích — AI je smí občas zmínit pro místní kolorit
    const parseFacts = (raw: unknown): string[] => {
      if (!raw || typeof raw !== "string") return [];
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
      } catch (e) {
        logger.warn({ module: "ai-reporter" }, "parse flavor_facts", e);
        return [];
      }
    };
    const homeFacts = parseFacts(m.home_facts);
    const awayFacts = parseFacts(m.away_facts);
    if (homeFacts.length > 0 && homeVillage) {
      line += `\n  • zajímavosti ${homeVillage}: ${homeFacts.slice(0, 3).join(" / ")}`;
    }
    if (awayFacts.length > 0 && awayVillage) {
      line += `\n  • zajímavosti ${awayVillage}: ${awayFacts.slice(0, 3).join(" / ")}`;
    }

    // Vztah trenérů — feudy a kamarádství jsou koření reportu
    try {
      const { getRelationPromptContext } = await import("../community/manager-relations");
      const rel = await getRelationPromptContext(db, m.home_team_id as string, m.away_team_id as string);
      if (rel?.family) line += `\n  • ${rel.family} → bratrské derby, klidně to v reportu zmiň`;
      if (rel && (rel.heat >= 30 || Math.abs(rel.respect) >= 30)) {
        line += `\n  • vztah trenérů: ${rel.label}${rel.moments.length ? ` — nedávno: ${rel.moments.slice(0, 2).join("; ")}` : ""} → klidně to v reportu okomentuj (slovně, NIKDY necituj číselné hodnoty vztahu)`;
      }
    } catch (e) {
      logger.warn({ module: "ai-reporter" }, "load relation ctx", e);
    }

    resultLines.push(line);
  }

  // Tabulka s pohybem
  const beforePosMap: Record<string, number> = {};
  for (const s of standingsBefore) beforePosMap[s.teamId] = s.pos;

  const tableLines: string[] = [];
  for (const s of standingsAfter) {
    const name = nameMap[s.teamId] ?? s.teamId;
    const prevPos = beforePosMap[s.teamId] ?? s.pos;
    const diff = prevPos - s.pos;
    const arrow = diff > 0 ? `↑${diff}` : diff < 0 ? `↓${Math.abs(diff)}` : "=";
    tableLines.push(`${s.pos}. ${name} ${s.points} bodů, ${s.played} zápasů, skóre ${s.gf}:${s.ga} (${arrow})`);
  }

  // Zajímavosti
  const highlights: string[] = [];

  // Top rating
  const topRated = statsRows.results.filter((r) => (r.rating as number) >= 7.5).slice(0, 3);
  for (const r of topRated) {
    highlights.push(`${r.first_name} ${r.last_name} (${r.team_name}), rating ${(r.rating as number).toFixed(1)}, ${r.goals} gólů, ${r.assists} asistencí`);
  }

  // Hattrick
  const hatTricks = statsRows.results.filter((r) => (r.goals as number) >= 3);
  for (const h of hatTricks) {
    highlights.push(`HATTRICK: ${h.first_name} ${h.last_name} (${h.team_name}) ${h.goals} gólů!`);
  }

  // Červené karty
  const redCards = statsRows.results.filter((r) => (r.red_cards as number) > 0);
  for (const rc of redCards) {
    highlights.push(`Červená karta: ${rc.first_name} ${rc.last_name} (${rc.team_name})`);
  }

  // Kompletní seznam hráčů, kteří hráli (jediný povolený zdroj jmen)
  const playerLines: string[] = [];
  for (const r of statsRows.results) {
    const parts: string[] = [];
    const goals = r.goals as number;
    const assists = r.assists as number;
    const yc = r.yellow_cards as number;
    const rc = r.red_cards as number;
    const rating = r.rating as number;
    if (goals > 0) parts.push(`${goals}g`);
    if (assists > 0) parts.push(`${assists}a`);
    if (yc > 0) parts.push(`ŽK`);
    if (rc > 0) parts.push(`ČK`);
    parts.push(`rating ${rating.toFixed(1)}`);
    playerLines.push(`${r.first_name} ${r.last_name} (${r.team_name}): ${parts.join(", ")}`);
  }

  // Celebrity info — check if any celebrities played in this round
  const celebPlayers = await db.prepare(
    `SELECT p.first_name, p.last_name, p.personality, t.name as team_name
     FROM players p JOIN teams t ON p.team_id = t.id
     WHERE p.is_celebrity = 1 AND t.league_id = ?`
  ).bind(leagueId).all().catch((e) => { logger.warn({ module: "ai-reporter" }, "fetch celebrities", e); return { results: [] }; });

  const celebLines: string[] = [];
  for (const cp of celebPlayers.results) {
    const pers = (() => { try { return JSON.parse(cp.personality as string); } catch { return {}; } })();
    const tierLabels: Record<string, string> = {
      S: "bývalý reprezentant, legenda české kopané",
      A: "bývalý prvoligový hráč",
      B: "bývalý druholigový hráč",
      C: "bývalý krajský přeborník",
    };
    const typeLabels: Record<string, string> = {
      legend: tierLabels[pers.celebrityTier] ?? "bývalý profesionál",
      fallen_star: "bývalý prvoligový talent, který propadl alkoholu a vrátil se do okresu",
      glass_man: "talentovaný profík, který musel kvůli chronickým zraněním opustit profi fotbal",
    };
    const label = typeLabels[pers.celebrityType] ?? "známý fotbalista";
    // Check if this player has stats in this round
    const celebStat = statsRows.results.find((s) =>
      s.first_name === cp.first_name && s.last_name === cp.last_name
    );
    if (celebStat) {
      celebLines.push(`CELEBRITA HRÁLA: ${cp.first_name} ${cp.last_name} (${cp.team_name}) ${label}. Rating: ${(celebStat.rating as number).toFixed(1)}, góly: ${celebStat.goals}, asistence: ${celebStat.assists}. Zdůrazni jeho účast, je to velká událost pro celý okres!`);
    } else {
      celebLines.push(`CELEBRITA NEHRÁLA: ${cp.first_name} ${cp.last_name} (${cp.team_name}) ${label}. V tomto kole chyběl. Zmiň to s humorem (typické pro celebrity).`);
    }
  }

  // Get league info for context
  const leagueInfo = await db.prepare("SELECT name, district FROM leagues WHERE id = ?")
    .bind(leagueId).first<{ name: string; district: string }>().catch((e) => { logger.warn({ module: "ai-reporter" }, "fetch league info", e); return null; });
  const district = leagueInfo?.district ?? "Prachatice";
  const leagueName = leagueInfo?.name ?? "Okresní přebor";
  const isPraha = district === "Praha";

  const localFlavor = isPraha
    ? "Používej pražský městský kolorit, zmiňuj městské části, tramvaje, hospody, pražskou atmosféru. Piš jako pražský sportovní reportér."
    : `Používej místní kolorit, zmiňuj obce a jejich charakter. Ráz okresu: ${districtCharacter(district)}. Piš jako reportér co zná každého v okrese.`;

  const prompt = `Jsi sportovní redaktor ${isPraha ? "pražského" : "okresního"} zpravodaje${isPraha ? "" : ` okresu ${baseDistrict(district)}`}. Napiš článek o ${gameWeek}. kole ${druhyPad(leagueName)}.

VÝSLEDKY ${gameWeek}. KOLA:
${resultLines.join("\n")}

TABULKA PO ${gameWeek}. KOLE:
${tableLines.join("\n")}

ZAJÍMAVOSTI:
${highlights.length > 0 ? highlights.join("\n") : "Žádné výrazné individuální výkony"}
${celebLines.length > 0 ? "\nCELEBRITY V SOUTĚŽI:\n" + celebLines.join("\n") : ""}

HRÁČI, KTEŘÍ V KOLE HRÁLI (jediný povolený zdroj jmen — žádná jiná jména nepoužívej):
${playerLines.join("\n")}

ABSOLUTNÍ PRAVIDLA (porušení = článek je k ničemu):
- NIKDY NEVYMÝŠLEJ JMÉNA. Používej VÝHRADNĚ jména uvedená v sekci HRÁČI/ZAJÍMAVOSTI/CELEBRITY/VÝSLEDKY výše. Pokud hráč v datech není, nesmí se v článku objevit.
- NIKDY NEVYMÝŠLEJ ČÍSLA. Body, góly, asistence, skóre, návštěvnost, rating — všechno výhradně z dat výše. Pokud si nejsi jistý, číslo nezmiňuj.
- NIKDY NEVYMÝŠLEJ UDÁLOSTI. Když v datech nepíše kdo dal gól / kdo dostal kartu, neříkej kdo. Popiš zápas obecně ("domácí dominovali", "hosté otočili"), bez konkrétních jmen u vymyšlených akcí.
- Minuty gólů ber POUZE z dat ve VÝSLEDKY (formát "jméno minuta'"). Jiné minuty si nevymýšlej.

Styl:
- Piš česky, styl místního ${isPraha ? "pražského" : "okresního"} zpravodaje, 200-400 slov
- První řádek = titulek článku (bez uvozovek, bez "Titulek:")
- Zbytek = tělo článku
- Vypíchni překvapení, zajímavé výkony, vývoj tabulky
- Piš barvitě s humorem
- ${localFlavor}
- Nemusíš popsat každý zápas, vyber ty nejzajímavější
- Pokud u zápasu vidíš "svezeno autobusem: X (Y)" znamená to, že domácí klub zaplatil dopravu fanouškům z obce X (Y lidí přijelo). Zmiňuj to JEN OBČAS jako vesnický kolorit ("Z Bohumilic dorazil plný autobus", "Strejda Pepa zase přivezl partu z Vimperka"), nikdy mechanicky u každého zápasu — jen když to do článku přirozeně zapadne.
- Pokud u zápasu vidíš "VIP na tribuně: ..." znamená to, že na zápasu byl spatřen představitel obce, kterého klub pozval. ZMIŇ ho v reportu konkrétním jménem a rolí (např. "Na tribuně byl spatřen starosta Křiž" / "Místostarosta Novák potleskem ocenil výhru domácích"). Jejich osobnostní typ (sportovec/podnikatel/aktivista/tradicionalista/populista) můžeš využít k zabarvení komentáře — sportovec se rozčiluje nad faulem, podnikatel počítá tržby z bufetu, tradicionalista vzpomíná na staré časy.
- U některých zápasů vidíš "zajímavosti OBEC: ...". Jsou to reálné fakty (památky, slavní rodáci, místní tradice). Smíš je v článku **občas** zmínit pro místní kolorit, když do textu přirozeně zapadnou (např. "v obci Bohumilice, kde 1829 vyorali meteorit, dnes vyorali tři body" / "u břevnovského Hostince U Kaštanu, kde se v 19. století zakládala soc. dem., dnes domácí oslavovali výhru"). Nikdy nezmiňuj všechny fakty mechanicky a nevymýšlej souvislosti, které tam nejsou.`;

  // Generování textu — poskytovatele určuje přepínač ai_provider.
  // Bez aiCtx se chová přesně jako dřív (Gemini s předaným klíčem).
  const { generateText } = await import("../lib/ai-provider");
  const text = await generateText(
    aiCtx ?? { provider: "gemini", geminiApiKey },
    prompt,
    { maxTokens: 2048, temperature: 0.6, module: "ai-reporter" },
  );
  // Prázdná odpověď je chyba, ne hotovo: fronta článků pak zprávu zopakuje (max_retries),
  // dřív konzument vrátil done a kolo zůstalo bez článku.
  if (!text) throw new EmptyReportError("generátor vrátil prázdnou odpověď");

  // Parsování: první neprázdný řádek = headline, zbytek = body
  const lines = text.trim().split("\n").filter((l) => l.trim().length > 0);
  const headline = lines[0].replace(/^#+\s*/, "").replace(/^\*+/, "").replace(/\*+$/, "").trim();
  const body = lines.slice(1).map((l) => l.replace(/^\*+/, "").replace(/\*+$/, "").trim()).filter(Boolean).join("\n");

  if (!headline || !body) throw new EmptyReportError("z odpovědi modelu nejde vyčíst titulek a text");

  // Uložení do news. Tabulka nemá unikátní klíč na kolo, takže kontrola existence je
  // součást zápisu: dva souběžné běhy (retry fronty a ruční dogenerování) uloží jeden článek.
  const inserted = await db.prepare(
    `INSERT INTO news (id, league_id, type, headline, body, game_week, created_at)
     SELECT ?, ?, 'ai_report', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
      WHERE NOT EXISTS (${ROUND_REPORT_EXISTS_SQL})`
  ).bind(crypto.randomUUID(), leagueId, headline, body, gameWeek, leagueId, gameWeek, roundDay).run();
  if ((inserted.meta?.changes ?? 0) === 0) {
    logger.info({ module: "ai-reporter" }, `článek k ${gameWeek}. kolu ligy ${leagueId} mezitím uložil jiný běh`);
    return;
  }

  logger.info({ module: "ai-reporter" }, `AI report generated for game week ${gameWeek}: "${headline}"`);

  // Rozesílka „vyšel článek" všem v lize zrušena: trenér s ní nic nedělal
  // a zaplňovala telefon (přes sedmdesát zpráv na účet z pěti různých míst).
  // Že vyšel článek, se neoznamuje nijak. Zpravodaj je čtení na kdykoliv.
}
