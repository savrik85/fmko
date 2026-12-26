// apps/api/src/news/ultras-report.ts
// Rubrika "Prales Ultras" — fan-voice hodnocení atmosféry kola + výběr kotlů pro galerii fotek.
// Model: ai-reporter.ts (inline Gemini fetch, volný text, 1. řádek = headline).
import { logger } from "../lib/logger";
import type { AiContext } from "../lib/ai-provider";
import { calculateFacilityEffects } from "../stadium/stadium-generator";
import { seedFromString } from "../lib/seed";
import { generateUltrasPhoto, ULTRAS_PHOTOS_PER_REPORT, ultrasStandFromStadium, type UltrasBanner } from "./ultras-photo";

export interface UltrasPhoto {
  teamId: string;
  teamName: string;
  ultrasText: string;
  bannerColor: string;
  textColor: string;
  level: number;
  attendance: number;
  capacity: number;
  fillPct: number;
  caption: string;
  /** Fotka plachty od AI (`ultras-photo.ts`), bez ní zůstane kreslená plachta. */
  photoId?: string;
}

interface HomeMatch {
  homeTeamId: string;
  /** Co se na tribunách semlelo — rubrika kotle to nesmí přejít mlčením. */
  incidenty: string[];
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
  attendance: number;
  weather: string | null;
  capacity: number;
  fillPct: number;
  ultrasStand: number;
  ultrasText: string | null;
  bannerColor: string;
  textColor: string;
  primaryColor: string;
  secondaryColor: string;
  /** Tribuna, na které kotel stojí (pro fotku plachty). */
  stand: NonNullable<UltrasBanner["stand"]>;
}

const FACILITY_KEYS = ["changing_rooms", "showers", "refreshments", "stands", "stand_main", "stand_opposite", "stand_goal_west", "stand_goal_east", "stand_ext_capacity", "parking", "fence", "roof", "ultras_stand", "toilets", "security", "cage", "vip_box"];

function isLightHex(hex: string): boolean {
  const c = hex.replace("#", "");
  const r = parseInt(c.substring(0, 2), 16) || 0;
  const g = parseInt(c.substring(2, 4), 16) || 0;
  const b = parseInt(c.substring(4, 6), 16) || 0;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150;
}

/** "1240" -> "1 240" (bez Intl, který je na Workers omezený). */
function fmtNum(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** Popisky kotle bez plachty podle úrovně tribuny pro kotel. */
const CAPTIONS: Record<1 | 2 | 3, readonly string[]> = {
  1: ["pár vlajek, o to větší hlas", "malý kotel, velké hrdlo", "jedna vlajka a hodně řevu", "deset lidí, hluk za padesát", "bez bubnu, zato od srdce"],
  2: ["vlajky a buben", "buben udával tempo celý zápas", "vlajky nad hlavou, šály na krku", "rytmus z bubnu až na náves", "zpívalo se i za stavu, kdy nebylo proč"],
  3: ["vlajky, bubny, plné hrdlo", "kotel, který je slyšet až u kostela", "stěna z vlajek a šál", "zpěv od výkopu do konce", "tady hrálo o jednoho hráče víc"],
};

/** Popisek pro kotel bez „nej" titulu — plachta má přednost, jinak podle vybavení kotle. */
function plainCaption(m: HomeMatch): string {
  if (m.ultrasText) return `plachta „${m.ultrasText}“`;
  const pool = CAPTIONS[m.ultrasStand >= 3 ? 3 : m.ultrasStand === 2 ? 2 : 1];
  return pool[seedFromString(`${m.homeTeamId}|${m.attendance}`) % pool.length];
}

/** Vybere kotle do galerie — VŠECHNY týmy s kotlem, „nej" (návštěva, zaplněnost, velikost kotle) jdou první. */
function pickGallery(homeMatches: HomeMatch[]): UltrasPhoto[] {
  const cands = homeMatches.filter((m) => m.ultrasStand > 0);
  if (cands.length === 0) return [];
  const used = new Set<string>();
  const chosen: UltrasPhoto[] = [];
  const add = (m: HomeMatch | undefined, caption: string) => {
    if (!m || used.has(m.homeTeamId)) return;
    used.add(m.homeTeamId);
    chosen.push({
      teamId: m.homeTeamId,
      teamName: m.homeName,
      ultrasText: m.ultrasText ?? "",
      bannerColor: m.bannerColor,
      textColor: m.textColor,
      level: m.ultrasStand,
      attendance: m.attendance,
      capacity: m.capacity,
      fillPct: m.fillPct,
      caption,
    });
  };
  const byAtt = [...cands].sort((a, b) => b.attendance - a.attendance);
  add(byAtt[0], `${fmtNum(byAtt[0].attendance)} diváků, nejvíc v kole`);

  // Při shodné zaplněnosti (běžné — vyprodáno má víc stadionů) rozhodne počet diváků.
  const byFill = [...cands]
    .sort((a, b) => b.fillPct - a.fillPct || b.attendance - a.attendance)
    .find((m) => !used.has(m.homeTeamId));
  add(byFill, byFill ? "nejnabitější kotel kola" : "");

  const byLevel = [...cands]
    .sort((a, b) => b.ultrasStand - a.ultrasStand || (b.ultrasText ? 1 : 0) - (a.ultrasText ? 1 : 0))
    .find((m) => !used.has(m.homeTeamId));
  add(byLevel, byLevel ? (byLevel.ultrasStand >= 3 ? "největší kotel v lize" : plainCaption(byLevel)) : "");

  // Zbytek — každý kotel v kole má v galerii svoje místo, řazeno podle návštěvy.
  for (const m of byAtt) add(m, plainCaption(m));

  return chosen;
}

/** Deterministický fallback text (když Gemini selže / chybí klíč). Rubrika vyjde vždy. */
function fallbackArticle(gameWeek: number, homeMatches: HomeMatch[]): string {
  // Každé kolo jiná skladba vět, stejné kolo pokaždé stejná.
  const pick = <T,>(pool: readonly T[], salt: string): T => pool[seedFromString(`${gameWeek}|${homeMatches[0]?.homeTeamId ?? ""}|${salt}`) % pool.length];
  if (homeMatches.length === 0) {
    return `Kotel po ${gameWeek}. kole\n${pick([
      "Toto kolo se doma nehrálo, tak jsme si dali pauzu na pivo.",
      "Doma nic, tribuny prázdné a bubny pod plachtou. Příště to doženeme.",
      "Kolo bez domácích zápasů. Aspoň si odpočinou hlasivky.",
    ], "empty")}`;
  }
  const byAtt = [...homeMatches].sort((a, b) => b.attendance - a.attendance);
  const top = byAtt[0];
  const bottom = byAtt[byAtt.length - 1];
  const parts: string[] = [];
  parts.push(pick([
    `Kotel hodnotí ${gameWeek}. kolo`, `Kdo řval v ${gameWeek}. kole nejvíc`, `Tribuny po ${gameWeek}. kole`,
    `${gameWeek}. kolo očima kotle`, `Šály, bubny a ${gameWeek}. kolo`,
  ], "headline"));
  const most = `**${top.homeName}** (${fmtNum(top.attendance)})`;
  const least = `**${bottom.homeName}** (${fmtNum(bottom.attendance)})`;
  parts.push(top === bottom
    ? `Doma se hrálo jen jednou, diváky počítal ${most}.`
    : pick([
      `Nejvíc diváků v kole: ${most}. Nejmíň: ${least}.`,
      `Kdo přišel pozdě, stál. Nejplnější návštěvu kola hlásí ${most}, nejklidněji bylo jinde: ${least}.`,
      `Pokladna s nejdelší frontou: ${most}. Na opačném konci tabulky návštěv: ${least}.`,
      `Lidi táhl hlavně ${most}. Místo na lavičce se našlo tady: ${least}.`,
    ], "attendance"));
  const byFill = [...homeMatches].sort((a, b) => b.fillPct - a.fillPct || b.attendance - a.attendance)[0];
  parts.push(pick([
    `Nejlepší atmosféra kola: **${byFill.homeName}**, bylo tam ${fullnessDesc(byFill.fillPct)}.`,
    `Kde to vřelo nejvíc? **${byFill.homeName}**, tam bylo ${fullnessDesc(byFill.fillPct)}.`,
    `Potlesk pro tribunu, kterou má **${byFill.homeName}**. Bylo na ní ${fullnessDesc(byFill.fillPct)}.`,
  ], "fill"));
  const banners = homeMatches.filter((m) => m.ultrasText);
  if (banners.length > 0) {
    parts.push(`${pick(["Na plachtách viselo", "Z plotu jsme opsali", "Plachty kola", "Co se dalo číst na tribunách"], "banners")}: ${banners.map((m) => `**${m.homeName}** „${m.ultrasText}“`).join(", ")}.`);
  }
  const kotle = homeMatches.filter((m) => m.ultrasStand > 0 && !m.ultrasText);
  if (kotle.length > 0) {
    parts.push(`${pick(["Bez plachty, zato s vlajkami", "Plachtu nemají, hlasivky ano", "Na látku nedošlo, na zpěv ano"], "flags")}: ${kotle.map((m) => `**${m.homeName}**`).join(", ")}.`);
  }
  const bordel = homeMatches.filter((m) => m.incidenty.length > 0);
  if (bordel.length > 0) {
    parts.push(`${pick(["Ne všude ale zůstalo u fandění", "A teď to horší", "Delegáti měli co psát", "Za tohle se neplácá po zádech"], "trouble")}: ${bordel.map((m) => `**${m.homeName}**: ${m.incidenty[0]}`).join(" ")}`);
  }
  return parts.join("\n");
}

export async function generateUltrasReport(
  db: D1Database,
  geminiApiKey: string,
  calendarId: string,
  aiCtx?: AiContext,
  /** Workers AI a R2 pro fotky plachet. Bez nich zůstanou kreslené plachty. */
  media?: { ai?: Ai; bucket?: R2Bucket },
): Promise<{ newsId: string | null; photos: number; skipped: boolean }> {
  // 1. Odvodit league_id, game_week, season_number z kalendáře.
  const cal = await db
    .prepare("SELECT league_id, game_week, season_number FROM season_calendar WHERE id = ?")
    .bind(calendarId)
    .first<{ league_id: string; game_week: number; season_number: number }>();
  if (!cal) {
    logger.warn({ module: "ultras-report" }, `calendar not found: ${calendarId}`);
    return { newsId: null, photos: 0, skipped: true };
  }
  const { league_id: leagueId, game_week: gameWeek, season_number: seasonNumber } = cal;

  // 2. Idempotence — existuje už report pro tuhle ligu, sezónu a kolo?
  const existing = await db
    .prepare("SELECT 1 FROM ultras_reports WHERE league_id = ? AND season_number = ? AND game_week = ?")
    .bind(leagueId, seasonNumber, gameWeek)
    .first();
  if (existing) return { newsId: null, photos: 0, skipped: true };

  // Kdo kotel popisuje — patriot, pokud ho redakce má.
  const { redaktorProRubriku, pokynyProRedaktora } = await import("./journalists");
  const redaktor = await redaktorProRubriku(db, leagueId, "ultras_report", calendarId);

  // 3. Načíst domácí zápasy kola + stadion + barvy klubu.
  const rows = await db
    .prepare(
      `SELECT m.home_team_id, m.home_score, m.away_score, m.attendance, m.weather,
              t1.name AS home_name, t2.name AS away_name,
              t1.primary_color AS home_primary, t1.secondary_color AS home_secondary,
              s.capacity, s.changing_rooms, s.showers, s.refreshments, s.stands, s.stand_main, s.stand_opposite, s.stand_goal_west, s.stand_goal_east, s.stand_ext_capacity, s.parking, s.fence, s.roof, s.ultras_stand, s.toilets, s.security, s.cage, s.vip_box,
              s.ultras_text, s.ultras_banner_color, s.ultras_text_color,
              m.fan_incidents
       FROM matches m
       JOIN teams t1 ON m.home_team_id = t1.id
       JOIN teams t2 ON m.away_team_id = t2.id
       LEFT JOIN stadiums s ON s.team_id = m.home_team_id
       WHERE m.calendar_id = ? AND m.status = 'simulated'`,
    )
    .bind(calendarId)
    .all();

  const homeMatches: HomeMatch[] = (rows.results as Record<string, unknown>[]).map((r) => {
    const facilities: Record<string, number> = {};
    for (const k of FACILITY_KEYS) facilities[k] = (r[k] as number) ?? 0;
    const capacity = Math.max(1, ((r.capacity as number) ?? 200) + calculateFacilityEffects(facilities).capacityBonus);
    const attendance = (r.attendance as number) ?? 0;
    const primary = (r.home_primary as string) ?? "#2D5F2D";
    const bannerColor = (r.ultras_banner_color as string | null) ?? primary;
    const textColor = (r.ultras_text_color as string | null) ?? (isLightHex(bannerColor) ? "#1a1a1a" : "#ffffff");
    let incidenty: string[] = [];
    try {
      const raw = r.fan_incidents as string | null;
      if (raw) {
        incidenty = (JSON.parse(raw) as Array<{ text?: string }>)
          .map((i) => i.text ?? "")
          .filter(Boolean);
      }
    } catch (e) {
      logger.warn({ module: "ultras-report" }, "nečitelné výtržnosti u zápasu", e);
    }
    return {
      homeTeamId: r.home_team_id as string,
      incidenty,
      homeName: r.home_name as string,
      awayName: r.away_name as string,
      homeScore: (r.home_score as number) ?? 0,
      awayScore: (r.away_score as number) ?? 0,
      attendance,
      weather: (r.weather as string | null) ?? null,
      capacity,
      fillPct: Math.round((100 * attendance) / capacity),
      ultrasStand: (r.ultras_stand as number) ?? 0,
      ultrasText: (r.ultras_text as string | null) ?? null,
      bannerColor,
      textColor,
      primaryColor: primary,
      secondaryColor: (r.home_secondary as string) ?? "#ffffff",
      stand: ultrasStandFromStadium({
        stand_goal_west: r.stand_goal_west as number | null,
        stands: r.stands as number | null,
        roof: r.roof as number | null,
        cage: r.cage as number | null,
      }),
    };
  });

  // 4. Galerie kotlů.
  const photos = pickGallery(homeMatches);
  // 4b. Fotky plachet místo kreslených. Nápis kontroluje Gemini, jen když kolo Gemini
  //     píše: testing jede přes Workers AI a nemá ujídat produkční kvótu.
  if (media?.ai && media.bucket) {
    const ocrKey = (aiCtx?.provider ?? "gemini") === "gemini" ? geminiApiKey : undefined;
    await addUltrasPhotos(media.ai, media.bucket, photos, homeMatches, ocrKey);
  }

  // 5. Článek přes Gemini (fallback při selhání).
  let article = "";
  try {
    article = await callUltrasModel(aiCtx ?? { provider: "gemini", geminiApiKey }, gameWeek, homeMatches, photos,
      redaktor ? pokynyProRedaktora(redaktor) : undefined);
  } catch (e) {
    logger.warn({ module: "ultras-report" }, "gemini failed, using fallback", e);
  }
  if (!article || article.trim().length < 10) article = fallbackArticle(gameWeek, homeMatches);

  const lines = article.trim().split("\n");
  // Model občas vrátí titulek v markdownu — FE ho renderuje doslova, tak ho očistíme (vzor ai-reporter.ts).
  const headline = (lines.shift() ?? `Kotel hodnotí ${gameWeek}. kolo`)
    .replace(/^#+\s*/, "")
    .replace(/^\*+/, "")
    .replace(/\*+$/, "")
    .trim();
  const body = lines.join("\n").trim() || headline;

  // 6. Zápis news + ultras_reports.
  const newsId = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO news (id, league_id, type, headline, body, game_week, season_number, journalist_id, created_at) VALUES (?, ?, 'ultras_report', ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))",
    )
    .bind(newsId, leagueId, headline, body, gameWeek, seasonNumber ?? 1, redaktor?.id ?? null)
    .run();
  await db
    .prepare(
      "INSERT OR IGNORE INTO ultras_reports (id, league_id, calendar_id, game_week, season_number, news_id, photos_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(crypto.randomUUID(), leagueId, calendarId, gameWeek, seasonNumber ?? 1, newsId, JSON.stringify(photos))
    .run();

  return { newsId, photos: photos.length, skipped: false };
}

/**
 * Doplní kotlům s plachtou fotku (`photoId`). Bere barvy šál z klubových barev
 * domácích. Plachty bez nápisu a ty nad limit kola zůstanou kreslené.
 */
export async function addUltrasPhotos(
  ai: Ai,
  bucket: R2Bucket,
  photos: UltrasPhoto[],
  teams: Array<{ homeTeamId: string; primaryColor: string; secondaryColor: string; stand?: UltrasBanner["stand"] }>,
  ocrKey?: string,
): Promise<number> {
  let added = 0;
  for (const ph of photos) {
    if (added >= ULTRAS_PHOTOS_PER_REPORT || ph.photoId || !ph.ultrasText?.trim()) continue;
    const team = teams.find((t) => t.homeTeamId === ph.teamId);
    // Seed z id fotky, ne z týmu: se stejnou plachtou by jinak kotel měl každé kolo tutéž fotku.
    const photoId = crypto.randomUUID();
    // Fotka je jen ozdoba: když generování spadne nečekanou chybou, report musí vyjít s kreslenou plachtou.
    const id = await generateUltrasPhoto(ai, bucket, {
      ultrasText: ph.ultrasText,
      bannerColor: ph.bannerColor,
      textColor: ph.textColor,
      primaryColor: team?.primaryColor ?? ph.bannerColor,
      secondaryColor: team?.secondaryColor ?? ph.textColor,
      level: ph.level,
      stand: team?.stand,
    }, photoId, seedFromString(photoId), ocrKey)
      .catch((e: unknown) => { logger.warn({ module: "ultras-report" }, `fotka plachty ${ph.teamName} spadla`, e); return null; });
    if (id) { ph.photoId = id; added++; }
    else logger.warn({ module: "ultras-report" }, `fotka plachty ${ph.teamName} se nepovedla, zůstane kreslená`);
  }
  return added;
}

/** Inline Gemini REST volání (vzor ai-reporter.ts). Volný text, 1. řádek = headline. */
/** Kotel popsaný lidsky (bez herních „level" termínů) — pro grounding Gemini. */
function kotelDesc(level: number): string {
  if (level >= 3) return "velký kotel (spousta vlajek, bubny)";
  if (level === 2) return "pořádný kotel (vlajky, buben)";
  if (level === 1) return "malý kotel (pár vlajek)";
  return "bez kotle";
}

/** Zaplněnost stadionu slovy (bez procent) — fanouškovské, ne stats. */
function fullnessDesc(fillPct: number): string {
  if (fillPct >= 95) return "vyprodáno";
  if (fillPct >= 80) return "narváno";
  if (fillPct >= 55) return "slušně zaplněno";
  if (fillPct >= 30) return "poloprázdno";
  return "skoro prázdno";
}

async function callUltrasModel(
  aiCtx: AiContext,
  gameWeek: number,
  homeMatches: HomeMatch[],
  photos: UltrasPhoto[],
  pokynyRedaktora?: string,
): Promise<string> {
  const facts = homeMatches
    .map((m) => `- ${m.homeName} (doma) vs ${m.awayName} ${m.homeScore}:${m.awayScore}: dorazilo ${m.attendance} diváků (${fullnessDesc(m.fillPct)}), ${kotelDesc(m.ultrasStand)}${m.ultrasText ? `, na plachtě „${m.ultrasText}"` : ""}${m.weather ? `, ${m.weather}` : ""}`)
    .join("\n");
  const bordel = homeMatches.filter((m) => m.incidenty.length > 0);
  const bordelNote = bordel.length
    ? `NA TRIBUNÁCH SE STALO (zmiň to, jsi u toho byl): ${bordel.map((m) => `${m.homeName}: ${m.incidenty.join(" ")}`).join(" | ")}`
    : "Tohle kolo se nikde nic nesemlelo, delegát nemá co zapsat.";
  const galleryNote = photos.length
    ? `Na fotkách budou kotle: ${photos.map((p) => `${p.teamName} (${p.caption})`).join("; ")}.`
    : "V tomto kole neměl doma pořádný kotel nikdo, zmiň to s nadhledem.";
  const banners = homeMatches.filter((m) => m.ultrasText);
  const bannerNote = banners.length
    ? `PLACHTY, které MUSÍŠ všechny zmínit i s doslovným nápisem: ${banners.map((m) => `${m.homeName} — „${m.ultrasText}"`).join("; ")}.`
    : "V tomto kole nikdo nevyvěsil plachtu s nápisem.";

  const prompt = `${pokynyRedaktora ? pokynyRedaktora + "\n\n" : ""}Píšeš fanouškovský zpravodaj "Prales Ultras" v amatérské fotbalové lize. Píšeš z pohledu lidí na kotli, zaujatě pro atmosféru, s vtipem a nadsázkou, ale VÝHRADNĚ z dodaných dat — NIKDY nevymýšlej jména ani čísla.

Napiš článek (150–250 slov) hodnotící ATMOSFÉRU ${gameWeek}. kola. Páteří je žebříček:
- kam přišlo NEJVÍC lidí a kam NEJMÍŇ,
- kde bylo vyprodáno / plný dům a kde zely ochozy prázdnotou,
- projdi VŠECHNY týmy, co měly kotel — žádný nevynech, i kdyby jen jednou větou,
- pokud se někde něco semlelo, napiš o tom — jsi fanoušek, ne mluvčí svazu, takže
  bez moralizování, ale ani bez zamlčování.

PLACHTY: nápisy na plachtách jsou fanouškovský folklor a kotelní recese — patří ke koloritu jako buben. Cituj je doslova tak, jak jsou, a ber je s humorem a nadsázkou. Neupravuj je, necenzuruj, nekomentuj vážně a nemoralizuj nad nimi — jsi fanoušek na kotli, ne rozhodčí. Když je nápis provokativní nebo ujetý, prostě to odlehči vtipem.

DŮLEŽITÉ: Píšeš jako fanoušek, NE jako hra. NIKDY nepoužívej herní ani technické termíny ani procenta zaplněnosti — žádné „level", „úroveň", čísla úrovní kotle, „fill", „kapacita", „X % zaplněno / z kapacity". Počty diváků (kolik lidí dorazilo) používej klidně. Zaplněnost a kotel popiš lidsky: vyprodáno / narváno / poloprázdno, velký/malý kotel, kolik vlajek, jestli buší buben, jestli visí plachta.

DATA (jen tato smíš použít):
${facts}

${bannerNote}

${bordelNote}

${galleryNote}

Formát: PRVNÍ ŘÁDEK je úderný titulek (bez markdownu). Další řádky jsou tělo článku. V těle smíš zvýraznit **tučně** názvy týmů a klíčová čísla. Piš česky.`;

  const { generateText } = await import("../lib/ai-provider");
  const text = await generateText(aiCtx, prompt, {
    maxTokens: 2048,
    temperature: 0.6,
    module: "ultras-report",
    // Texty plachet píšou hráči a bývají provokativní — jinak model odpověď utne.
    safetySettings: [
      { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_ONLY_HIGH" },
      { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_ONLY_HIGH" },
      { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_ONLY_HIGH" },
      { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_ONLY_HIGH" },
    ],
  });
  // Házíme dál — volající to chytá a použije fallback text.
  if (!text) throw new Error("generátor vrátil prázdnou odpověď");
  return text;
}
