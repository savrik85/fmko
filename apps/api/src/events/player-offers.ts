/**
 * Organické nabídky hráčů — kamarád, hospodský, doporučení (dorost chodí z akademie, academy/service.ts).
 * Generují se jako between-round events a lidskému klubu přijdou jako SMS (AI klubu ne).
 */

import type { Rng } from "../generators/rng";
import { FIRSTNAMES } from "../data/czech-names";
import type { VillageInfo } from "../generators/player";
import { getDistrictDataFromDB } from "../data/districts";
import { createPlayer, levelFromCategory, MARKET_SHIFT } from "../generators/create-player";
import { shiftForRating } from "../skills/generator";
import { logger } from "../lib/logger";

const SOURCES = [
  {
    source: "pub" as const,
    senderName: "Hospodský",
    senderTitle: "Místní kontakt",
    messages: [
      "V hospodě se ozval chlápek, že by chtěl chodit kopat. Prý hrával za sousední vesnici.",
      "Jeden štamgast zná fotbalistu, co hledá nový tým. Prý je šikovný.",
      "Přišel sem jeden, že umí kopat a nemá kde hrát. Dáte mu šanci?",
      "U výčepu se představil nový host a první otázka byla, kde se tu hraje fotbal.",
      "Host od okna se ptal na trénink. Říkal, že má kopačky v autě.",
      "Ten nový, co sem chodí na oběd, prý kopal soutěžně. Zeptal jsem se za vás.",
      "Chlapi u karet doporučují jednoho známého. Míč prý neztratí, karty ano.",
      "Včera tu jeden vyprávěl, jak dával góly. Půlka možná byla pravda.",
      "Zaplatil útratu, nechal číslo a řekl, že by rád hrál. Posílám dál.",
      "Poslouchal nás, jak řešíme sestavu, a pak se přihlásil sám.",
    ],
  },
  {
    source: "youth" as const,
    senderName: "Trenér dorostu",
    senderTitle: "Mládež",
    messages: [
      "Mám tady jednoho šikovného kluka z dorostu, mohl by posílit áčko.",
      "V dorostu vyrostl zajímavý hráč, dal bych mu šanci v mužích.",
      "Jeden z mladých je připravený na přechod do mužského fotbalu.",
      "V dorostu už se nemá od koho učit. Zkusil bych ho mezi dospělými.",
      "Kluk trénuje o třídu výš než ostatní, vzal bych ho nahoru.",
      "Tenhle kluk se ptá na áčko každý týden. Myslím, že nastal čas.",
    ],
    ageRange: [16, 19] as [number, number],
  },
  {
    source: "friend" as const,
    senderName: "Kapitán",
    senderTitle: "Kapitán týmu",
    messages: [
      "Znám jednoho borce, co hrával za okres vedle. Mám se ho zeptat, jestli by nešel k nám?",
      "Můj spolužák z učňáku umí kopat. Mohl bych ho přivést na trénink?",
      "Kolega z práce je teď bez týmu a chodí běhat, jen aby nezrezivěl. Chcete ho vidět?",
      "Na turnaji proti nám hrál jeden, kterého bych radši měl vedle sebe. A je volný.",
      "Bývalý spoluhráč se vrátil do kraje a hledá partu. Za něj dám ruku do ohně.",
      "Soused hrával fotbal a už ho nebaví koukat z okna. Vezmu ho s sebou?",
      "Kámoš se rozešel s klubem i s holkou. Holku mu nenajdu, klub by šel.",
      "Potkal jsem na benzínce kluka, co nám kdysi dal dva góly. Teď nikde nehraje.",
      "Volal mi starý známý, jestli u nás není místo. Já bych ho bral.",
    ],
  },
  {
    source: "recommendation" as const,
    senderName: "Starosta",
    senderTitle: "Starosta obce",
    messages: [
      "Přistěhoval se k nám nový občan a prý hrával fotbal. Mohl by váš tým posílit.",
      "Na obci se hlásil k pobytu nový soused, prý má s fotbalem zkušenosti.",
      "Při podpisu smlouvy na popelnice se ptal, kde je tu hřiště. Zkušený hráč, prý.",
      "Koupil u nás chalupu a hledá, kde se zapojit. Hasiče odmítl, fotbal ne.",
      "Nový nájemník v obecním bytě vypadá jako sportovec a říká, že jím i je.",
      "Na schůzi se představil nový občan. Hrál prý soutěžně a chtěl by zase začít.",
      "Starší pán, ale prý ještě běhá. Bydlí u nás krátce a hledá partu.",
    ],
    ageRange: [28, 42] as [number, number],
  },
];

/** Zdroj nabídky — kdo hráče přivedl. */
export type OfferSource = (typeof SOURCES)[number]["source"];

/**
 * Komu denní tick posílá nabídky: áčkům s herním datem a okresem, lidským i AI klubům.
 * AI klub nabídku dostane stejně jako člověk, jen bez SMS (spec AI klubů 3.2); podepsat,
 * nebo odmítnout rozhodne AI trenér stejnou službou (ai-coach/player-offers.ts).
 * U21 ne — starosta i hospodský nabízejí dospělé chlapy (starosta 28–42 let) a do U21 nepatří.
 * Ruční hromadné generování v adminu U21 vynechává taky (`parent_team_id IS NULL`).
 */
export function receivesPlayerOffers(team: Record<string, unknown>): boolean {
  return team.team_type !== "u21" && !!team.game_date && !!team.village_district;
}

/**
 * Vede klub AI trenér? Jemu se nabídka nepíše. Při chybě čtení se SMS pošle jako dřív,
 * ať lidský klub o nabídku nepřijde.
 */
async function isAiClub(db: D1Database, teamId: string): Promise<boolean> {
  const row = await db.prepare("SELECT user_id FROM teams WHERE id = ?").bind(teamId).first<{ user_id: string | null }>()
    .catch((e) => { logger.warn({ module: "player-offers", teamId }, "typ klubu pro SMS o nabídce", e); return null; });
  return row?.user_id === "ai";
}

/** Věk, pro který platí cíl „4–12 bodů pod průměrem áčka". Mladší kluk vyjde slabší podle věkové křivky. */
const YOUTH_TARGET_AGE = 20;

/**
 * Posun úrovně kluka z nabídky dorostu: dvacetiletý by vyšel 4–12 bodů pod průměrem áčka,
 * mladší podle věkové křivky méně (šestnáctiletý ~78 % toho, co by měl ve dvaceti). Nikdy
 * ale hůř, než jak ho dá generátor obci bez posunu. Posun zvedá jen dnešní úroveň, strop
 * zůstává podle obce (`keepLevelCaps`), jinak by kluk ze SMS předčil placenou akademii.
 */
export function youthOfferShift(level: string, position: "GK" | "DEF" | "MID" | "FWD", squadAverage: number | null | undefined, rng: Rng): number {
  if (!squadAverage) return 0;
  return Math.max(0, shiftForRating(level, position, YOUTH_TARGET_AGE, Math.round(squadAverage) - rng.int(4, 12)));
}

/** Jak často kapitán přivede někoho, kdo jedenáctku posílí. */
export const CAPTAIN_STAR_CHANCE = 0.15;

/**
 * Posun dospělého hráče z tipu podle nejlepší jedenáctky klubu. Kapitán zná kluky, kteří
 * někde opravdu hráli: obvykle 0–10 bodů pod jedenáctkou, v 15 % nad ní. Starosta nabízí
 * staršího chlapa, slušného, ale 5–15 bodů pod jedenáctkou. Hospodský zůstává náhodou z obce.
 * Nikdy hůř než tržní posun, takže slabý klub dostane stejné hráče jako dřív.
 */
export function adultOfferShift(
  source: OfferSource, level: string, position: "GK" | "DEF" | "MID" | "FWD", age: number,
  topElevenAverage: number | null | undefined, rng: Rng,
): number {
  if (!topElevenAverage || (source !== "friend" && source !== "recommendation")) return MARKET_SHIFT;
  const top = Math.round(topElevenAverage);
  const target = source === "friend"
    ? (rng.random() < CAPTAIN_STAR_CHANCE ? top + rng.int(1, 6) : top - rng.int(0, 10))
    : top - rng.int(5, 15);
  return Math.max(MARKET_SHIFT, shiftForRating(level, position, age, target));
}

/**
 * Generate a player offer for a team. Returns null if conditions not met.
 * Called from daily-tick between-round events.
 */
export async function generatePlayerOffer(
  db: D1Database,
  rng: Rng,
  teamId: string,
  district: string,
  villageInfo: VillageInfo,
  gameDate: string,
  /** Vynutit konkrétní zdroj nabídky (jinak se losuje). Používá admin hromadné generování. */
  forceSource?: OfferSource,
  /** Admin hromadné generování: pevný věk a nabídka i klubu, který už má dvě čekající. */
  opts: { age?: number; ignorePendingLimit?: boolean } = {},
): Promise<{ offerId: string; source: string; senderName: string; senderTitle: string; message: string; playerName: string } | null> {
  // Check pending offers — max 2 at a time
  const pending = await db.prepare("SELECT COUNT(*) as cnt FROM player_offers WHERE team_id = ? AND status = 'pending'")
    .bind(teamId).first<{ cnt: number }>()
    .catch((e) => { logger.warn({ module: "player-offers", teamId }, "count pending offers", e); return { cnt: 0 }; });
  if (!opts.ignorePendingLimit && (pending?.cnt ?? 0) >= 2) return null;

  // Pick source type
  // Dorost už nechodí náhodou: kluky do dorostu nabízí trenér mládeže z vlastních žáků
  // (academy/service.ts). Zdroj `youth` zůstává jen pro ruční admin generování.
  const sourceType = (forceSource ? SOURCES.find((s) => s.source === forceSource) : undefined)
    ?? rng.pick(SOURCES.filter((s) => s.source !== "youth"));
  const ageRange = sourceType.ageRange ?? [18, 38];
  const message = rng.pick(sourceType.messages);

  // Generate the player
  const districtData = await getDistrictDataFromDB(db, district);
  const surnameData = { surnames: districtData.surnames, female_forms: {} as Record<string, string> };
  const firstnameData = { male: FIRSTNAMES, female: {} as Record<string, Record<string, number>> };

  const positions = ["GK", "DEF", "MID", "FWD"] as const;
  // Brankáři vzácně (~4 %) — trh i nabídky nemají být zaplavené gólmany
  const pos = rng.weighted({ GK: 1, DEF: 8, MID: 8, FWD: 7 }) as typeof positions[number];

  const age = opts.age ?? rng.int(ageRange[0], ageRange[1]);
  const isYouth = sourceType.source === "youth";
  const level = levelFromCategory(villageInfo.category);

  // Kluk z dorostu se srovná s áčkem, tip kapitána a starosty s nejlepší jedenáctkou,
  // hospodský má tržní posun (viz MARKET_SHIFT).
  const squadBased = sourceType.source === "friend" || sourceType.source === "recommendation";
  const topElevenAverage = squadBased
    ? (await db.prepare(
        `SELECT AVG(overall_rating) AS avg FROM (SELECT overall_rating FROM players
         WHERE team_id = ? AND (status IS NULL OR status = 'active') ORDER BY overall_rating DESC LIMIT 11)`,
      ).bind(teamId).first<{ avg: number | null }>()
        .catch((e) => { logger.warn({ module: "player-offers", teamId }, "load top eleven for offer", e); return null; }))?.avg
    : null;
  const squadAverage = isYouth
    ? (await db.prepare("SELECT AVG(overall_rating) AS avg FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active')")
        .bind(teamId).first<{ avg: number | null }>()
        .catch((e) => { logger.warn({ module: "player-offers", teamId }, "load squad average for youth offer", e); return null; }))?.avg
    : null;
  const created = createPlayer(rng, {
    position: pos, village: villageInfo, names: { surnameData, firstnameData }, age, level,
    shift: isYouth ? youthOfferShift(level, pos, squadAverage, rng) : adultOfferShift(sourceType.source, level, pos, age, topElevenAverage, rng),
    keepLevelCaps: isYouth,
  });
  const player = created.identity;
  const { skills, skillsMax, physical, hiddenTalent, rating: overallRating } = created;
  // Místní kluk z dorostu drží s klubem víc než přespolní.
  const personality = isYouth
    ? { ...created.personality, patriotism: Math.min(100, created.personality.patriotism + rng.int(10, 20)) }
    : created.personality;
  const weeklyWage = Math.round(10 + (overallRating / 100) * 400);

  const expiresAt = new Date(gameDate);
  expiresAt.setDate(expiresAt.getDate() + rng.int(3, 7));

  const offerId = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO player_offers (id, team_id, source, source_name, message, first_name, last_name, nickname, age, position, overall_rating, skills, physical, personality, life_context, avatar, weekly_wage, expires_at, nationality)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    offerId, teamId, sourceType.source, sourceType.senderName, message,
    player.firstName, player.lastName, null, age, pos, overallRating,
    JSON.stringify(skills),
    JSON.stringify(physical),
    JSON.stringify({
      ...personality,
      // Talent se ukládá vždy — přijetí nabídky ho z personality čte a propisuje
      // do sloupce hidden_talent.
      hiddenTalent,
    }),
    // Strop rozvoje ze společného generátoru; přijetí nabídky ho odsud přenese do skills_max.
    JSON.stringify({ ...created.lifeContext, morale: 50, skillsMax }),
    JSON.stringify(created.avatar),
    weeklyWage, expiresAt.toISOString(), created.nationality,
  ).run();

  logger.info({ module: "player-offers", teamId }, `new offer: ${player.firstName} ${player.lastName} (${pos}, ${overallRating}) from ${sourceType.source}`);

  const result = {
    offerId,
    source: sourceType.source,
    senderName: sourceType.senderName,
    senderTitle: sourceType.senderTitle,
    message,
    playerName: `${player.firstName} ${player.lastName}`,
  };
  // AI klubu se nepíše: nabídku najde jeho trenér sám (ai-coach/player-offers.ts).
  if (await isAiClub(db, teamId)) return result;

  // Pošli SMS notifikaci — najdi nebo vytvoř konverzaci pro tohoto odesílatele
  try {
    const posLabel: Record<string, string> = { GK: "BRA", DEF: "OBR", MID: "ZÁL", FWD: "ÚTO" };
    const smsBody = `${message} ${player.firstName} ${player.lastName}, ${age} let (${posLabel[pos] ?? pos}). Přijmi v Přestupy → Nabídky, pak ho najdeš v Kádru.`;
    let convId = await db.prepare(
      "SELECT id FROM conversations WHERE team_id = ? AND type = 'system' AND title = ?"
    ).bind(teamId, sourceType.senderTitle).first<{ id: string }>().then((r) => r?.id).catch((e) => { logger.warn({ module: "player-offers" }, "find conv", e); return null; });
    if (!convId) {
      convId = crypto.randomUUID();
      await db.prepare(
        "INSERT INTO conversations (id, team_id, type, title, pinned, unread_count, last_message_text, last_message_at, created_at) VALUES (?, ?, 'system', ?, 0, 0, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
      ).bind(convId, teamId, sourceType.senderTitle).run().catch((e) => logger.warn({ module: "player-offers" }, "create conv", e));
    }
    await db.prepare(
      "INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, sent_at) VALUES (?, ?, 'system', ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
    ).bind(crypto.randomUUID(), convId, sourceType.senderName, smsBody).run().catch((e) => logger.warn({ module: "player-offers" }, "insert msg", e));
    await db.prepare(
      "UPDATE conversations SET unread_count = unread_count + 1, last_message_text = ?, last_message_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?"
    ).bind(smsBody.slice(0, 100), convId).run().catch((e) => logger.warn({ module: "player-offers" }, "update conv", e));
  } catch (e) {
    logger.warn({ module: "player-offers" }, "SMS notification failed", e);
  }

  return result;
}
