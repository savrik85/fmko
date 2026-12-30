/**
 * Virtuální AI týmy ze sousedních okresů — generují aktivitu na přestupovém trhu.
 * Čistě virtuální — nemají ligu, nemají DB záznam, jen hardcoded data.
 * Dvě aktivity: listují hráče na prodej + dávají nabídky na hráče lidských týmů.
 */

import type { Rng } from "../generators/rng";
import { offerReplyDeadline } from "./offer-deadline";
import { FIRSTNAMES } from "../data/czech-names";
import type { VillageInfo } from "../generators/player";
import { createPlayer } from "../generators/create-player";
import { estimateMarketValue } from "../season/economy";
import { logger } from "../lib/logger";
import { shiftForRating } from "../skills/generator";
import { villageClubName } from "../scouting/candidates";
import { haversineKm } from "./player-agency";
import { brokenCzech } from "../messaging/foreign-speech";
import { canTakeJob, pickJobLure } from "./job-lure";

// ═══════════════════════════════════════════════
// HARDCODED VIRTUAL TEAMS PER DISTRICT
// ═══════════════════════════════════════════════

interface VirtualTeam {
  name: string;
  city: string;
  district: string;
  rating: number; // average player quality base
  /** Země klubu: chybí = Česko, `DE` = bavorský klub z okresu Freyung-Grafenau. */
  country?: string;
}

const VIRTUAL_TEAMS: Record<string, VirtualTeam[]> = {
  "Prachatice": [
    { name: "SK Strakonice 1908", city: "Strakonice", district: "Strakonice", rating: 48 },
    { name: "FK Junior Strakonice", city: "Strakonice", district: "Strakonice", rating: 42 },
    { name: "TJ Blatná", city: "Blatná", district: "Strakonice", rating: 40 },
    { name: "FK Český Krumlov", city: "Český Krumlov", district: "Český Krumlov", rating: 50 },
    { name: "SK Kaplice", city: "Kaplice", district: "Český Krumlov", rating: 44 },
    { name: "TJ Písek", city: "Písek", district: "Písek", rating: 46 },
    { name: "FK Protivín", city: "Protivín", district: "Písek", rating: 38 },
    { name: "TJ Sušice", city: "Sušice", district: "Klatovy", rating: 42 },
  ],
  "Praha": [
    { name: "FK Admira Praha", city: "Praha", district: "Praha", rating: 45 },
    { name: "SK Motorlet Praha", city: "Praha", district: "Praha", rating: 48 },
    { name: "FK Slavoj Vyšehrad", city: "Praha", district: "Praha", rating: 50 },
    { name: "TJ Sokol Vršovice", city: "Praha", district: "Praha", rating: 42 },
    { name: "FC Háje", city: "Praha", district: "Praha", rating: 38 },
    { name: "SK Čechie Uhříněves", city: "Praha", district: "Praha", rating: 40 },
    { name: "FK Řeporyje", city: "Praha", district: "Praha", rating: 36 },
    { name: "TJ Chodov", city: "Praha", district: "Praha", rating: 44 },
  ],
  "Pardubice": [
    { name: "FK Přelouč", city: "Přelouč", district: "Pardubice", rating: 42 },
    { name: "TJ Holice", city: "Holice", district: "Pardubice", rating: 40 },
    { name: "SK Chrudim B", city: "Chrudim", district: "Chrudim", rating: 46 },
    { name: "FK Hlinsko", city: "Hlinsko", district: "Chrudim", rating: 38 },
    { name: "TJ Svitavy", city: "Svitavy", district: "Svitavy", rating: 44 },
  ],
  "Pelhřimov": [
    { name: "FK Humpolec", city: "Humpolec", district: "Pelhřimov", rating: 44 },
    { name: "TJ Pacov", city: "Pacov", district: "Pelhřimov", rating: 38 },
    { name: "SK Chotěboř", city: "Chotěboř", district: "Havlíčkův Brod", rating: 42 },
    { name: "FK Ledeč nad Sázavou", city: "Ledeč nad Sázavou", district: "Havlíčkův Brod", rating: 40 },
    { name: "TJ Jindřichův Hradec B", city: "Jindřichův Hradec", district: "Jindřichův Hradec", rating: 46 },
  ],
  "Česká Lípa": [
    { name: "FK Litoměřicko", city: "Litoměřice", district: "Litoměřice", rating: 50 },
    { name: "SK Rapid Liberec", city: "Liberec", district: "Liberec", rating: 48 },
    { name: "FK Slovan Hrádek nad Nisou", city: "Hrádek nad Nisou", district: "Liberec", rating: 48 },
    { name: "FK Turnov", city: "Turnov", district: "Semily", rating: 46 },
    { name: "TJ Spartak Chrastava", city: "Chrastava", district: "Liberec", rating: 44 },
    { name: "FK Hejnice", city: "Hejnice", district: "Liberec", rating: 42 },
    { name: "TJ Slavoj Úštěk", city: "Úštěk", district: "Litoměřice", rating: 42 },
    { name: "TJ Desná", city: "Desná", district: "Jablonec nad Nisou", rating: 40 },
  ],
  "Děčín": [
    { name: "FK Litoměřicko", city: "Litoměřice", district: "Litoměřice", rating: 50 },
    { name: "SK Viktorie Ledvice", city: "Ledvice", district: "Teplice", rating: 48 },
    { name: "FK Český Lev Neštěmice", city: "Ústí nad Labem", district: "Ústí nad Labem", rating: 48 },
    { name: "TJ Sokol Srbice", city: "Srbice", district: "Teplice", rating: 46 },
    { name: "FK Krupka", city: "Krupka", district: "Teplice", rating: 44 },
    { name: "TJ Libouchec", city: "Libouchec", district: "Ústí nad Labem", rating: 44 },
    { name: "FK Chuderov", city: "Chuderov", district: "Ústí nad Labem", rating: 42 },
    { name: "TJ Slavoj Úštěk", city: "Úštěk", district: "Litoměřice", rating: 40 },
  ],
  "Příbram": [
    { name: "Český lev Union Beroun", city: "Beroun", district: "Beroun", rating: 50 },
    { name: "SK Posázavan Poříčí", city: "Poříčí nad Sázavou", district: "Benešov", rating: 48 },
    { name: "FK Hořovicko", city: "Hořovice", district: "Beroun", rating: 48 },
    { name: "FK Nepomuk", city: "Nepomuk", district: "Plzeň-jih", rating: 46 },
    { name: "FK Olympie Zdice", city: "Zdice", district: "Beroun", rating: 44 },
    { name: "TJ Slavoj Mýto", city: "Mýto", district: "Rokycany", rating: 44 },
    { name: "FK Lety", city: "Lety", district: "Praha-západ", rating: 42 },
    { name: "TJ Sokol Nespeky", city: "Nespeky", district: "Benešov", rating: 40 },
  ],
};

export { VIRTUAL_TEAMS };

// ═══════════════════════════════════════════════
// FIRSTNAMES (inline fallback for virtual player gen)
// ═══════════════════════════════════════════════


const POSITIONS = ["GK", "DEF", "MID", "FWD"] as const;

// ═══════════════════════════════════════════════
// ASKING PRICE CALCULATION
// ═══════════════════════════════════════════════

/**
 * Požadovaná cena inzerátu cizího klubu: tržní hodnota (sdílený vzorec nafitovaný na
 * skutečných přestupech, viz `marketValue`) ± 10 %. Dřív pevná pásma podle hodnocení
 * bez věku a pozice (50–59 → 5–8 tisíc), zatímco hráči mezi sebou platili 20–45 tisíc.
 */
function calcAskingPrice(rating: number, age: number, position: string, rng: Rng): number {
  const value = estimateMarketValue(rating, age, position);
  return Math.round((value * rng.int(90, 110) / 100) / 100) * 100;
}

/** Kolik prodejů klubům mimo hru za sezónu projde za plnou cenu. */
export const OUTSIDE_SALE_FULL_PRICE_COUNT = 2;
/** O kolik klesne nabídnutá cena za každý další prodej v sezóně. */
export const OUTSIDE_SALE_PRICE_STEP = 0.15;
/** Pod jaký podíl tržní hodnoty nabídka klubu mimo hru neklesne. */
export const OUTSIDE_SALE_PRICE_FLOOR = 0.6;

/**
 * Cena po slevě za opakované prodeje klubům mimo hru. Ty platí penězi, které ve hře nikdo
 * nevydělal, takže klub, který jim prodává jednoho hráče za druhým, tiskne peníze. První
 * dva prodeje v sezóně jsou za plnou cenu, každý další o 15 % níž, nejníž 60 % tržní hodnoty.
 */
export function outsideSalePrice(price: number, value: number, priorSales: number): number {
  if (priorSales < OUTSIDE_SALE_FULL_PRICE_COUNT) return price;
  const factor = 1 - OUTSIDE_SALE_PRICE_STEP * (priorSales - OUTSIDE_SALE_FULL_PRICE_COUNT + 1);
  return Math.min(price, Math.max(value * OUTSIDE_SALE_PRICE_FLOOR, price * factor));
}

/** Kolik prodejů se počítá, když se počet nepodaří zjistit: nabídka pak vyjde na podlahu. */
export const OUTSIDE_SALES_UNKNOWN = 99;

/**
 * Kolik hráčů už klub (áčko i U21) v běžící sezóně prodal klubům mimo hru. Počítají se
 * nabídky od `virtual_ai`, tedy nabídky cizích klubů i prodeje přes jejich poptávky.
 *
 * `pending: true` (cena nové nabídky) přičte i nabídky, které ještě čekají: jinak by klub
 * nasbíral několik nabídek za plnou cenu naráz a přijal je všechny. `pending: false`
 * (kontrola při přijetí) bere jen už přijaté, bez nabídky `exceptOfferId`.
 * Když dotaz selže, vrací `OUTSIDE_SALES_UNKNOWN`: chyba nesmí znamenat plnou cenu.
 */
export async function outsideSalesThisSeason(
  db: D1Database, teamId: string, opts: { pending?: boolean; exceptOfferId?: string } = {},
): Promise<number> {
  const statuses = opts.pending === false ? "('accepted')" : "('accepted', 'pending', 'countered')";
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM transfer_offers o
      WHERE o.from_team_id = 'virtual_ai' AND o.status IN ${statuses} AND o.id <> ?
        AND o.to_team_id IN (
          SELECT r.id FROM teams me JOIN teams r ON COALESCE(r.parent_team_id, r.id) = COALESCE(me.parent_team_id, me.id)
           WHERE me.id = ?)
        AND (o.status <> 'accepted'
          OR datetime(o.resolved_at) >= (SELECT datetime(created_at) FROM seasons ORDER BY number DESC LIMIT 1))`,
  ).bind(opts.exceptOfferId ?? "", teamId).first<{ n: number }>()
    .catch((e) => { logger.error({ module: "virtual-teams" }, "prodeje klubům mimo hru v sezóně", e); return null; });
  return row ? row.n : OUTSIDE_SALES_UNKNOWN;
}

/**
 * Víc klub mimo hru za hráče nedá, ani německý. Platí penězi, které ve hře nikdo nevydělal:
 * s cenami nejlepších mladých kolem 300 000 Kč by jeden prodej zaplavil okres penězi.
 * Zhruba nejdražší prodej klubu mimo hru do prosince 2026 (243 200 Kč).
 */
export const OUTSIDE_OFFER_MAX = 240_000;

/** Nejvyšší přirážka českého klubu k tržní hodnotě a německého k české ceně, v procentech. */
const OFFER_PREMIUM_PCT = { min: 100, max: 125 } as const;
const ABROAD_PREMIUM_PCT = { min: 130, max: 150 } as const;

/**
 * Cena CPU nabídky: tržní hodnota až o čtvrtinu výš. Cizí klub kupuje za tržní cenu
 * a hráče, kterého chce, si trochu připlatí. Německý klub dá o 30–50 % víc než český
 * (rozhodnutí 2026-10-18). `priorSales` = kolik hráčů už prodávající klub v sezóně
 * klubům mimo hru prodal nebo má rozjednaných (viz `outsideSalePrice`).
 */
export function calcOfferPrice(rating: number, age: number, position: string, rng: Rng, abroad = false, priorSales = 0): number {
  const value = estimateMarketValue(rating, age, position);
  const czech = value * rng.int(OFFER_PREMIUM_PCT.min, OFFER_PREMIUM_PCT.max) / 100;
  const price = abroad ? czech * rng.int(ABROAD_PREMIUM_PCT.min, ABROAD_PREMIUM_PCT.max) / 100 : czech;
  return Math.min(OUTSIDE_OFFER_MAX, Math.round(outsideSalePrice(price, value, priorSales) / 100) * 100);
}

/**
 * Nejvíc, co klub mimo hru zaplatí za hráče, když už mu prodávající v sezóně prodal
 * `priorSales` hráčů: horní okraj pásma nabídky po slevě. Hlídá se při přijetí, ať sleva
 * platí i pro nabídky, které vznikly dřív, než se předchozí prodeje uzavřely.
 */
export function outsideSaleCeiling(rating: number, age: number, position: string | null | undefined, abroad: boolean, priorSales: number): number {
  const value = estimateMarketValue(rating, age, position);
  const top = value * OFFER_PREMIUM_PCT.max / 100 * (abroad ? ABROAD_PREMIUM_PCT.max / 100 : 1);
  return Math.min(OUTSIDE_OFFER_MAX, Math.round(outsideSalePrice(top, value, priorSales) / 100) * 100);
}

// ═══════════════════════════════════════════════
// AI LISTING GENERATOR — puts virtual players on the market
// ═══════════════════════════════════════════════

export async function generateAiListings(
  db: D1Database,
  district: string,
  leagueId: string,
  rng: Rng,
  opts?: { force?: boolean },
): Promise<number> {
  const teams = VIRTUAL_TEAMS[district];
  if (!teams || teams.length === 0) return 0;

  // force = admin ruční doplnění trhu — obejde běžný strop 5 i 30% šanci na tick.
  if (!opts?.force) {
    // Check current AI listing count
    const currentCount = await db.prepare(
      "SELECT COUNT(*) as cnt FROM transfer_listings WHERE status = 'active' AND is_ai_listing = 1 AND league_id = ?"
    ).bind(leagueId).first<{ cnt: number }>().catch((e) => { logger.warn({ module: "virtual-teams" }, "count listings", e); return { cnt: 0 }; });
    if ((currentCount?.cnt ?? 0) >= 5) return 0;

    // 30% chance per tick
    if (rng.random() > 0.30) return 0;
  }

  const team = rng.pick(teams);
  // Brankáři vzácně (viz free-agent-pool) — trh nemá být zaplavený gólmany
  const position = rng.weighted({ GK: 1, DEF: 8, MID: 8, FWD: 7 }) as typeof POSITIONS[number];
  const age = rng.int(19, 35);

  // Get district surnames
  const { getDistrictDataFromDB } = await import("../data/districts");
  const districtData = await getDistrictDataFromDB(db, team.district);
  const surnameData = { surnames: districtData.surnames, female_forms: {} as Record<string, string> };
  const firstnameData = { male: FIRSTNAMES, female: {} as Record<string, Record<string, number>> };

  // Kvalita se ladí na sílu klubu: hráč v nejlepším věku vyjde o 0–8 bodů nad `team.rating`
  // (inzeruje se hráč, kterého klub pustí, ale ne odpad), mladší a starší podle věkové křivky.
  // Průměr inzerátů tak zůstává jako před sjednocením generátorů (produkce: 48,2).
  // Dovednosti, strop, talent i hodnocení pak počítá společný generátor jako u každého hráče.
  const village: VillageInfo = { region_code: "CZ03", category: "mesto", population: 5000, district: team.district };
  const level = "village";
  const created = createPlayer(rng, {
    position, village, names: { surnameData, firstnameData }, age, level,
    shift: shiftForRating(level, position, 27, team.rating + rng.int(0, 8)),
  });
  const player = created.identity;
  const { skills: adjustedSkills, skillsMax: skillCaps, hiddenTalent, physical, rating: overallRating } = created;

  const askingPrice = calcAskingPrice(overallRating, age, position, rng);
  const weeklyWage = Math.round(10 + (overallRating / 100) * 400);
  const avatar = created.avatar;

  const playerData = JSON.stringify({
    firstName: player.firstName,
    lastName: player.lastName,
    age,
    position,
    overallRating,
    skills: adjustedSkills,
    physical,
    personality: created.personality,
    weeklyWage,
    avatar,
    nationality: created.nationality,
    fromTeam: team.name,
    fromCity: team.city,
    fromDistrict: team.district,
    skillCaps,
    hiddenTalent,
  });

  const listingId = crypto.randomUUID();
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  await db.prepare(
    `INSERT INTO transfer_listings (id, team_id, player_id,
      asking_price, league_id, status, is_ai_listing, ai_player_data, expires_at, created_at)
    VALUES (?, 'virtual_ai', 'virtual_ai', ?, ?, 'active', 1, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`
  ).bind(
    listingId, askingPrice, leagueId,
    playerData, expiresAt.toISOString(),
  ).run();

  logger.info({ module: "virtual-teams" }, `AI listing: ${player.firstName} ${player.lastName} (${position}, ${overallRating}) from ${team.name} for ${askingPrice} Kč`);
  return 1;
}

// ═══════════════════════════════════════════════
// AI OFFER GENERATOR — makes offers on human players
// ═══════════════════════════════════════════════

const OFFER_MESSAGES_NORMAL = [
  "Trenére, volali mi z týmu {team}. Říkali, že mě chtějí. Co na to říkáte?",
  "Trenére, ozval se mi tým {team} ({city}). Nabízejí {price} Kč. Rozhodnutí je na vás.",
  "Trenére, přišla nabídka od týmu {team}. Prej mě sledovali na posledním zápase.",
  "Trenére, tým {team} hledá někoho na moji pozici a padlo moje jméno. Co vy na to?",
  "Měl jsem nepřijatej hovor a on to tým {team}. Dávají {price} Kč. Co s tím?",
  "Trenére, po zápase si mě odchytil chlap z týmu {team}. Myslí to vážně, nabídka je u vás.",
  "Jen abyste to neslyšel odjinud: tým {team} za mě nabízí {price} Kč.",
  "Trenére, {team}. To jméno teď uvidíte v nabídkách a týká se to mě.",
];

const OFFER_MESSAGES_LOW_MORALE = [
  "Trenére, přišla nabídka od týmu {team}. Upřímně, zvažuju to...",
  "Trenére, tým {team} nabízí {price} Kč. Nebudu lhát, láká mě to.",
  "Trenére, ozval se mi tým {team}. Vzhledem k tomu, jak to tu jde, asi bych šel.",
  "Tým {team} mě chce a já poprvé nevím, proč bych měl říct ne.",
  "Trenére, z týmu {team} volali v pravou chvíli. Tady mě to teď netáhne.",
  "Mám na stole {price} Kč od týmu {team}. Popřemýšlejte, trenére, já už jsem.",
];

const OFFER_MESSAGES_LOYAL = [
  "Trenére, volali z týmu {team}. Řekl jsem jim, že jsem tady doma. Ale ať víte.",
  "Trenére, tým {team} se na mě ptal. Mě to nezajímá, ale nabídka vám asi přijde.",
  "Trenére, tým {team} nabízí {price} Kč. Já nikam nechci, jen hlásím.",
  "Z týmu {team} mi volali dvakrát. Dvakrát jsem řekl ne, tak teď to zkusí u vás.",
  "Kdyby vám psal tým {team} kvůli mně, klidně je pošlete domů. Já zůstávám.",
  "Nabídka {price} Kč, píše tým {team}. Hezký číslo, ale já mám dres vybranej.",
];

// Nabídka z Německa: hráč o ní mluví jinak (víc peněz, jiná soutěž).
const GERMAN_OFFER_MESSAGES_NORMAL = [
  "Trenére, ozvali se mi Němci z týmu {team}. Nabízejí {price} Kč, to by u nás nikdo nedal. Co vy na to?",
  "Trenére, volal mi chlap z Bavorska, tým {team}. Prej mě viděli hrát a chtějí mě. Rozhodnutí je na vás.",
  "Trenére, umíte německy? Tým {team} za mě nabízí {price} Kč a já rozuměl jen číslu.",
  "Z Bavorska píše tým {team}. Že prej bych se jim hodil. Co mám odepsat?",
  "Trenére, za hranicema si mě všiml tým {team}. Nabídku máte u sebe.",
];
const GERMAN_OFFER_MESSAGES_KEEN = [
  "Trenére, tým {team} z Bavorska nabízí {price} Kč. Tohle bych fakt bral, Německo je jiná liga.",
  "Trenére, Němci z týmu {team} mě chtějí. Nebudu lhát, o tomhle jsem vždycky snil.",
  "Už si opakuju německý číslovky, trenére. Tým {team} dává {price} Kč a já bych šel.",
  "Trenére, Bavorsko. Tým {team}. Prosím vás, aspoň si tu nabídku přečtěte.",
  "Takový telefon mi už nikdo podruhý nezvedne. Chce mě tým {team} a já chci tam.",
];
const GERMAN_OFFER_MESSAGES_LOYAL = [
  "Trenére, volali Němci z týmu {team}. Peníze dobrý, ale já jsem tady doma. Jen ať víte.",
  "Tým {team} z Bavorska mě láká. Jenže tam nemaj naše pivo ani naši partu. Zůstávám.",
  "Kdyby psali Němci, tým {team}, tak já nikam nechci. Radši to říkám hned.",
  "Trenére, z Bavorska se ptal tým {team}. Poděkoval jsem a řekl, že hraju tady.",
];

/**
 * Dopis německého klubu: píše lámanou češtinou (cizinec, česky se učí z překladače).
 * Bez dlouhých pomlček, jen pro hráče čitelné.
 */
const GERMAN_CLUB_LETTERS = [
  "Dobrý den, my jsme {team} z Bavorsko. My mít velký zájem o váš hráč {player}. Nabízet {price} Kč, peníze jsou připravený. Děkujeme a Grüße!",
  "Dobrý den pane trenér, {team} chtít koupit {player}. Platit {price} Kč, hned na účet. My čekat na vaše odpověď. Mit freundlichen Grüßen",
  "Ahoj z Německo! {team} sledoval váš hráč {player} a on se nám moc líbit. Dáváme {price} Kč. Prosím odpovědět brzo, danke!",
];

/**
 * CPU nabídky od virtuálních klubů — spravedlivě per tým: každý tým v lize (lidský i AI)
 * se posuzuje samostatně se stejnou šancí, cílí se na top hráče JEHO kádru
 * (hvězdy slabších týmů jsou v ohrožení stejně jako hvězdy lídra). AI klub na nabídku
 * odpoví sám (ai-coach/transfer-replies.ts), hráč mu do Kabiny nepíše.
 */
export async function generateAiOffers(
  db: D1Database,
  district: string,
  leagueId: string,
  rng: Rng,
  opts: { force?: boolean } = {},
): Promise<number> {
  const teams = await getVirtualTeamsForDistrict(db, district);
  if (teams.length === 0) return 0;

  const leagueTeams = await db.prepare(
    "SELECT id FROM teams WHERE league_id = ?"
  ).bind(leagueId).all().catch((e) => { logger.warn({ module: "virtual-teams" }, "fetch league teams", e); return { results: [] }; });

  let created = 0;
  for (const ht of leagueTeams.results) {
    try {
      created += await maybeOfferForTeam(db, ht.id as string, teams, rng, opts);
    } catch (e) {
      logger.warn({ module: "virtual-teams" }, "offer for team failed", e);
    }
  }
  return created;
}

/**
 * Virtuální kluby pro okres: hardcoded pokud existují, jinak deterministický
 * fallback z měst/městysů okresu (stejná jména každý den — kluby mají stabilní
 * identitu). Díky tomu CPU nabídky fungují ve VŠECH okresech.
 */
const CLUB_PREFIXES = ["SK", "FK", "TJ", "Sokol"] as const;

export async function getVirtualTeamsForDistrict(db: D1Database, district: string): Promise<VirtualTeam[]> {
  const hardcoded = VIRTUAL_TEAMS[district];
  if (hardcoded && hardcoded.length > 0) return hardcoded;

  const towns = await db.prepare(
    `SELECT name, population FROM villages WHERE district = ? AND size IN ('town','small_city','city')
     ORDER BY population DESC LIMIT 8`
  ).bind(district).all<{ name: string; population: number }>()
    .catch((e) => { logger.warn({ module: "virtual-teams" }, "fetch towns for virtual teams", e); return { results: [] as { name: string; population: number }[] }; });

  return towns.results.map((t, i) => ({
    name: `${CLUB_PREFIXES[i % CLUB_PREFIXES.length]} ${t.name}`,
    city: t.name,
    district,
    rating: Math.max(45, 58 - i * 2), // 58, 56, 54… — "lepší kluby než my"
  }));
}

/** Šance na CPU nabídku per tým a den (~1 nabídka za 2 týdny, cooldowny to dál ředí). */
const OFFER_CHANCE_PER_TEAM = 0.08;

/** Jak daleko od obce týmu nakupují bavorské kluby (Prachaticko a Krumlovsko, ne Praha). */
export const GERMAN_BUYER_RADIUS_KM = 70;
/** Kolik CPU nabídek u týmů v dosahu přijde z Německa (zbytek z českých klubů). */
export const GERMAN_OFFER_SHARE = 0.35;
/** Kupují jen bavorská města od 5 tisíc obyvatel (Waldkirchen, Grafenau, Freyung). */
const GERMAN_BUYER_MIN_POPULATION = 5_000;

/** Bavorské kluby v dosahu obce týmu. Bez migrace 0266 (`foreign_villages`) prázdné. */
export async function germanClubsNear(db: D1Database, teamId: string): Promise<VirtualTeam[]> {
  const home = await db.prepare("SELECT v.lat, v.lng FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = ?")
    .bind(teamId).first<{ lat: number; lng: number }>()
    .catch((e) => { logger.warn({ module: "virtual-teams" }, "obec týmu pro německé kluby", e); return null; });
  if (!home) return [];
  const towns = await db.prepare(
    "SELECT id, name, district, population, lat, lng, country FROM foreign_villages WHERE population >= ? ORDER BY population DESC",
  ).bind(GERMAN_BUYER_MIN_POPULATION).all<{ id: string; name: string; district: string; population: number; lat: number; lng: number; country: string }>()
    .catch((e) => { logger.warn({ module: "virtual-teams" }, "německá města", e); return { results: [] as Array<{ id: string; name: string; district: string; population: number; lat: number; lng: number; country: string }> }; });
  return towns.results
    .filter((t) => haversineKm(home.lat, home.lng, t.lat, t.lng) <= GERMAN_BUYER_RADIUS_KM)
    .map((t, i) => ({
      name: villageClubName({ id: t.id, name: t.name, country: t.country }), city: t.name, district: t.district,
      rating: 60 - i * 2, country: t.country,
    }));
}

/** Text dopisu německého klubu (lámaná čeština). */
export function germanClubLetter(rng: Rng, team: string, player: string, price: number): string {
  return rng.pick(GERMAN_CLUB_LETTERS)
    .replace("{team}", team).replace("{player}", player).replace("{price}", price.toLocaleString("cs"));
}

async function maybeOfferForTeam(
  db: D1Database,
  targetTeamId: string,
  teams: VirtualTeam[],
  rng: Rng,
  opts: { force?: boolean } = {},
): Promise<number> {
  // force (admin generování): přeskočí denní šanci, cooldown i kontrolu aktivní nabídky —
  // per-hráč cooldown 14 dní zůstává (nová nabídka půjde na jiného hráče).
  if (!opts.force) {
    if (rng.random() > OFFER_CHANCE_PER_TEAM) return 0;

    // Cooldown — žádná nabídka, pokud v posledních 5 dnech nějaká přišla
    const recentOffer = await db.prepare(
      "SELECT id FROM transfer_offers WHERE to_team_id = ? AND from_team_id = 'virtual_ai' AND created_at > datetime('now', '-5 days')"
    ).bind(targetTeamId).first().catch((e) => { logger.warn({ module: "virtual-teams" }, "check cooldown", e); return null; });
    if (recentOffer) return 0;

    // Žádná aktivní CPU nabídka na tento tým
    const activeOffer = await db.prepare(
      "SELECT id FROM transfer_offers WHERE to_team_id = ? AND from_team_id = 'virtual_ai' AND status = 'pending'"
    ).bind(targetTeamId).first().catch((e) => { logger.warn({ module: "virtual-teams" }, "check active offer", e); return null; });
    if (activeOffer) return 0;
  }

  // Top hráči TOHOTO kádru dle ratingu (~15 %, min 2) — CPU jde po hvězdách týmu.
  // Per-hráč cooldown 14 dní: koho nedávno řešila JAKÁKOLI nabídka, toho CPU nechá být.
  const players = await db.prepare(
    `SELECT id, first_name, last_name, nationality, age, position, overall_rating, personality, life_context
     FROM players p WHERE team_id = ? AND (status IS NULL OR status = 'active') AND is_celebrity = 0
     AND loan_from_team_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM transfer_offers o WHERE o.player_id = p.id AND o.created_at > datetime('now', '-14 days'))
     ORDER BY overall_rating DESC`
  ).bind(targetTeamId).all().catch((e) => { logger.warn({ module: "virtual-teams" }, "fetch players", e); return { results: [] }; });
  if (players.results.length < 5) return 0; // too small squad, don't poach

  // Brankáři mají nafouknutý overall_rating (goalkeeping táhne průměr nahoru), takže by jinak
  // pořád vedli žebříček a CPU by lovila i náhradní gólmany. Amatérský klub jde po hráčích v poli.
  const outfield = players.results.filter((p) => p.position !== "GK");
  if (outfield.length < 4) return 0;

  const topCount = Math.max(2, Math.ceil(outfield.length * 0.15));
  const candidates = outfield.slice(0, topCount);

  // Preferovat hráče, který o přestup stojí: max 2 pokusy, první se zájmem ≥ 1 vyhrává
  const { computeInterestForOffer } = await import("./player-interest");
  const teamAvg = players.results.reduce((s, p) => s + (p.overall_rating as number), 0) / players.results.length;

  // "Lepší klub než my" — nabízející klub musí být lákavý i pro hvězdy silných kádrů.
  // Rating pro tuto nabídku zvedneme aspoň na průměr kádru +3..12 (ambiciózní klub, co staví tým) —
  // jinak by top hráčům vycházel faktor „Slabší klub" a tlak na hvězdy by nefungoval.
  // Týmy blízko hranice: část nabídek dají bavorské kluby (víc peněz, hráče to láká).
  const german = await germanClubsNear(db, targetTeamId);
  const pool = german.length > 0 && rng.random() < GERMAN_OFFER_SHARE ? german : teams;
  const baseTeam = pool.filter((t) => t.rating > teamAvg).length > 0
    ? rng.pick(pool.filter((t) => t.rating > teamAvg))
    : pool.reduce((a, b) => (a.rating >= b.rating ? a : b));
  const abroad = !!baseTeam.country && baseTeam.country !== "CZ";
  const virtualTeam: VirtualTeam = {
    ...baseTeam,
    rating: Math.max(baseTeam.rating, Math.round(teamAvg) + 8 + rng.int(0, 12)),
  };

  // Kolikátý prodej klubu mimo hru by to pro tenhle klub v sezóně byl: od třetího cena klesá.
  const priorSales = await outsideSalesThisSeason(db, targetTeamId);
  // Český klub občas přidá i práci („seženeme mu práci na pile", F8). Vlastní los z klíče,
  // hlavní `rng` se tím neposune.
  const lure = abroad ? null : pickJobLure(`${targetTeamId}|${new Date().toISOString().slice(0, 10)}`);
  let target = rng.pick(candidates);
  let offerPrice = calcOfferPrice(target.overall_rating as number, (target.age as number) ?? 25, target.position as string, rng, abroad, priorSales);
  let interest = await computeInterestForOffer(db, target.id as string, {
    fromTeamId: "virtual_ai", offerAmount: offerPrice, virtualRating: virtualTeam.rating, virtualCountry: virtualTeam.country,
    virtualJob: lure !== null,
  }).catch((e) => { logger.warn({ module: "virtual-teams" }, "compute interest", e); return null; });

  if (interest && interest.level === 0 && candidates.length > 1) {
    const other = rng.pick(candidates.filter((p) => p.id !== target.id));
    const otherPrice = calcOfferPrice(other.overall_rating as number, (other.age as number) ?? 25, other.position as string, rng, abroad, priorSales);
    const otherInterest = await computeInterestForOffer(db, other.id as string, {
      fromTeamId: "virtual_ai", offerAmount: otherPrice, virtualRating: virtualTeam.rating, virtualCountry: virtualTeam.country,
      virtualJob: lure !== null,
    }).catch((e) => { logger.warn({ module: "virtual-teams" }, "compute interest #2", e); return null; });
    if (otherInterest && otherInterest.level >= 1) {
      target = other;
      offerPrice = otherPrice;
      interest = otherInterest;
    }
  }

  const rating = target.overall_rating as number;
  // Práci nese nabídka jen pro toho, kdo by ji vzal (ne student, důchodce ani kluk).
  const targetOccupation = (() => {
    try {
      const occ = (JSON.parse((target.life_context as string | null) ?? "{}") as { occupation?: unknown }).occupation;
      return typeof occ === "string" ? occ : "";
    } catch (e) {
      logger.warn({ module: "virtual-teams" }, "life_context hráče pro práci v nabídce", e);
      return "";
    }
  })();
  const job = lure && canTakeJob((target.age as number) ?? 25, targetOccupation) ? lure : null;

  const offerId = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO transfer_offers (id, player_id, from_team_id, to_team_id, offer_amount, offer_type, status, message, virtual_team_data, player_interest, expires_at, created_at)
     VALUES (?, ?, 'virtual_ai', ?, ?, 'transfer', 'pending', ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`
  ).bind(
    offerId, target.id, targetTeamId, offerPrice,
    abroad
      ? germanClubLetter(rng, virtualTeam.name, `${target.first_name} ${target.last_name}`, offerPrice)
      : `Máme vážný zájem o vašeho hráče. Nabízíme ${offerPrice.toLocaleString("cs")} Kč, peníze máme připravené.${job ? ` Hráči navíc seženeme ${job.label}.` : ""}`,
    JSON.stringify({
      name: virtualTeam.name, city: virtualTeam.city, district: virtualTeam.district, rating: virtualTeam.rating,
      ...(abroad ? { country: virtualTeam.country } : {}),
      ...(job ? { job } : {}),
    }),
    interest?.level ?? null, offerReplyDeadline(),
  ).run();

  // AI klub nabídku vyřídí sám, zprávy hráčů (slib, Kabina) dostávají jen lidští trenéři.
  const owner = await db.prepare("SELECT user_id FROM teams WHERE id = ?").bind(targetTeamId).first<{ user_id: string | null }>()
    .catch((e) => { logger.warn({ module: "virtual-teams" }, "typ klubu u CPU nabídky", e); return null; });
  if (owner?.user_id === "ai") {
    logger.info({ module: "virtual-teams" }, `AI offer to AI club: ${virtualTeam.name} → ${target.first_name} ${target.last_name} (${target.overall_rating}) for ${offerPrice} Kč`);
    return 1;
  }

  // Hráč, kterému trenér slíbil prodej, mu to připomene.
  const { remindTransferPromise } = await import("./promises");
  await remindTransferPromise(db, target.id as string, virtualTeam.name, offerId);

  // Hráč se o nabídce dozví a za pár hodin sám napíše trenérovi (player-offer-reaction.ts).
  // Do Kabiny píše hned veřejně níž; soukromá zpráva trenérovi je jeho postoj k odchodu.
  if (interest && !interest.joke) {
    const { offerReactionDueAt } = await import("./player-offer-reaction");
    await db.prepare("UPDATE transfer_offers SET player_reaction_due_at = ? WHERE id = ?")
      .bind(offerReactionDueAt(offerId, new Date()).toISOString(), offerId).run()
      .catch((e) => logger.warn({ module: "virtual-teams" }, `naplánování reakce hráče na nabídku ${offerId}`, e));
  }

  // Player message in Kabina — tón podle toho, jak moc hráč o přestup stojí
  const kabinaConv = await db.prepare(
    "SELECT id FROM conversations WHERE team_id = ? AND type = 'squad_group' AND title = 'Kabina' ORDER BY created_at DESC LIMIT 1"
  ).bind(targetTeamId).first<{ id: string }>().catch((e) => { logger.warn({ module: "virtual-teams" }, "find kabina", e); return null; });

  if (kabinaConv) {
    const level = interest?.level ?? 1;
    const templates = abroad
      ? (level >= 2 ? GERMAN_OFFER_MESSAGES_KEEN : level === 0 ? GERMAN_OFFER_MESSAGES_LOYAL : GERMAN_OFFER_MESSAGES_NORMAL)
      : (level >= 2 ? OFFER_MESSAGES_LOW_MORALE : level === 0 ? OFFER_MESSAGES_LOYAL : OFFER_MESSAGES_NORMAL);
    const msgText = brokenCzech(rng.pick(templates)
      .replace("{team}", virtualTeam.name)
      .replace("{city}", virtualTeam.city)
      .replace("{price}", offerPrice.toLocaleString("cs")) + (job ? ` A prej by mi tam sehnali i ${job.label}.` : ""),
      target.nationality as string | null, offerId);

    await db.prepare(
      "INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, sent_at) VALUES (?, ?, 'player', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
    ).bind(
      crypto.randomUUID(), kabinaConv.id, target.id,
      `${target.first_name} ${target.last_name}`, msgText,
    ).run().catch((e) => logger.warn({ module: "virtual-teams" }, "kabina msg", e));

    await db.prepare("UPDATE conversations SET unread_count = unread_count + 1, last_message_text = ?, last_message_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
      .bind(`Nabídka na ${target.first_name} ${target.last_name}`, kabinaConv.id).run()
      .catch((e) => logger.warn({ module: "virtual-teams" }, "update conv", e));
  }

  logger.info({ module: "virtual-teams" }, `AI offer: ${virtualTeam.name} → ${target.first_name} ${target.last_name} (${rating}) for ${offerPrice} Kč, interest=${interest?.level ?? "?"}`);
  return 1;
}
