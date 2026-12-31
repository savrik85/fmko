/**
 * Recap konce sezóny — per-tým snapshot pro obrazovku, co manažerovi naskočí
 * po přihlášení po přelomu sezóny.
 *
 * Departures se zachytí během fáze departures (captureDepartures), zbytek
 * (umístění, odměna, ocenění, trofej, statistiky) sestaví buildTeamRecap
 * ve fázi recap z league_history (jeden archivní zdroj) + transactions.
 */

import { logger } from "../lib/logger";
import type { TeamDeparturesResult } from "./season-departures";
import { createRng } from "../generators/rng";
import { generateInjury } from "../injuries/injury-generator";
import { injuryPronenessOf } from "../injuries/proneness";
import { summerWeightStatements, type SummerEvent } from "./body-drift";
import { overallRatingFromFlat } from "../skills/generator";
import { calculateStandings } from "../stats/standings";

const M = "season-recap";

function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

/** Zachytí odchody týmu do recap snapshotu (volá fáze departures). */

/** Kolik bodů přidá letní příprava do výdrže a síly. */
const LETNI_BONUS = 2;

/**
 * Připraví zápisy pro trvalý fyzický bonus z letní přípravy.
 *
 * Výdrž a síla žijí ve dvou kopiích — `physical` je zdroj pro profil, zápasový engine
 * i trénink, `skills` je to, z čeho `overallRatingFromFlat` počítá hodnocení. Zapisuje se
 * do obou naráz, jinak se zase rozejdou. Bonus respektuje `skills_max`: nad svůj potenciál
 * hráč přes léto nevyroste.
 */
export async function pripravFyzickyBonus(
  db: D1Database,
  playerId: string,
  stmts: D1PreparedStatement[],
): Promise<void> {
  const row = await db.prepare(
    "SELECT position, skills, physical, skills_max, hidden_talent FROM players WHERE id = ?",
  ).bind(playerId).first<{
    position: string; skills: string; physical: string | null;
    skills_max: string | null; hidden_talent: number | null;
  }>().catch((e) => { logger.warn({ module: M }, "load player for summer bonus", e); return null; });
  if (!row) return;

  const rozparsuj = (text: string | null | undefined): Record<string, unknown> => {
    if (!text) return {};
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch (e) {
      logger.warn({ module: M }, "parse player json for summer bonus", e);
      return {};
    }
  };
  const skills = rozparsuj(row.skills);
  const physical = rozparsuj(row.physical);
  const stropy = rozparsuj(row.skills_max);

  const strop = (attr: string): number => {
    const z = stropy[attr];
    if (z && typeof z === "object" && typeof (z as { maxPotential?: unknown }).maxPotential === "number") {
      return (z as { maxPotential: number }).maxPotential;
    }
    // Starší záznamy drží ve `skills_max` holé číslo místo objektu.
    if (typeof z === "number") return z;
    return 99;
  };

  for (const attr of ["stamina", "strength"]) {
    const dnes = typeof physical[attr] === "number" ? (physical[attr] as number)
      : typeof skills[attr] === "number" ? (skills[attr] as number) : 50;
    const nova = Math.min(strop(attr), dnes + LETNI_BONUS);
    physical[attr] = nova;
    skills[attr] = nova;
  }

  const rating = overallRatingFromFlat(
    row.position, skills, physical, row.hidden_talent ?? 0, stropy,
  );
  // `null` = hráč nemá dost vyplněných atributů; hodnocení se pak nedotýkáme, stejně
  // jako to dělá denní tick.
  const sloupceRatingu = rating !== null ? ", overall_rating = ?" : "";
  const zapis = db.prepare(
    `UPDATE players SET skills = ?, physical = ?,
            life_context = json_set(life_context, '$.condition', 100)${sloupceRatingu}
      WHERE id = ?`,
  );
  stmts.push(rating !== null
    ? zapis.bind(JSON.stringify(skills), JSON.stringify(physical), Math.max(1, rating), playerId)
    : zapis.bind(JSON.stringify(skills), JSON.stringify(physical), playerId));
}

export async function captureDepartures(
  db: D1Database,
  teamId: string,
  seasonNumber: number,
  result: TeamDeparturesResult,
): Promise<void> {
  const existing = await db.prepare("SELECT data FROM season_recap WHERE team_id = ? AND season_number = ?")
    .bind(teamId, seasonNumber).first<{ data: string }>()
    .catch((e) => { logger.warn({ module: M }, "load recap for departures", e); return null; });
  const data = parseJson<Record<string, unknown>>(existing?.data, {});
  data.departures = result.departures.map((d) => ({ name: d.name, age: d.age, position: d.position, kind: d.kind, reason: d.reason, wasCaptain: d.wasCaptain }));
  data.agedCount = result.agedCount;
  data.playerDev = { improved: result.dev.improved, declined: result.dev.declined };
  data.manager = result.dev.manager;
  data.decision = result.duels.length > 0 ? { duels: result.duels, veterans: result.veterans } : null;
  await db.prepare(
    "INSERT INTO season_recap (team_id, season_number, data, seen) VALUES (?, ?, ?, 0) ON CONFLICT(team_id, season_number) DO UPDATE SET data = excluded.data",
  ).bind(teamId, seasonNumber, JSON.stringify(data)).run()
    .catch((e) => logger.warn({ module: M }, "upsert departures", e));
}

interface U21Recap { position: number; totalTeams: number; reward: number; minutesBonus: number }

/** Kde skončila U21 klubu a kolik za to přišlo. `null`, když klub U21 nemá nebo letos nehrála. */
async function loadU21Recap(db: D1Database, teamId: string, seasonNumber: number): Promise<U21Recap | null> {
  const youth = await db.prepare("SELECT id, league_id FROM teams WHERE parent_team_id = ? AND team_type = 'u21' AND league_id IS NOT NULL")
    .bind(teamId).first<{ id: string; league_id: string }>();
  if (!youth) return null;
  const standings = await calculateStandings(db, youth.league_id, seasonNumber);
  const own = standings.find((s) => s.teamId === youth.id);
  if (!own || own.played === 0) return null;
  const paid = await db.prepare("SELECT reference_id, amount FROM transactions WHERE reference_id IN (?, ?)")
    .bind(`season-${seasonNumber}-u21rwd-${teamId}`, `season-${seasonNumber}-u21min-${teamId}`).all<{ reference_id: string; amount: number }>();
  const amountOf = (key: string) => paid.results.find((r) => r.reference_id === `season-${seasonNumber}-${key}-${teamId}`)?.amount ?? 0;
  return { position: own.pos, totalTeams: standings.length, reward: amountOf("u21rwd"), minutesBonus: amountOf("u21min") };
}

interface StandingRow { pos: number; teamId: string; teamName: string }
interface BestElevenEntry { playerId: string; name: string; position: string; teamName: string }

/** Sestaví kompletní recap pro lidský tým (volá fáze recap, PŘED rolloverem). */
export async function buildTeamRecap(
  db: D1Database,
  teamId: string,
  leagueId: string,
  seasonNumber: number,
): Promise<void> {
  const lh = await db.prepare("SELECT final_standings, awards, season_stats FROM league_history WHERE league_id = ? AND season_number = ?")
    .bind(leagueId, seasonNumber).first<{ final_standings: string; awards: string | null; season_stats: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "load league_history", e); return null; });
  if (!lh) { logger.warn({ module: M }, `no league_history for league=${leagueId} s=${seasonNumber}`); return; }

  const finalStandings = parseJson<StandingRow[]>(lh.final_standings, []);
  const awards = parseJson<Record<string, any>>(lh.awards, {});
  const seasonStats = parseJson<Record<string, unknown>>(lh.season_stats, {});

  const team = await db.prepare("SELECT name, primary_color, secondary_color, trophies FROM teams WHERE id = ?")
    .bind(teamId).first<{ name: string; primary_color: string; secondary_color: string; trophies: string }>()
    .catch((e) => { logger.warn({ module: M }, "load team", e); return null; });
  if (!team) return;

  const leagueName = (await db.prepare("SELECT name FROM leagues WHERE id = ?").bind(leagueId).first<{ name: string }>()
    .catch((e) => { logger.warn({ module: M }, "load league name", e); return null; }))?.name ?? "Liga";

  const myEntry = finalStandings.find((s) => s.teamId === teamId);
  const pos = myEntry?.pos ?? null;
  const totalTeams = finalStandings.length;

  const rewardRow = await db.prepare("SELECT amount FROM transactions WHERE reference_id = ? LIMIT 1")
    .bind(`season-${seasonNumber}-rwd-${teamId}`).first<{ amount: number }>()
    .catch((e) => { logger.warn({ module: M }, "load reward", e); return null; });
  const reward = rewardRow?.amount ?? 0;
  const u21 = await loadU21Recap(db, teamId, seasonNumber)
    .catch((e) => { logger.warn({ module: M }, `U21 klubu ${teamId}`, e); return null; });

  // SKUTEČNÁ změna reputace z auditu, ne přepočet z pořadí. Přepočet ukazoval
  // i změnu, která se nestala — když UPDATE selhal nebo atribut narazil na strop 75.
  const repRow = await db.prepare(
    "SELECT delta FROM manager_attr_log WHERE reference_id = ? LIMIT 1",
  ).bind(`mgr-season-${seasonNumber}-${teamId}-rep`).first<{ delta: number }>()
    .catch((e) => { logger.warn({ module: M }, "load manager rep delta", e); return null; });
  const repDelta = repRow?.delta ?? 0;

  const trophies = parseJson<Array<Record<string, unknown>>>(team.trophies, []);
  const trophy = trophies.find((t) => t.seasonNumber === seasonNumber && t.leagueId === leagueId) ?? null;

  const existing = await db.prepare("SELECT data FROM season_recap WHERE team_id = ? AND season_number = ?")
    .bind(teamId, seasonNumber).first<{ data: string }>()
    .catch((e) => { logger.warn({ module: M }, "load existing recap", e); return null; });
  const prev = parseJson<Record<string, unknown>>(existing?.data, {});

  const bestEleven = (awards.bestEleven as BestElevenEntry[]) ?? [];
  const bestElevenMine = bestEleven.filter((p) => p.teamName === team.name);
  const championIsMe = awards.champion?.teamId === teamId || finalStandings[0]?.teamId === teamId;

  const extras = await buildRecapExtras(db, teamId);
  // Efekty aplikuj jen jednou — marker summerApplied v datech (řádek season_recap už existuje z fáze
  // departures, takže !existing nestačí; při retry recap fáze se marker postará o idempotenci).
  const pub = await buildPubNight(db, teamId, seasonNumber, !prev.summerApplied);

  const data = {
    seasonNumber,
    newSeasonNumber: seasonNumber + 1,
    leagueName,
    teamName: team.name,
    primaryColor: team.primary_color || "#2D5F2D",
    secondaryColor: team.secondary_color || "#FFFFFF",
    finalPos: pos,
    totalTeams,
    champion: { name: awards.champion?.name ?? finalStandings[0]?.teamName ?? "?", isMe: championIsMe },
    reward,
    u21,
    repDelta,
    departures: prev.departures ?? [],
    agedCount: prev.agedCount ?? 0,
    playerDev: prev.playerDev ?? { improved: [], declined: [] },
    manager: prev.manager ?? null,
    decision: prev.decision ?? null,
    awards: {
      playerOfSeason: awards.playerOfSeason ?? null,
      topScorer: awards.topScorer ?? null,
      managerOfSeason: awards.managerOfSeason ?? null,
      discovery: awards.discovery ?? null,
      bestEleven,
      bestElevenMine,
    },
    trophy,
    seasonStats,
    relationships: extras.relationships,
    village: extras.village,
    quote: extras.quote,
    party: pub.party,
    summer: pub.summer,
    summerApplied: true, // efekty aplikovány (marker proti dvojí aplikaci při retry recap fáze)
  };

  await db.prepare(
    "INSERT INTO season_recap (team_id, season_number, data, seen) VALUES (?, ?, ?, 0) ON CONFLICT(team_id, season_number) DO UPDATE SET data = excluded.data, seen = 0",
  ).bind(teamId, seasonNumber, JSON.stringify(data)).run()
    .catch((e) => logger.warn({ module: M }, "upsert recap", e));

  logger.info({ module: M }, `recap built team=${teamId} s=${seasonNumber} pos=${pos}`);
}

// ── Extra "lidský" obsah: vztahy trenérů, kabina, vesnice, výrok sezóny ──

function villageVerdict(favor: number): string {
  if (favor >= 72) return "Vesnice tě zbožňuje. Hospoda na tebe připíjí každý večer.";
  if (favor >= 56) return "Vesnice je spokojená, chodí fandit a nereptá.";
  if (favor >= 42) return "Vesnice mírně reptá. Pár piv u výčepu padlo i na tvůj účet.";
  return "Vesnice je zklamaná. U výčepu se hučí, že to chce změnu.";
}

async function teamAndManager(db: D1Database, teamId: string): Promise<{ name: string; mgr: string | null; mgrIsAi: boolean }> {
  const r = await db.prepare("SELECT t.name AS name, m.name AS mgr, m.user_id AS mgr_user_id FROM teams t LEFT JOIN managers m ON m.team_id = t.id AND m.user_id = t.user_id WHERE t.id = ?")
    .bind(teamId).first<{ name: string; mgr: string | null; mgr_user_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "team+manager", e); return null; });
  return { name: r?.name ?? "?", mgr: r?.mgr ?? null, mgrIsAi: r?.mgr_user_id === "ai" };
}

async function computeClubFact(db: D1Database, teamId: string): Promise<string | null> {
  const pair = async (types: string[]) => db.prepare(
    `SELECT pa.first_name || ' ' || pa.last_name AS a, pb.first_name || ' ' || pb.last_name AS b
     FROM relationships r JOIN players pa ON pa.id = r.player_a_id JOIN players pb ON pb.id = r.player_b_id
     WHERE r.type IN (${types.map(() => "?").join(",")}) AND pa.team_id = ? AND pb.team_id = ? LIMIT 1`,
  ).bind(...types, teamId, teamId).first<{ a: string; b: string }>()
    .catch((e) => { logger.warn({ module: M }, "club fact pair", e); return null; });

  const rivals = await pair(["rivals"]);
  if (rivals) return `V kabině to jiskří: ${rivals.a} a ${rivals.b} se nemůžou ani cítit, a přitom hrají za stejný dres.`;
  const fam = await pair(["brothers", "father_son"]);
  if (fam) return `Rodinná firma: ${fam.a} a ${fam.b} nastupují bok po boku.`;
  const drink = await db.prepare(
    `SELECT COUNT(*) AS c FROM relationships r JOIN players pa ON pa.id = r.player_a_id JOIN players pb ON pb.id = r.player_b_id
     WHERE r.type = 'drinking_buddies' AND pa.team_id = ? AND pb.team_id = ?`,
  ).bind(teamId, teamId).first<{ c: number }>()
    .catch((e) => { logger.warn({ module: M }, "club fact drink", e); return null; });
  if ((drink?.c ?? 0) > 0) return `Po zápase plno: v kádru ${drink!.c} ${drink!.c === 1 ? "dvojice nerozlučných parťáků" : drink!.c < 5 ? "dvojice nerozlučných parťáků" : "dvojic nerozlučných parťáků"} na pivo.`;
  return null;
}

async function buildRecapExtras(db: D1Database, teamId: string) {
  // 1) Vztahy trenérů (manager_relations) — rival (heat) + spojenec (respect)
  const rels = await db.prepare("SELECT team_a_id, team_b_id, respect, heat, history FROM manager_relations WHERE team_a_id = ? OR team_b_id = ?")
    .bind(teamId, teamId).all<{ team_a_id: string; team_b_id: string; respect: number; heat: number; history: string }>()
    .catch((e) => { logger.warn({ module: M }, "load relations", e); return { results: [] as any[] }; });

  let rivalRow: { other: string; heat: number; history: string } | null = null;
  let allyRow: { other: string; respect: number } | null = null;
  for (const r of rels.results) {
    const other = r.team_a_id === teamId ? r.team_b_id : r.team_a_id;
    if (r.heat > 0 && (!rivalRow || r.heat > rivalRow.heat)) rivalRow = { other, heat: r.heat, history: r.history };
    if (r.respect > 0 && (!allyRow || r.respect > allyRow.respect)) allyRow = { other, respect: r.respect };
  }

  // coachIsAi: web za jméno trenéra přidá štítek „(AI)“.
  let rival: { teamName: string; managerName: string | null; coachIsAi: boolean; heat: number; moment: string | null; verdict: string } | null = null;
  if (rivalRow) {
    const n = await teamAndManager(db, rivalRow.other);
    let moment: string | null = null;
    try { const h = JSON.parse(rivalRow.history) as { text: string }[]; if (h.length) moment = h[h.length - 1].text; } catch (e) {
      logger.warn({ module: M }, "rival history", e);
      moment = null;
    }
    const verdict = rivalRow.heat >= 40 ? "Krev by tekla proudem." : rivalRow.heat >= 20 ? "Pořádná řežba." : "Lehké pošťuchování.";
    rival = { teamName: n.name, managerName: n.mgr, coachIsAi: n.mgrIsAi, heat: rivalRow.heat, moment, verdict };
  }
  let ally: { teamName: string; managerName: string | null; coachIsAi: boolean; respect: number } | null = null;
  if (allyRow) {
    const n = await teamAndManager(db, allyRow.other);
    ally = { teamName: n.name, managerName: n.mgr, coachIsAi: n.mgrIsAi, respect: allyRow.respect };
  }

  // 2) Kabina (coach_relationship) — miláček + černá ovce (jen když je rozdíl výrazný)
  const squad = await db.prepare("SELECT first_name || ' ' || last_name AS name, position, coach_relationship AS cr FROM players WHERE team_id = ? AND status = 'active'")
    .bind(teamId).all<{ name: string; position: string; cr: number }>()
    .catch((e) => { logger.warn({ module: M }, "load squad rel", e); return { results: [] as any[] }; });
  let favorite: { name: string; position: string; value: number } | null = null;
  let blackSheep: { name: string; position: string; value: number } | null = null;
  if (squad.results.length > 0) {
    const sorted = [...squad.results].sort((a, b) => b.cr - a.cr);
    const top = sorted[0], bot = sorted[sorted.length - 1];
    if (top.cr >= 60) favorite = { name: top.name, position: top.position, value: top.cr };
    if (bot.cr <= 40) blackSheep = { name: bot.name, position: bot.position, value: bot.cr };
  }

  // 3) Klubová historka (relationships)
  const clubFact = await computeClubFact(db, teamId);

  // 4) Vesnice (village_team_favor)
  const v = await db.prepare("SELECT vt.favor AS favor, vv.name AS name FROM village_team_favor vt JOIN teams t ON t.id = vt.team_id JOIN villages vv ON vv.id = t.village_id WHERE vt.team_id = ? AND vt.official_id IS NULL LIMIT 1")
    .bind(teamId).first<{ favor: number; name: string }>()
    .catch((e) => { logger.warn({ module: M }, "load village favor", e); return null; });
  const village = v ? { name: v.name, favor: v.favor, verdict: villageVerdict(v.favor) } : null;

  // 5) Výrok sezóny (z odpovězeného trenérského rozhovoru)
  let quote: { question: string; text: string } | null = null;
  // Jen předzápasový rozhovor — bez filtru by se do ohlédnutí dostala odpověď
  // z pozápasového nebo z loňského sezónního.
  const qi = await db.prepare("SELECT questions, answers FROM coach_interviews WHERE team_id = ? AND kind = 'pre_match' AND status = 'answered' AND answers IS NOT NULL ORDER BY created_at DESC LIMIT 1")
    .bind(teamId).first<{ questions: string; answers: string }>()
    .catch((e) => { logger.warn({ module: M }, "load quote", e); return null; });
  if (qi) {
    try {
      const qs = JSON.parse(qi.questions) as string[];
      const as = JSON.parse(qi.answers) as string[];
      let bi = -1;
      for (let i = 0; i < as.length; i++) { if ((as[i] ?? "").trim().length > (bi >= 0 ? (as[bi] ?? "").length : 2)) bi = i; }
      if (bi >= 0 && (as[bi] ?? "").trim()) quote = { question: qs[bi] ?? "", text: as[bi].trim() };
    } catch (e) { logger.warn({ module: M }, "parse quote", e); }
  }

  return { relationships: { rival, ally, favorite, blackSheep, clubFact }, village, quote };
}

// ── Závěrečná v hospodě + Co se stalo přes léto ──

function pubSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const PARTY_SCENES = [
  "{p} a {p2} se servali o poslední topinku u výčepu. Smírčí pivo to naštěstí vyřešilo.",
  "Předseda se po čtvrtém pivu postavil na židli a slíbil příští rok titul. Nikdo mu nevěřil, ale tleskalo se.",
  "{p} celý večer balil servírku Marušku. Maruška balila {p2}.",
  "Stoper {p} usnul na záchodě, ráno ho našla uklízečka. Prý spal jak nemluvně.",
  "Brankář vyzval celou hospodu na panáky. Sám to nezvládl jako první.",
  "{p} vytáhl foťák na teamovku. Půlka mužstva už nestála rovně.",
  "Došlo pivo. Hospodský poslal {p} pro soudek, vrátil se za hodinu a bez soudku.",
  "Kapitán pronesl dojemný proslov o partě, v půlce se rozbrečel a objímal i soupeře, co tam zabloudil.",
  "{p} se s {p2} vsadil, kdo dřív sní deset utopenců. Vyhrál místní sanitář.",
  "Diskotéka skončila, když {p} pustil z repráku hymnu klubu a nutil všechny zpívat.",
];

// Jen události s REÁLNÝM, aplikovatelným dopadem (fit → +síla/kondice, rusty → −kondice, injury → zranění).
const SUMMER_EVENTS: { text: string; effect: "injury" | "fit" | "rusty" }[] = [
  // ── Zranění (opravdové zranění na start sezóny) ──
  { text: "{p} spadl v práci z lešení, sezónu začne v sádře.", effect: "injury" },
  { text: "{p} si o pauze zlomil ruku na kole. Chvíli bude mimo hru.", effect: "injury" },
  { text: "{p} si na dovolené natáhl sval při plážovém fotbálku.", effect: "injury" },
  { text: "{p} pochroumal koleno při skoku z lodě do moře v Chorvatsku.", effect: "injury" },
  { text: "{p} spadl z traktoru při senoseči, sezónu začne o berlích.", effect: "injury" },
  { text: "{p} se na srazu spolužáků porval o kulečník a odnesl to rameno.", effect: "injury" },
  { text: "{p} přebral na pouti a spadl z kolotoče. Otřes mozku a pauza.", effect: "injury" },
  { text: "{p} si na brigádě u strejdy usekl málem prst cirkulárkou. Naštěstí jen šití.", effect: "injury" },
  // ── Mimo formu (nízká kondice na start, dotrénuje se) ──
  { text: "{p} přibral přes léto pět kilo na grilovačkách. Trenér zuří, {p} mlčí.", effect: "rusty" },
  { text: "{p}ovi se narodil syn, noci nespí a na trénink dochodí jako náměsíčník.", effect: "rusty" },
  { text: "{p} se přes léto oženil, žena mu zatrhla tréninky. Přišel o formu.", effect: "rusty" },
  { text: "{p} si otevřel hospodu a od té doby má formu spíš u výčepu než na hřišti.", effect: "rusty" },
  { text: "{p} strávil léto na chatě u piva a grilu. Břicho mluví za vše.", effect: "rusty" },
  { text: "{p} celé léto jen rybařil, klid maximální, pohyb žádný.", effect: "rusty" },
  { text: "{p} objížděl svatby jako svědek. Každý víkend jiná, každé ráno kocovina.", effect: "rusty" },
  { text: "{p} si koupil gauč a Netflix a od té doby ho venku nikdo neviděl.", effect: "rusty" },
  // ── V kondici (trvalý fyzický boost + čerstvá kondice) ──
  { text: "{p} celé léto makal na stavbě a nabral sílu jak medvěd, přijde nabušený.", effect: "fit" },
  { text: "{p} si pořídil štěně a teď chodí na ranní výběhy. Kondička jako nikdy.", effect: "fit" },
  { text: "{p} přes léto dřel v posilovně a vrací se výrazně silnější.", effect: "fit" },
  { text: "{p} rozjel nohejbal v hospodě a chytil formu života.", effect: "fit" },
  { text: "{p} přes léto sekal dřevo na zimu, ruce má jak lopaty.", effect: "fit" },
  { text: "{p} jezdil celé léto na kole do práce, 30 km denně. Plíce jak měch.", effect: "fit" },
  { text: "{p} pomáhal tchánovi na poli od rána do večera, síla jako býk.", effect: "fit" },
  { text: "{p} chodil celé léto plavat do rybníka. Kondice vzorová.", effect: "fit" },
  { text: "{p} zhubl s partou z vesnice na společném běhání a je zpátky ve formě.", effect: "fit" },
];

interface PubSquad { id: string; name: string; position: string; age: number; alcohol: number; injuryProneness: number; weight: number | null }

async function buildPubNight(db: D1Database, teamId: string, seasonNumber: number, applyEffects = false) {
  const rng = createRng(pubSeed(`${teamId}:s${seasonNumber}:pub`));

  const squadRes = await db.prepare(
    "SELECT id, first_name, last_name, position, age, personality, physical FROM players WHERE team_id = ? AND status = 'active'",
  ).bind(teamId).all<{ id: string; first_name: string; last_name: string; position: string; age: number; personality: string; physical: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "pub load squad", e); return { results: [] as any[] }; });
  const squad: PubSquad[] = squadRes.results.map((p) => {
    let alcohol = 30;
    let injuryProneness = 50;
    let weight: number | null = null;
    try {
      const pe = JSON.parse(p.personality || "{}");
      const ph = JSON.parse(p.physical || "{}");
      if (typeof pe.alcohol === "number") alcohol = pe.alcohol;
      injuryProneness = injuryPronenessOf(ph, pe);
      if (typeof ph.weight === "number") weight = ph.weight;
    } catch (e) {
      logger.warn({ module: M }, "pub squad json", e);
    }
    return { id: p.id, name: `${p.first_name} ${p.last_name}`, position: p.position, age: p.age, alcohol, injuryProneness, weight };
  });
  if (squad.length === 0) return { party: null, summer: [] as { name: string; text: string; effect: string | null }[] };
  const nameOf = (id: string) => squad.find((s) => s.id === id)?.name ?? null;

  // Statistické agregace sezóny (karty, hodnocení, zápasy)
  const statRes = await db.prepare(
    `SELECT mps.player_id AS pid, SUM(mps.yellow_cards) AS y, SUM(mps.red_cards) AS r, COUNT(*) AS apps, AVG(mps.rating) AS ar
     FROM match_player_stats mps
     JOIN matches m ON m.id = mps.match_id
     JOIN season_calendar sc ON sc.id = m.calendar_id
     WHERE mps.team_id = ? AND m.status = 'simulated' AND sc.season_number = ?
     GROUP BY mps.player_id`,
  ).bind(teamId, seasonNumber).all<{ pid: string; y: number; r: number; apps: number; ar: number }>()
    .catch((e) => { logger.warn({ module: M }, "pub load stats", e); return { results: [] as any[] }; });
  const stats = statRes.results.filter((s) => nameOf(s.pid));

  const awards: { title: string; emoji: string; playerName: string; detail: string }[] = [];
  // Král žlutých
  const yellowKing = [...stats].filter((s) => (s.y ?? 0) > 0).sort((a, b) => b.y - a.y)[0];
  if (yellowKing) awards.push({ title: "Král žlutých", emoji: "🟨", playerName: nameOf(yellowKing.pid)!, detail: `${yellowKing.y} žlutých, rozhodčí ho znali jménem` });
  // Nejhorší první dotek (min průměr, alespoň 3 zápasy)
  const regulars = stats.filter((s) => (s.apps ?? 0) >= 3);
  const worstTouch = [...regulars].sort((a, b) => a.ar - b.ar)[0];
  if (worstTouch) awards.push({ title: "Nejhorší první dotek", emoji: "👎", playerName: nameOf(worstTouch.pid)!, detail: `průměr ${(worstTouch.ar ?? 0).toFixed(1)}, míč od něj odskakoval jak od plotu` });
  // Tahoun sezóny (nejvyšší průměr)
  const workhorse = [...regulars].sort((a, b) => b.ar - a.ar)[0];
  if (workhorse && (!worstTouch || workhorse.pid !== worstTouch.pid)) awards.push({ title: "Tahoun sezóny", emoji: "💪", playerName: nameOf(workhorse.pid)!, detail: `průměr ${(workhorse.ar ?? 0).toFixed(1)}, tahal to za celou kabinu` });
  // Nejdřív pod stolem (nejvyšší alkohol)
  const drinker = [...squad].sort((a, b) => b.alcohol - a.alcohol)[0];
  if (drinker && drinker.alcohol >= 40) awards.push({ title: "Nejdřív pod stolem", emoji: "🍺", playerName: drinker.name, detail: "do hymny už ho museli držet dva" });

  // Scénky — 2 různé, seeded, jména náhodných hráčů
  const scenes: { text: string }[] = [];
  const scenePool = [...PARTY_SCENES];
  for (let i = scenePool.length - 1; i > 0; i--) { const j = Math.floor(rng.random() * (i + 1)); [scenePool[i], scenePool[j]] = [scenePool[j], scenePool[i]]; }
  const pickName = () => squad[Math.floor(rng.random() * squad.length)].name;
  for (let i = 0; i < Math.min(2, scenePool.length); i++) {
    let p = pickName(), p2 = pickName(); let guard = 0;
    while (p2 === p && squad.length > 1 && guard++ < 5) p2 = pickName();
    scenes.push({ text: scenePool[i].replace(/\{p2\}/g, p2).replace(/\{p\}/g, p) });
  }

  // Co se stalo přes léto — 4 hráči, různé události
  const shuffledSquad = [...squad];
  for (let i = shuffledSquad.length - 1; i > 0; i--) { const j = Math.floor(rng.random() * (i + 1)); [shuffledSquad[i], shuffledSquad[j]] = [shuffledSquad[j], shuffledSquad[i]]; }
  const eventPool = [...SUMMER_EVENTS];
  for (let i = eventPool.length - 1; i > 0; i--) { const j = Math.floor(rng.random() * (i + 1)); [eventPool[i], eventPool[j]] = [eventPool[j], eventPool[i]]; }
  const summerRaw = shuffledSquad.slice(0, Math.min(5, shuffledSquad.length)).map((pl, i) => {
    const tmpl = eventPool[i % eventPool.length];
    return {
      id: pl.id, name: pl.name, text: tmpl.text.replace(/\{p\}/g, pl.name), effect: tmpl.effect,
      // Generátor zranění potřebuje vědět, komu se to stalo — starší a náchylnější hráč
      // dostane vážnější druh.
      age: pl.age, injuryProneness: pl.injuryProneness,
    };
  });

  // Reálný dopad na hráče (jen při 1. generování recapu — idempotence přes applyEffects).
  if (applyEffects) {
    const stmts: D1PreparedStatement[] = [];
    for (const s of summerRaw) {
      if (s.effect === "fit") {
        // Trvalý fyzický bonus (+2 síla i výdrž) + čerstvá kondice na start sezóny.
        //
        // Dřív to byl jeden json_set do `physical` se stropem 99 — dvě chyby naráz.
        // Za prvé se bonus nikdy nepropsal do `skills`, odkud `overallRatingFromFlat` čte
        // hodnocení, takže hráč viděl v profilu sílu, kterou mu rating nezapočítal.
        // Za druhé strop 99 ignoroval `skills_max`: letní příprava uměla hráče přetlačit
        // nad jeho vlastní potenciál, který mu karta rozvoje slibuje jako hranici.
        await pripravFyzickyBonus(db, s.id, stmts);
      } else if (s.effect === "rusty") {
        // Mimo formu — nízká kondice na start (postupně se dotrénuje).
        stmts.push(db.prepare("UPDATE players SET life_context = json_set(life_context, '$.condition', 58) WHERE id = ?").bind(s.id));
      } else if (s.effect === "injury") {
        // Opravdové zranění — začíná sezónu mimo hru (~12 herních dní) + nízká kondice.
        stmts.push(db.prepare("UPDATE players SET life_context = json_set(life_context, '$.condition', 45) WHERE id = ?").bind(s.id));
        // Druh zranění z generátoru, ne natvrdo 'obecne'. Generátor zná čtrnáct druhů
        // napříč deseti typy, ale nikdo ho nevolal — v produkci proto za celou historii
        // hry vznikla jen zranění typu 'obecne' a 'sval', zatímco koleno, záda, hlava,
        // žebra, achilovka, třísla ani rameno se neobjevily ANI JEDNOU.
        const { injury: druh, days: dnu } = generateInjury(rng, s.age ?? 25, s.injuryProneness ?? 50);
        stmts.push(db.prepare(
          "INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ).bind(crypto.randomUUID(), s.id, teamId, druh.type, druh.description, druh.severity, dnu, dnu));
      }
    }
    // Postava (část 2): váha se přes léto posune podle chování celého kádru.
    const gd = await db.prepare("SELECT game_date FROM teams WHERE id = ?").bind(teamId).first<{ game_date: string | null }>()
      .catch((e) => { logger.warn({ module: M }, "summer weight game_date", e); return null; });
    const events = new Map<string, SummerEvent>(summerRaw.map((s) => [
      s.id, s.effect === "fit" || s.effect === "rusty" || s.effect === "injury" ? s.effect : null,
    ]));
    const summerWeight = summerWeightStatements(db, {
      teamId, gameDate: gd?.game_date ?? new Date().toISOString(),
      players: squad.map((p) => ({ id: p.id, age: p.age, alcohol: p.alcohol, weight: p.weight })), events,
    });
    stmts.push(...summerWeight.updates);
    for (let i = 0; i < stmts.length; i += 20) await db.batch(stmts.slice(i, i + 20)).catch((e) => logger.warn({ module: M }, "apply summer effects", e));
    if (summerWeight.logs.length > 0) {
      await db.batch(summerWeight.logs).catch((e) => logger.warn({ module: M }, "summer weight log", e));
    }
  }

  const summer = summerRaw.map((s) => ({ name: s.name, text: s.text, effect: s.effect }));
  return { party: { awards, scenes }, summer };
}
