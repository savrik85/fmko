/**
 * Chorály v databázi.
 *
 * Denní tick se podívá, co z dnešního stavu dává smysl, a porovná to s tím, co
 * se už zpívá. Nové založí, těm, jejichž důvod trvá, přidá na síle, a ty, na
 * které se zapomnělo, uzavře.
 *
 * Chorál je záměrně trvalejší než příspěvek na Tribuně: „tohle se u nás zpívá
 * od podzimu" je jiná informace než „někdo to jednou napsal".
 */

import { createRng } from "../generators/rng";
import { seedFromString } from "../lib/seed";
import { logger } from "../lib/logger";
import {
  vymysliChoraly, silaPo, PRAH_ZAPOMENUTI, chantSilaWord, domaciChoral,
  type ChantStav, type ChantKind, type DomovStav,
} from "../engine/fan-chants";
import {
  calledName, COMPLAINTS, complaintFromReason, complaintQuota, MALA_OBEC, shoutNames, surname, type ComplaintKey, type FavouriteProfile,
} from "../engine/fan-chant-catalog";
import { chantFault, isSameChant, unknownShout } from "../engine/fan-chant-check";
import { korektorSchvalil, slovaSponzoru } from "../engine/fan-banner-ai";
import { rivaloveKlubu, rivalTown } from "./fan-rivalries";
import { refereeGrievance } from "./fan-referee";
import { askFanWriter } from "./fan-writer";
import { promptChantEditor, promptChoralu, zkontrolujChoral, type ChantTema } from "../engine/fan-chant-inspirace";
import type { FanGroupRow } from "./fan-group-generator";
import type { Bindings } from "../index";

const M = "fan-chants";

type ChantEnv = Pick<Bindings, "CACHE_KV" | "GEMINI_API_KEY" | "AI" | "AI_GATEWAY_URL">;
export type NewChant = { kind: ChantKind; text: string; duvod: string };

export interface ChantRow {
  id: string;
  team_id: string;
  group_id: string | null;
  kind: string;
  text: string;
  duvod: string;
  sila: number;
  since_game_date: string | null;
  status: string;
  /** Klíče v R2 na dvě verze od Suna. Null = ještě se nenahrávalo. */
  audio_a: string | null;
  audio_b: string | null;
  /** Kterou verzi si manažer vybral: 'a' nebo 'b'. */
  audio_vybrana: string | null;
  /** Rozpracovaná objednávka u Suna. */
  audio_task_id: string | null;
}

/** Co se u klubu zpívá. Seřazeno od nejhlasitějšího. */
export async function nactiChoraly(db: D1Database, teamId: string): Promise<Array<ChantRow & { silaWord: string }>> {
  const rows = await db
    .prepare("SELECT * FROM fan_chants WHERE team_id = ? AND status = 'zpiva' ORDER BY sila DESC")
    .bind(teamId)
    .all<ChantRow>()
    .catch((e) => { logger.warn({ module: M }, `chorály ${teamId}`, e); return { results: [] as ChantRow[] }; });
  return rows.results.map((r) => ({ ...r, silaWord: chantSilaWord(r.sila) }));
}

/** Klub soutěže s tím, co se smí a nesmí zpívat. */
export interface LeagueClub {
  id: string; name: string; village: string | null; coach: string | null;
  /** Názvy hlavních sponzorů oddělené čárkou, viz PAST_SPONSORS_SQL. */
  mainSponsors: string | null;
}

/** Co se zpívá v celé soutěži. Z toho se pozná opakování, sponzor i počet stejných stížností. */
export interface LeagueChants {
  clubs: number;
  villages: string[];
  /** Obce, hráči a trenéři. V chorálu být smí a při porovnávání vět se vynechávají. */
  names: string[];
  sponsors: string[];
  chants: Array<{ teamId: string; kind: string; text: string; duvod: string; status: string }>;
}

/**
 * Hlavní sponzoři klubu i z minulých smluv. Klub se po podpisu nové smlouvy přejmenuje,
 * ale chorál o starém sponzorovi se zpívá dál („Ať leje, ZEFA, my tu chcem stát“).
 */
export const PAST_SPONSORS_SQL =
  "(SELECT GROUP_CONCAT(DISTINCT s.sponsor_name) FROM sponsor_contracts s WHERE s.team_id = t.id AND s.category = 'main') AS mainSponsors";

export async function loadLeagueChants(db: D1Database, teamId: string): Promise<LeagueChants> {
  const [clubs, chants] = await Promise.all([
    db.prepare(
      `SELECT t.id, t.name, v.name AS village, m.name AS coach, ${PAST_SPONSORS_SQL}
         FROM teams t LEFT JOIN villages v ON v.id = t.village_id LEFT JOIN managers m ON m.team_id = t.id
        WHERE t.id = ?1 OR t.league_id = (SELECT league_id FROM teams WHERE id = ?1)`,
    ).bind(teamId).all<LeagueClub>()
      .catch((e) => { logger.warn({ module: M }, `kluby soutěže ${teamId}`, e); return { results: [] as never[] }; }),
    // Vlastní zapomenuté taky, ať se klubu po čase nevrátí stejná věta.
    db.prepare(
      `SELECT c.team_id AS teamId, c.kind, c.text, c.duvod, c.status FROM fan_chants c WHERE c.team_id = ?1
       UNION ALL
       SELECT c.team_id, c.kind, c.text, c.duvod, c.status
         FROM teams t JOIN fan_chants c ON c.team_id = t.id AND c.status = 'zpiva'
        WHERE t.league_id = (SELECT league_id FROM teams WHERE id = ?1) AND t.id <> ?1`,
    ).bind(teamId).all<LeagueChants["chants"][number]>()
      .catch((e) => { logger.warn({ module: M }, `chorály soutěže ${teamId}`, e); return { results: [] as never[] }; }),
  ]);
  return leagueChants(clubs.results, chants.results);
}

/** Složí přehled soutěže z řádků databáze. */
export function leagueChants(
  clubs: readonly LeagueClub[],
  chants: LeagueChants["chants"],
): LeagueChants {
  const villages = clubs.map((c) => c.village).filter((v): v is string => !!v);
  const favourites = chants.map((c) => c.duvod.match(/^(.+) je miláček kotle/)?.[1]).filter((n): n is string => !!n);
  return {
    clubs: new Set(clubs.map((c) => c.id)).size,
    villages,
    names: [...villages, ...clubs.map((c) => c.coach).filter((c): c is string => !!c), ...favourites],
    sponsors: slovaSponzoru(clubs.flatMap((c) => [c.name, c.mainSponsors ?? ""]), villages),
    chants: [...chants],
  };
}

/**
 * Jeden herní den chorálů.
 *
 * Vrací nově vzniklé, aby se o nich dalo napsat na Tribunu. Zapomenuté se
 * nehlásí: na to, že se něco přestalo zpívat, nikdo transparent nevěší.
 */
export async function tikChoralu(
  db: D1Database,
  teamId: string,
  groups: readonly FanGroupRow[],
  gameDate: string,
  /**
   * Když je k dispozici, nový chorál napíše model. Katalog zůstává zálohou pro
   * případ, že je generování vypnuté nebo vrátí něco nepoužitelného.
   */
  env?: ChantEnv,
  /** Jen vymění vadné chorály. Síla ostatních se nemění a nic dalšího nevznikne. */
  onlyFaulty = false,
): Promise<NewChant[]> {
  const kotel = groups.find((g) => g.kind === "kotel") ?? groups[0];
  if (!kotel) return [];

  const league = await loadLeagueChants(db, teamId);
  const stav = await sestavStav(db, teamId, kotel, gameDate, league);
  const own = await db.prepare(
    "SELECT v.name AS village FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = ?",
  ).bind(teamId).first<{ village: string }>()
    .catch((e) => { logger.warn({ module: M }, "obec pro chorál", e); return null; });
  const village = own ? calledName(own.village) : null;
  const names = [...league.names, stav.oblibenec, stav.trener, stav.rival?.village].filter((n): n is string => !!n);

  const rng = createRng(seedFromString(`chorál|${teamId}|${gameDate.slice(0, 10)}`));
  const navrhy = vymysliChoraly(stav, rng.random(), (text) => rejection(text, league, names) !== null);
  const podleDruhu = new Map(navrhy.map((n) => [n.kind, n]));

  const zive = await db
    .prepare("SELECT * FROM fan_chants WHERE team_id = ? AND status = 'zpiva'")
    .bind(teamId).all<ChantRow>()
    .catch((e) => { logger.warn({ module: M }, `živé chorály ${teamId}`, e); return { results: [] as ChantRow[] }; });

  const stmts: D1PreparedStatement[] = [];
  const nove: NewChant[] = [];
  const replaced = new Set<ChantKind>();
  const forget = (id: string, sila: number) => stmts.push(db.prepare(
    "UPDATE fan_chants SET status = 'zapomenut', sila = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?",
  ).bind(sila, id));

  // Co se už zpívá: buď důvod trvá a sílí, nebo slábne a zapomene se.
  for (const z of zive.results) {
    // Domácí chorál se nezapomíná, o ten se stará `zalozDomaciChoral`.
    if (z.kind === "domov") continue;
    const kind = z.kind as ChantKind;
    const navrh = podleDruhu.get(kind);

    // Vadný text (useknutý, anglický, se sponzorem) jde pryč hned. Nový převezme sílu, ať
    // klub nepřijde o to, co si kotel vyzpíval. Když by i náhrada měla vadu, starý zůstane,
    // jinak by se text měnil každý den.
    const fault = chantFault(z.text, { sponsors: league.sponsors, names })
      ?? complaintFault(z, teamId, league);
    if (fault && !(navrh && chantFault(navrh.text, { sponsors: league.sponsors, names }))) {
      logger.info({ module: M, teamId }, `chorál končí (${fault}): ${z.text}`);
      forget(z.id, z.sila);
      if (navrh) { navrh.sila = Math.max(navrh.sila, z.sila); replaced.add(kind); }
      continue;
    }
    if (onlyFaulty) continue;

    const sila = silaPo(z.sila, !!navrh);
    if (sila < PRAH_ZAPOMENUTI) { forget(z.id, sila); continue; }
    // Kotel má nového miláčka (rivala, stížnost): o tom starém se zpívat
    // přestane a níž vznikne nový chorál s vlastním textem i nahrávkou.
    // Přepsat jen text by nechalo starou nahrávku se starým jménem.
    if (navrh?.predmet && !z.duvod.includes(navrh.predmet)) { forget(z.id, z.sila); continue; }
    // Text i nahrávka zůstávají, mění se jen důvod (třeba delší série). Jinak by
    // se chorál přepisoval a „zpívá se od podzimu" by nic neznamenalo.
    stmts.push(db.prepare(
      `UPDATE fan_chants SET sila = ?, duvod = ?, last_game_date = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?`,
    ).bind(sila, navrh?.duvod ?? z.duvod, gameDate, z.id));
    podleDruhu.delete(kind);
  }

  // Co zbylo, je nové. Text napíše model, katalog je záloha.
  //
  // Generuje se JEN při vzniku, ne každý den: chorál pak žije měsíce, takže
  // jeden klub spotřebuje pár vygenerovaných vět za sezónu, ne za zápas.
  for (const [kind, n] of podleDruhu) {
    if (onlyFaulty && !replaced.has(kind)) continue;
    const text = await napisChoral(env, {
      tema: kind, obec: village, zaloha: n.text,
      fakta: faktaProTema(kind, stav),
      povinne: povinneSlovo(kind, stav),
      jmena: [stav.oblibenec, stav.trener].filter((j): j is string => !!j),
      nazvy: [village, stav.rival?.village].filter((v): v is string => !!v),
      seed: seedFromString(`motiv|${teamId}|${kind}|${gameDate.slice(0, 10)}`),
      league, names,
    });
    stmts.push(insertChant(db, { teamId, groupId: kotel.id, kind, text, duvod: n.duvod, sila: n.sila, gameDate }));
    league.chants.push({ teamId, kind, text, duvod: n.duvod, status: "zpiva" });
    nove.push({ kind, text, duvod: n.duvod });
  }

  if (stmts.length > 0) {
    await db.batch(stmts).catch((e) => { logger.warn({ module: M }, `zápis chorálů ${teamId}`, e); });
  }
  return nove;
}

/**
 * Zápis nového chorálu. Dva souběžné běhy hlídá jedinečný index na druh živého chorálu.
 * Přípona v id je tu kvůli výměně: v jednom dni může jeden chorál skončit a druhý začít.
 */
function insertChant(db: D1Database, c: {
  teamId: string; groupId: string | null; kind: ChantKind; text: string; duvod: string; sila: number; gameDate: string;
}): D1PreparedStatement {
  return db.prepare(
    `INSERT OR IGNORE INTO fan_chants
       (id, team_id, group_id, kind, text, duvod, sila, since_game_date, last_game_date, status)
     VALUES (?,?,?,?,?,?,?,?,?, 'zpiva')`,
  ).bind(
    `chant-${c.teamId}-${c.kind}-${c.gameDate.slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`,
    c.teamId, c.groupId, c.kind, c.text, c.duvod, c.sila, c.gameDate, c.gameDate,
  );
}

/** Proč se věta do soutěže nehodí: má vadu, nebo už ji někdo zpívá. Null = v pořádku. */
function rejection(text: string, league: LeagueChants, names: readonly string[], homeVillage?: string): string | null {
  const fault = chantFault(text, { sponsors: league.sponsors, names, homeVillage });
  if (fault) return fault;
  const stranger = unknownShout(text, names);
  if (stranger) return `neznámé jméno ${stranger}`;
  return league.chants.some((c) => isSameChant(c.text, text, names)) ? "v soutěži se už zpívá" : null;
}

/** Kolik jiných klubů v soutěži zpívá o tomtéž nedostatku. */
function othersComplaining(key: ComplaintKey, teamId: string, league: LeagueChants): number {
  return league.chants.filter((c) =>
    c.teamId !== teamId && c.kind === "vybaveni" && c.status === "zpiva" && complaintFromReason(c.duvod) === key).length;
}

/** O stejném nedostatku smí zpívat jen jeden klub z deseti, jinak celá soutěž zpívá o záchodech. */
function complaintFault(chant: { kind: string; duvod: string }, teamId: string, league: LeagueChants): string | null {
  const key = chant.kind === "vybaveni" ? complaintFromReason(chant.duvod) : null;
  return key && othersComplaining(key, teamId, league) >= complaintQuota(league.clubs)
    ? `o tomhle už zpívají jinde: ${COMPLAINTS[key].label}` : null;
}

/** Stav, ze kterého se chorály rodí. */
export async function sestavStav(
  db: D1Database,
  teamId: string,
  kotel: FanGroupRow,
  gameDate: string,
  league: LeagueChants,
): Promise<ChantStav> {
  const [tym, oblibenec, trener, kampan, rivalove, forma, stiznost, grievance] = await Promise.all([
    db.prepare("SELECT name FROM teams WHERE id = ?").bind(teamId).first<{ name: string }>()
      .catch((e) => { logger.warn({ module: M }, "název klubu", e); return null; }),
    db.prepare(
      `SELECT p.first_name, p.last_name, p.position, p.age,
              json_extract(p.physical, '$.weight') AS weightKg, json_extract(p.life_context, '$.occupation') AS job,
              EXISTS (SELECT 1 FROM transfer_offers o
                       WHERE o.to_team_id = p.team_id AND o.status IN ('pending','countered') AND o.player_id = p.id) AS wanted
       FROM fan_group_players fgp
       JOIN players p ON p.id = fgp.player_id
       WHERE fgp.group_id = ? AND fgp.stance = 'oblibenec' AND p.status = 'active'`,
    ).bind(kotel.id).first<{ first_name: string; last_name: string; wanted: number } & Omit<FavouriteProfile, "wanted">>()
      .catch((e) => { logger.warn({ module: M }, "miláček pro chorál", e); return null; }),
    db.prepare("SELECT name FROM managers WHERE team_id = ?").bind(teamId).first<{ name: string }>()
      .catch((e) => { logger.warn({ module: M }, "trenér pro chorál", e); return null; }),
    db.prepare(
      "SELECT 1 AS x FROM fan_campaigns WHERE team_id = ? AND kind = 'trener_ven' AND status IN ('sbira','splnena')",
    ).bind(teamId).first<{ x: number }>()
      .catch((e) => { logger.warn({ module: M }, "kampaň pro chorál", e); return null; }),
    rivaloveKlubu(db, teamId, gameDate, 1),
    (await import("./fan-banner")).formaKlubu(db, teamId),
    pickComplaint(db, teamId, league),
    refereeGrievance(db, teamId),
  ]);

  return {
    oblibenec: oblibenec ? `${oblibenec.first_name} ${oblibenec.last_name}` : null,
    favourite: oblibenec
      ? { position: oblibenec.position, weightKg: oblibenec.weightKg, age: oblibenec.age, job: oblibenec.job, wanted: !!oblibenec.wanted }
      : null,
    rival: rivalove[0] ? { nazev: rivalove[0].name, heat: rivalove[0].heat, ...await rivalTown(db, teamId, rivalove[0].teamId) } : null,
    trener: trener?.name ?? null,
    kampanProtiTreneru: !!kampan,
    serie: forma.serie,
    nalada: kotel.mood,
    heat: kotel.heat,
    stiznostNaVybaveni: stiznost,
    refereeGrievance: grievance,
    klub: tym?.name ?? "náš klub",
  };
}

/**
 * O jakém nedostatku stadionu se zpívá.
 *
 * Dřív se bralo první z pevného pořadí, takže dvacet klubů zpívalo o záchodech a o střeše.
 * Teď si klub drží, co už zpívá, jinak si vylosuje z toho, co mu opravdu chybí a o čem se
 * v soutěži ještě nezpívá. Stížnosti samotné tím nemizí, party je dál píšou na zeď.
 */
async function pickComplaint(db: D1Database, teamId: string, league: LeagueChants): Promise<string | null> {
  const s = await db
    .prepare(
      // Rezerva má vlastní řádek stadionu, ale všechno, co manažer staví, jde áčku. Zůstal by
      // jí navždy chorál o záchodech, se kterým se nedá nic dělat.
      `SELECT s.toilets, s.roof, s.refreshments, s.stands, s.ultras_stand, s.pitch_condition
         FROM stadiums s JOIN teams t ON t.id = s.team_id
        WHERE s.team_id = ? AND COALESCE(t.team_type, 'senior') <> 'u21'`,
    )
    .bind(teamId)
    .first<Record<string, number>>()
    .catch((e) => { logger.warn({ module: M }, "stadion pro stížnost", e); return null; });
  if (!s) return null;

  const missing: ComplaintKey[] = [];
  if ((s.toilets ?? 0) === 0) missing.push("toilets");
  if ((s.roof ?? 0) === 0) missing.push("roof");
  if ((s.refreshments ?? 0) === 0) missing.push("refreshments");
  if ((s.stands ?? 0) === 0) missing.push("stands");
  if ((s.ultras_stand ?? 0) === 0) missing.push("sector");
  if ((s.pitch_condition ?? 100) < 35) missing.push("pitch");

  const free = missing.filter((key) => othersComplaining(key, teamId, league) < complaintQuota(league.clubs));
  if (free.length === 0) return null;
  const current = league.chants.find((c) => c.teamId === teamId && c.kind === "vybaveni" && c.status === "zpiva");
  const currentKey = current ? complaintFromReason(current.duvod) : null;
  const key = currentKey && free.includes(currentKey)
    ? currentKey
    : free[Math.floor(createRng(seedFromString(`stížnost|${teamId}`)).random() * free.length) % free.length];
  return COMPLAINTS[key].label;
}

/**
 * Text chorálu od modelu.
 *
 * Proč model a ne jen katalog: vět může být šedesát a pořád je to losování
 * z jednoho seznamu. Dva kluby ve stejné situaci zpívaly doslova totéž. Chorál je
 * přitom to nejosobitější, co kotel má.
 *
 * Proč se to vyplatí: chorál vzniká VZÁCNĚ. Jeden na důvod, pak se zpívá
 * měsíce, dokud ten důvod trvá. Jde tedy o jednotky vět na klub za sezónu,
 * ne o generování při každém zobrazení.
 *
 * Model píše podle skutečných motivů z katalogu, text projde kontrolou kódu a pak
 * korektorem (druhé volání). Když je generování vypnuté nebo nic neprojde, zpívá se
 * věta z katalogu. Nikdy to nespadne a nikdy na stadionu nevisí nic rozbitého.
 */
export async function napisChoral(
  env: ChantEnv | undefined,
  opts: {
    tema: ChantTema; obec: string | null; zaloha: string;
    /** Hotové věty, ze kterých model čerpá. Prázdné = negeneruje se. */
    fakta: string[];
    /** Slovo, které v textu musí padnout. */
    povinne: string | null;
    /** Jména, jejichž ohnutý tvar je důvod k zahození. */
    jmena: string[];
    /** Názvy, které smí stát jen v prvním pádě (obec, rival). */
    nazvy: string[];
    /** Určuje výběr ukázek. */
    seed: number;
    league: LeagueChants;
    names: readonly string[];
  },
): Promise<string> {
  if (!env || opts.fakta.length === 0) return opts.zaloha;
  try {
    const { aiContextFromEnv } = await import("../lib/ai-provider");
    const ctx = await aiContextFromEnv(env);
    if (ctx.provider === "off") return opts.zaloha;

    const taken = opts.league.chants.filter((c) => c.kind === opts.tema).map((c) => c.text).slice(0, 15);
    // Dva pokusy, každý s jiným výběrem ukázek.
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await askFanWriter(ctx, promptChoralu({
        tema: opts.tema, fakta: opts.fakta, obec: opts.obec, povinneSlovo: opts.povinne,
        seed: opts.seed + attempt * 7919, taken,
      }), { maxTokens: 120, temperature: 1.0, module: M });

      const kontrola = zkontrolujChoral(raw, {
        jmena: opts.jmena, musiObsahovat: opts.povinne, tema: opts.tema,
        nazvyVPrvnimPade: opts.nazvy, requireEnding: true,
      });
      const reason = kontrola.ok
        ? rejection(kontrola.text, opts.league, opts.names, opts.tema === "domov" ? opts.obec ?? undefined : undefined)
        : kontrola.duvod;
      if (!kontrola.ok || reason) {
        logger.info({ module: M }, `chorál od modelu zahozen (${reason}): ${raw}`);
        continue;
      }
      const verdict = await askFanWriter(ctx, promptChantEditor(kontrola.text, opts.fakta), { maxTokens: 5, temperature: 0, module: M });
      if (korektorSchvalil(verdict)) return shoutNames(kontrola.text, opts.jmena);
      logger.info({ module: M }, `korektor neschválil: ${kontrola.text} (${verdict})`);
    }
  } catch (e) {
    logger.warn({ module: M }, "generování chorálu selhalo, beru katalog", e);
  }
  return opts.zaloha;
}

/**
 * Slovo, bez kterého chorál na dané téma není chorál na to téma.
 *
 * Model bez téhle pojistky odběhne k obecnému fandění: na stížnost „chybí
 * záchody“ vrátil „Hej, Hot Peppers, do toho!“. U výhry a vzdoru se nic
 * povinného nevyžaduje, tam žádné konkrétní jméno být nemá.
 */
export function povinneSlovo(tema: ChantTema, s: ChantStav): string | null {
  switch (tema) {
    case "oblibenec": return s.oblibenec ? surname(s.oblibenec) : null;
    // Rival ze stejné obce se nejmenuje, viz `rivalTown`.
    case "rival": return s.rival?.village ?? null;
    case "trener_pro":
    case "trener_proti": return s.trener ? surname(s.trener) : null;
    case "vybaveni": {
      const key = s.stiznostNaVybaveni ? complaintFromReason(s.stiznostNaVybaveni) : null;
      return key ? COMPLAINTS[key].keyword : null;
    }
    default: return null;
  }
}

/** Hotová fakta k tématu. Model nesmí nic domýšlet, takže dostane jen tohle. */
export function faktaProTema(tema: ChantTema, s: ChantStav): string[] {
  switch (tema) {
    case "oblibenec":
      return s.oblibenec ? [`Miláček kotle se jmenuje ${s.oblibenec}.`, ...favouriteFacts(s.favourite)] : [];
    case "rival":
      return s.rival
        ? [
            s.rival.village
              ? `Náš rival je obec ${s.rival.village}, je to mezi námi dlouhodobě vyhrocené.`
              : "Náš rival je druhý klub ze stejné obce, je to mezi námi dlouhodobě vyhrocené.",
            ...(s.rival.bigger ? ["Jsou z většího města než my."] : []),
          ]
        : [];
    case "trener_proti":
      return s.trener ? [`Trenér se jmenuje ${s.trener} a sbíráme podpisy za jeho odvolání.`] : [];
    case "trener_pro":
      // Počet výher model nedostane: chorál zůstává, i když série roste („Tři výhry!“ po páté).
      return s.trener ? [`Trenér se jmenuje ${s.trener} a vyhráváme jeden zápas za druhým.`] : [];
    case "vyhra":
      return ["Vyhráváme jeden zápas za druhým."];
    case "vzdor":
      return [
        s.heat >= 60 ? "Jsme naštvaní na vedení klubu." : "Nálada je na dně, ale chodíme dál.",
        "Příště přijdeme zas.",
      ];
    case "vybaveni": {
      const key = s.stiznostNaVybaveni ? complaintFromReason(s.stiznostNaVybaveni) : null;
      return key ? [COMPLAINTS[key].fact] : [];
    }
    case "referee":
      return s.refereeGrievance ? [s.refereeGrievance] : [];
    // Domácí chorál si fakta nese vlastní cestou, `ChantStav` o obci neví.
    case "domov":
      return [];
  }
}

const POSITION_WORDS: Record<string, string> = { GK: "Je brankář.", DEF: "Hraje v obraně.", MID: "Hraje v záloze.", FWD: "Hraje v útoku." };

/** Co se o miláčkovi dá zpívat: post, váha, věk, povolání. */
function favouriteFacts(p: FavouriteProfile | null | undefined): string[] {
  if (!p) return [];
  const facts: string[] = [];
  if (p.position && POSITION_WORDS[p.position]) facts.push(POSITION_WORDS[p.position]);
  if ((p.weightKg ?? 0) >= 95) facts.push("Je to pořádný kus chlapa.");
  if ((p.age ?? 0) >= 36) facts.push("Je to veterán, moc už neběhá.");
  if (p.job && !/^(fotbalista|student|nezaměstnan)/i.test(p.job)) facts.push(`Povoláním je ${p.job.toLowerCase()}.`);
  if (p.wanted) facts.push("Stojí o něj jiný klub a my ho nechceme pustit.");
  return facts;
}

/**
 * Domácí chorál klubu.
 *
 * Jediný chorál, který nevzniká z dění, ale z místa. Drží se napořád a zpívá ho celý
 * stadion. Klub tak má co zpívat od prvního dne, ještě než si kotel stihne někoho oblíbit.
 * Nový vznikne, jen když ten starý nesedí: klub se přestěhoval do jiné obce, nebo je text vadný.
 *
 * Vrací nově založený chorál, nebo null, když se nic nemění.
 */
export async function zalozDomaciChoral(
  db: D1Database,
  teamId: string,
  groups: readonly FanGroupRow[],
  gameDate: string,
  env?: ChantEnv,
): Promise<NewChant | null> {
  const info = await db.prepare(
    `SELECT t.name AS klub, t.team_nickname AS prezdivka, t.team_type AS druh,
            v.name AS obec, v.district AS okres, v.population AS obyvatel
       FROM teams t LEFT JOIN villages v ON v.id = t.village_id
      WHERE t.id = ?`,
  ).bind(teamId).first<{
    klub: string; prezdivka: string | null; druh: string | null;
    obec: string | null; okres: string | null; obyvatel: number | null;
  }>().catch((e) => { logger.warn({ module: M }, `obec pro chorál ${teamId}`, e); return null; });

  // Bez obce nemá domácí chorál o čem být. Radši žádný než obecná fráze.
  if (!info?.obec) return null;
  // Rezerva nemá vlastní kotel. Na jejich zápas chodí táta a pes, a chorál
  // o obci už zpívá áčko na stejném hřišti.
  if (info.druh === "u21") return null;
  const obec = calledName(info.obec);

  const current = await db
    .prepare("SELECT id, text, sila FROM fan_chants WHERE team_id = ? AND kind = 'domov' AND status = 'zpiva'")
    .bind(teamId).first<{ id: string; text: string; sila: number }>()
    .catch((e) => { logger.warn({ module: M }, `domácí chorál ${teamId}`, e); return undefined; });
  // Nešlo zjistit, jestli nějaký je: nezakládat nic naslepo.
  if (current === undefined) return null;

  const league = await loadLeagueChants(db, teamId);
  const names = [...league.names, obec];
  const faultOf = (text: string) => chantFault(text, { homeVillage: obec, sponsors: league.sponsors, names });
  const fault = current ? faultOf(current.text) : null;
  if (current && !fault) return null;

  const stav: DomovStav = {
    obec, okres: info.okres, obyvatel: info.obyvatel,
    klub: info.klub, prezdivkaTymu: info.prezdivka,
  };
  const rng = createRng(seedFromString(`domov|${teamId}|${obec}`));
  const zaloha = domaciChoral(stav, rng.random(), (text) => rejection(text, league, names, obec) !== null);
  // Ani záloha neprojde (sponzor se jmenuje jako slovo z katalogu): starý chorál zůstane,
  // jinak by se měnil každý den.
  if (current && faultOf(zaloha.text)) return null;

  const text = await napisChoral(env, {
    tema: "domov", obec, zaloha: zaloha.text,
    fakta: faktaDomova(stav),
    povinne: obec,
    jmena: [],
    nazvy: [obec],
    seed: seedFromString(`motiv|${teamId}|domov|${obec}`),
    league, names,
  });

  const kotel = groups.find((g) => g.kind === "kotel") ?? groups[0] ?? null;
  const stmts = [insertChant(db, {
    teamId, groupId: kotel?.id ?? null, kind: "domov", text, duvod: zaloha.duvod,
    sila: Math.max(zaloha.sila, current?.sila ?? 0), gameDate,
  })];
  if (current) {
    logger.info({ module: M, teamId }, `domácí chorál končí (${fault}): ${current.text}`);
    stmts.unshift(db.prepare(
      "UPDATE fan_chants SET status = 'zapomenut', updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?",
    ).bind(current.id));
  }
  await db.batch(stmts).catch((e) => { logger.warn({ module: M }, `zápis domácího chorálu ${teamId}`, e); });

  return { kind: "domov", text, duvod: zaloha.duvod };
}

/** Fakta o obci pro model. Nic víc o ní neví a nic si nesmí domyslet. */
export function faktaDomova(s: DomovStav): string[] {
  const f = [`Klub hraje v obci ${s.obec}.`];
  if (s.obyvatel !== null) {
    f.push(s.obyvatel < MALA_OBEC
      ? `Je to malá vesnice, žije tam ${s.obyvatel} lidí.`
      : `Žije tam ${s.obyvatel} lidí.`);
  }
  if (s.prezdivkaTymu) f.push(`Klubu se přezdívá ${s.prezdivkaTymu}.`);
  return f;
}
