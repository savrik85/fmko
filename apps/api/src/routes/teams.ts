import { managerArrivalNews } from "../news/manager-arrival-texts";
import { geminiFetch } from "../lib/gemini-usage";
import { GEMINI_TEXT_MODEL, geminiOutputTokens, geminiResponseText, type GeminiResponse } from "../news/gemini-helper";
import { districtAccess, appointFounder } from "../registration/district-access";
/**
 * Sprint 1: Teams API — raw SQL on D1.
 * POST /api/teams — vytvoří tým + generuje kádr
 * GET /api/teams/:id — detail
 * GET /api/teams/:id/players — seznam hráčů
 * GET /api/teams/:id/players/:playerId — detail hráče
 * GET /api/teams/:id/relationships — vazby
 */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { createRng, cryptoSeed } from "../generators/rng";
import { generateSquad, type GeneratedPlayer } from "../generators/player";
import { generateNickname } from "../generators/nickname";
import { completeGeneratedFamilies, generateRelationships } from "../generators/relationships";
import type { AbsencePlayerInfo } from "../events/match-absences";
import { generateDescription } from "../generators/description-generator";
import { createPlayer, levelFromVillageSize } from "../generators/create-player";
import { generateSeasonCalendar } from "../season/calendar";
import { totalRounds, generateSchedule } from "../league/schedule";
import { generateLeague } from "../league/league-generator";
import { resolveDistrictSlot, getRunningSeason } from "../league/district-leagues";
import { claimPlace, openLeague } from "../league/claim-place";
import { discardUnplacedTeam } from "../lib/discard-unplaced-team";
import { applyManagerModifiers } from "../generators/manager-effects";
import { generateManagerAttributes } from "../generators/manager-generator";
import { initTeamConversations } from "./messaging";
import { generateResidence } from "../generators/residence";
import { getDistrictDataFromDB } from "../data/districts";
import { FIRSTNAMES } from "../data/czech-names";
import {
  clubNameError, deriveLicenceLevel, hasOffensiveWord, managerNameError, OFFENSIVE_NAME_ERROR, stadiumNameError, type ManagerBackstory,
} from "@okresni-masina/shared";
import { logger } from "../lib/logger";
import { anthemRejectedMessage, readSunoTaskReply } from "../lib/suno";
import { playerBodyView } from "../generators/physicals";
import { getSession, getTokenFromRequest, updateSessionTeamId } from "../auth/session";
import { findReclaimableClub, reclaimClub } from "../ai-clubs/reclaim";
import { handOverToOwner } from "../ai-clubs/reclaim-handover";
import { STAND_COLUMNS, standFacilities, type StandSide } from "../stadium/stands-model";
import { ensureStadiumRow } from "../stadium/stadium-service";
import { ensureEquipmentRow } from "../equipment/equipment-service";
import { wipeAiClubForNewcomer } from "../ai-clubs/overwrite";
import { levelNewcomerSquad } from "../ai-clubs/leveling";

const pickRandom = <T,>(pool: readonly T[]): T => pool[Math.floor(Math.random() * pool.length)];

const teamsRouter = new Hono<{ Bindings: Bindings }>();

function uuid(): string {
  return crypto.randomUUID();
}

/** Kádr nového klubu na střed jeho ligy. Když se to nepovede, klub se založí i tak a chyba je v logu. */
async function levelNewClub(db: D1Database, leagueId: string, teamId: string): Promise<void> {
  try {
    const leveled = await levelNewcomerSquad(db, leagueId, teamId);
    logger.info({ module: "teams", teamId }, leveled
      ? `kádr nového klubu dorovnán na střed ligy: ${leveled.before} → ${leveled.after} (cíl ${leveled.target}, ${leveled.playersChanged} hráčů)`
      : "kádr nového klubu už je na středu ligy");
  } catch (e) {
    logger.error({ module: "teams", teamId }, "dorovnání kádru nového klubu", e);
  }
}

/**
 * Generate a facesjs-compatible config on the server.
 * No DOM needed — just a JSON object that facesjs display() can render on the client.
 */
export function generatePlayerFace(
  player: { age: number; bodyType: string; ethnicity?: "white" | "asian" | "brown" },
  /** Pevné losování (žáci mají mít stejný obličej při každém načtení). */
  rand: () => number = Math.random,
): Record<string, unknown> {
  const r = rand;
  const pick = <T,>(arr: T[]): T => arr[Math.floor(r() * arr.length)];

  // Pleť + vlasy dle etnika (barvy ověřené z facesjs generate({race})).
  const eth = player.ethnicity ?? "white";
  const SKIN: Record<string, string[]> = {
    white: ["#f2d6cb", "#ddb7a0", "#e8c4a0", "#f5d5c0", "#d4a882", "#eabd93", "#f0c8a8"],
    asian: ["#f0c5a3", "#eab687", "#fedac7", "#e8c4a0", "#f5d5c0"],
    brown: ["#a67358", "#aa816f", "#bb876f", "#b5876a", "#c39079", "#9e6f57"],
  };
  const HAIR: Record<string, string[]> = {
    white: ["#1a1a1a", "#3b2214", "#5b3a1a", "#8b6e3e", "#d4a843", "#a0330a"],
    asian: ["#272421", "#0f0902", "#1a1a1a"],
    brown: ["#1c1008", "#272421", "#0f0902", "#1a1a1a"],
  };
  const skinColors = SKIN[eth] ?? SKIN.white;
  const hairColors = HAIR[eth] ?? HAIR.white;

  // Real facesjs IDs (verified from generate() output)
  const headIds = ["head1", "head3", "head6", "head8", "head9", "head10", "head11", "head13"];
  const eyeIds = ["eye1", "eye3", "eye6", "eye9", "eye11", "eye13", "eye16"];
  const noseIds = ["nose1", "nose2", "nose6", "nose9", "nose13", "nose14", "honker", "pinocchio"];
  const mouthIds = ["mouth", "mouth2", "mouth3", "mouth5", "smile3", "smile4", "straight", "closed"];
  const hairIds = ["short-fade", "tall-fade", "crop-fade2", "fauxhawk-fade", "spike4", "curly", "shaggy1", "emo", "short-bald"];
  const earIds = ["ear1", "ear2", "ear3"];
  const eyebrowIds = ["eyebrow2", "eyebrow3", "eyebrow4", "eyebrow7", "eyebrow10", "eyebrow13", "eyebrow14", "eyebrow16", "eyebrow20"];
  const facialHairIds = ["none", "none", "none", "goatee3", "goatee4", "goatee6", "goatee15", "fullgoatee2", "goatee-thin-stache"];

  // Fatness based on body type
  let fatness = 0.3 + r() * 0.4;
  if (player.bodyType === "obese") fatness = 0.7 + r() * 0.3;
  else if (player.bodyType === "stocky") fatness = 0.55 + r() * 0.25;
  else if (player.bodyType === "thin") fatness = 0.05 + r() * 0.2;
  else if (player.bodyType === "athletic") fatness = 0.15 + r() * 0.2;

  // Hair: older → bald/gray. Mladí hráči (<25) mají plnější vlasy — krátké fade styly v malém
  // avataru vypadají jako pleška, takže pro mladé vybíráme z bohatých stylů.
  const youngHairIds = ["curly", "shaggy1", "emo", "fauxhawk-fade", "tall-fade", "spike4"];
  let hairId = player.age < 25 ? pick(youngHairIds) : pick(hairIds);
  let hairColor = pick(hairColors);
  if (player.age > 45 && r() < 0.6) hairId = "short-bald";
  else if (player.age > 38 && r() < 0.35) hairId = "short-bald";
  if (player.age > 42) hairColor = r() < 0.5 ? "#8e8e8e" : "#b0b0b0";
  if (player.age > 50) hairColor = "#c0c0c0";

  // Facial hair — more likely for older players
  let facialHairId = "none";
  if (player.age > 20 && r() < 0.35) facialHairId = pick(facialHairIds);

  const skinColor = pick(skinColors);

  // Kluk do 14 let (žáci v akademii): kulatější hubený obličej, větší uši, malý nos, žádné
  // vrásky ani vousy, občas pihy nebo ruměnec, menší postava a rozcuchané vlasy
  if (player.age < 15) {
    const kidFatness = 0.15 + r() * 0.25;
    return {
      fatness: kidFatness,
      teamColors: ["#2D5F2D", "#FFFFFF", "#1E4A1E"],
      hairBg: { id: "none" },
      body: { id: pick(["body", "body2", "body3"]), color: skinColor, size: 0.8 + r() * 0.08 },
      jersey: { id: "jersey" },
      ear: { id: pick(earIds), size: 0.9 + r() * 0.3 },
      head: { id: pick(["head1", "head3", "head8", "head12", "head14"]), shave: "rgba(0,0,0,0)", fatness: kidFatness },
      eyeLine: { id: "none" },
      smileLine: { id: "none" },
      miscLine: { id: r() < 0.3 ? pick(["freckles1", "freckles2"]) : r() < 0.3 ? "blush" : "none" },
      facialHair: { id: "none" },
      eye: { id: pick(["eye1", "eye3", "eye6", "eye9", "eye13"]), angle: -2 + r() * 4 },
      eyebrow: { id: pick(["eyebrow2", "eyebrow3", "eyebrow7", "eyebrow13"]), angle: -3 + r() * 6 },
      hair: { id: pick(["curly", "shaggy1", "emo", "spike4", "tall-fade", "crop-fade2"]), color: pick(hairColors), flip: r() < 0.5 },
      mouth: { id: pick(["smile", "smile2", "smile3", "smile-closed", "mouth", "closed"]), flip: r() < 0.5 },
      nose: { id: pick(["small", "nose1", "nose2", "nose6"]), flip: r() < 0.5, size: 0.45 + r() * 0.25 },
      glasses: { id: r() < 0.06 ? "glasses1" : "none" },
      accessories: { id: "none" },
    };
  }

  return {
    fatness,
    teamColors: ["#2D5F2D", "#FFFFFF", "#1E4A1E"],
    hairBg: { id: "none" },
    body: { id: pick(["body", "body2", "body3", "body5"]), color: skinColor, size: 0.95 + r() * 0.1 },
    jersey: { id: "jersey" },
    ear: { id: pick(earIds), size: 0.6 + r() * 0.4 },
    head: { id: pick(headIds), shave: "rgba(0,0,0,0)", fatness },
    eyeLine: { id: pick(["line1", "line2", "line3", "line4"]) },
    smileLine: { id: pick(["line1", "line2", "line3"]), size: 0.8 + r() * 0.4 },
    miscLine: { id: "none" },
    facialHair: { id: facialHairId },
    eye: { id: pick(eyeIds), angle: -4 + r() * 8 },
    eyebrow: { id: pick(eyebrowIds), angle: -4 + r() * 8 },
    hair: { id: hairId, color: hairColor, flip: r() < 0.5 },
    mouth: { id: pick(mouthIds), flip: r() < 0.5 },
    nose: { id: pick(noseIds), flip: r() < 0.5, size: 0.7 + r() * 0.6 },
    glasses: { id: r() < 0.08 ? "glasses1" : "none" },
    accessories: { id: "none" },
  };
}

/** Klub bez ligy mladší než tohle se nejspíš právě zakládá (dvojklik, druhá záložka). */
const FOUNDING_LIMIT_MS = 10 * 60_000;
const FOUNDING_IN_PROGRESS = "Klub se právě zakládá. Počkej chvilku a načti stránku znovu.";

// POST /api/teams
teamsRouter.post("/", async (c) => {
  let step = "init";
  // Dočasný tým, dokud nemá místo v lize. Když zakládání skončí dřív, musí zmizet.
  let unplacedTeamId: string | null = null;
  try {
  const body = await c.req.json<{
    villageId: string;
    name: string;
    primaryColor?: string;
    secondaryColor?: string;
    managerName?: string;
    managerBackstory?: ManagerBackstory;
    managerAvatar?: Record<string, unknown>;
    jerseyPattern?: string;
    badgePattern?: string;
    stadiumName?: string;
    /** Starší klient ještě posílá sponzora z výběru při zakládání; ignoruje se. */
    sponsor?: unknown;
  }>();

  if (!body.villageId || !body.name) {
    return c.json({ error: "Missing villageId or name" }, 400);
  }

  const village = await c.env.DB.prepare("SELECT * FROM villages WHERE id = ?")
    .bind(body.villageId).first<Record<string, unknown>>();
  if (!village) return c.json({ error: "Village not found" }, 404);
  // Názvy uvidí celá liga i návštěvníci úvodní stránky.
  const villageName = village.name as string;
  body.name = String(body.name).trim();
  body.stadiumName = body.stadiumName ? String(body.stadiumName).trim() : undefined;
  body.managerName = body.managerName ? String(body.managerName).trim() : undefined;
  const nameError = clubNameError(body.name, villageName)
    ?? (body.stadiumName ? stadiumNameError(body.stadiumName, villageName) : null)
    ?? (body.managerName ? managerNameError(body.managerName) : null);
  if (nameError) return c.json({ error: nameError }, 400);
  // Obec s příliš mnoha kluby je pro nové zavřená (`villages.registration_locked`, migrace 0313).
  if (village.registration_locked) {
    return c.json({ error: `V obci ${village.name} už je klubů dost. Vyber si prosím jinou obec z okresu.` }, 400);
  }

  let teamId = uuid();

  // Get userId from auth token (or allow anonymous for now)
  let userId: string | null = null;
  const authHeader = c.req.header("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7);
    const { getSession } = await import("../auth/session");
    const session = await getSession(c.env.SESSION_KV, token);
    if (session) userId = String(session.userId);
  }

  if (!userId) {
    return c.json({ error: "Musíš být přihlášen" }, 401);
  }

  // Prevent duplicate team creation — jeden uživatel = jeden tým
  //
  // U21 se nepočítá. Rezerva není tým, ke kterému se někdo přihlásil, je to
  // přívěsek áčka. Když se áčko převezme a rezervě zůstane starý vlastník,
  // původnímu trenérovi to tvrdilo, že „vede U21", a nepustilo ho k novému
  // klubu. Přesně to potkalo účet, který áčko dávno nemá.
  const existingTeam = await c.env.DB.prepare(
    `SELECT id, league_id, strftime('%s', created_at) AS created_s FROM teams
      WHERE user_id = ? AND user_id <> 'ai'
        AND COALESCE(team_type, 'senior') <> 'u21'
      ORDER BY league_id IS NULL DESC LIMIT 1`
  ).bind(userId).first<{ id: string; league_id: string | null; created_s: string | null }>();
  logger.info({ module: "teams" }, `duplicate check: userId=${userId}, existingTeam=${existingTeam?.id ?? "NONE"}`);
  // Klub bez ligy není hotový klub: buď se právě zakládá, nebo zakládání někdo utnul v půlce
  // (zavřený telefon) a zbytek se uklidí, ať jde začít znovu.
  let foundingAbandoned = false;
  if (existingTeam && !existingTeam.league_id) {
    if (Date.now() - Number(existingTeam.created_s) * 1000 < FOUNDING_LIMIT_MS) return c.json({ error: FOUNDING_IN_PROGRESS }, 409);
    foundingAbandoned = await discardUnplacedTeam(c.env.DB, existingTeam.id);
    logger.warn({ module: "teams" }, `nedokončené zakládání klubu ${existingTeam.id}: ${foundingAbandoned ? "uklizeno" : "úklid selhal"}`);
  }
  if (existingTeam && !foundingAbandoned) {
    const existingName = await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?").bind(existingTeam.id).first<{ name: string }>();
    logger.info({ module: "teams" }, `returning existing team: ${existingTeam.id} (${existingName?.name})`);
    await appointFounder(c.env.DB, userId, existingTeam.id);
    return c.json({ id: existingTeam.id, name: existingName?.name ?? "", existing: true }, 200);
  }

  // Plný nebo ručně zavřený okres hlásí stejným kódem jako dřív (409 league_full),
  // web na něj má vlastní hlášku. Ostatní důvody z districtAccess zůstávají 403.
  const { createCapacityLookup, districtFullMessage } = await import("../registration/district-capacity");
  const capacityOf = createCapacityLookup(c.env.DB);
  const capacity = await capacityOf(village.district as string);
  if (capacity.full) {
    return c.json({ error: "league_full", message: districtFullMessage(village.district as string, capacity) }, 409);
  }
  const accessError = await districtAccess(c.env.DB, village.district as string, userId, capacityOf);
  if (accessError) return c.json({ error: accessError }, 403);

  // Je v okrese pro nový klub místo? Pravidlo (přebor → III. třída → plno) drží
  // league/district-leagues.ts. Musí proběhnout PŘED vložením týmu, jinak by zbyly
  // osiřelé řádky a FK problémy.
  const districtForCheck = village.district as string;
  const activeSeasonForCheck = await c.env.DB.prepare(
    "SELECT id FROM seasons WHERE status = 'active' LIMIT 1"
  ).first<{ id: string }>();
  if (activeSeasonForCheck) {
    const slotForCheck = await resolveDistrictSlot(c.env.DB, districtForCheck, activeSeasonForCheck.id, body.villageId);
    if (slotForCheck.kind === "full") {
      return c.json({ error: "league_full", message: slotForCheck.message }, 409);
    }
    if (slotForCheck.kind === "busy") return c.json({ error: slotForCheck.message }, 409);
  }

  const budget = (village.population as number) > 5000 ? 80000
    : (village.population as number) > 1000 ? 40000 : 20000;

  step = "insert-team";
  // Podmínka „ještě žádné áčko nemá“ je součástí INSERTu: dva souběžné požadavky
  // (dvojklik, dvě záložky) dřív oba prošly kontrolou výše a založily dva kluby.
  const { insertHumanTeamOnce } = await import("../lib/insert-human-team");
  const inserted = await insertHumanTeamOnce(c.env.DB, {
    id: teamId, userId, villageId: body.villageId, name: body.name,
    primaryColor: body.primaryColor ?? "#2D5F2D", secondaryColor: body.secondaryColor ?? "#FFFFFF", budget,
    jerseyPattern: body.jerseyPattern ?? "solid", badgePattern: body.badgePattern ?? "shield",
    stadiumName: body.stadiumName ?? null,
  });
  if (!inserted) {
    const raced = await c.env.DB.prepare(
      "SELECT id, name, league_id FROM teams WHERE user_id = ? AND COALESCE(team_type, 'senior') <> 'u21' LIMIT 1"
    ).bind(userId).first<{ id: string; name: string; league_id: string | null }>();
    logger.info({ module: "teams" }, `souběžné založení klubu: userId=${userId}, vrací se ${raced?.id ?? "nic"}`);
    if (!raced) return c.json({ error: "Klub se nepodařilo založit, zkus to prosím znovu." }, 409);
    // Id dočasného týmu ven nesmí, po převzetí AI klubu přestane existovat.
    if (!raced.league_id) return c.json({ error: FOUNDING_IN_PROGRESS }, 409);
    return c.json({ id: raced.id, name: raced.name, existing: true }, 200);
  }

  unplacedTeamId = teamId;

  // Sponzora při zakládání klubu už nevybíráme: hlavního sponzora i stadion si klub vyjedná ve hře
  // (stránka Sponzoři). Starší klient může pole `sponsor` ještě poslat, ignoruje se.
  if (body.sponsor) logger.warn({ module: "teams", teamId }, "zakládání klubu poslalo sponzora, ignoruje se");

  step = "generate-squad";
  const rng = createRng(cryptoSeed());
  const villageInfo = {
    region_code: "CZ020",
    category: (village.size as string) === "hamlet" ? "vesnice" as const
      : (village.size as string) === "village" ? "obec" as const
      : (village.size as string) === "town" ? "mestys" as const
      : "mesto" as const,
    population: village.population as number,
    district: village.district as string,
  };

  // District-specific surnames from DB (weighted by local frequency)
  const districtData = await getDistrictDataFromDB(c.env.DB, village.district as string);
  const surnameData = {
    surnames: districtData.surnames,
    female_forms: {} as Record<string, string>,
  };

  // Jména podle skutečných četností v ČR (data/czech-names.ts). Dřív tu byl vlastní
  // seznam se sedmi jmény na desetiletí a celé zakládací kádry byly Jan, Jakub a Ondřej.
  const firstnameData = { male: FIRSTNAMES, female: {} as Record<string, Record<string, number>> };

  const squad = generateSquad(rng, villageInfo, surnameData, firstnameData);
  const usedNicknames = new Set<string>();
  const playerIds: string[] = [];
  const playerConvData: Array<{ id: string; firstName: string; lastName: string; nickname?: string; avatar: string }> = [];
  const playerResidences: string[] = []; // residence name per player index
  const villageSize = village.size as string;

  // Apply manager backstory effects to squad
  const managerMods = body.managerBackstory
    ? applyManagerModifiers(squad, body.managerBackstory, rng)
    : null;

  for (const player of squad) {
    const pid = uuid();
    playerIds.push(pid);

    // Dovednosti, strop, talent, fyzička i povaha ze společného generátoru (createPlayer).
    const created = createPlayer(rng, {
      identity: player, position: player.position as "GK" | "DEF" | "MID" | "FWD",
      level: levelFromVillageSize(villageSize),
    });
    const nickname = generateNickname(rng, { ...player, ...created.skills }, usedNicknames) ?? "";
    const skillsCurrent = created.skills;
    const physical = created.physical;
    const playerIndex = squad.indexOf(player);
    const pMod = managerMods?.personalityMods[playerIndex];
    const personality = {
      ...created.personality,
      discipline: Math.min(100, created.personality.discipline + (pMod?.discipline ?? 0)),
      patriotism: Math.min(100, created.personality.patriotism + (pMod?.patriotism ?? 0)),
    };
    const baseMorale = created.lifeContext.morale + (managerMods?.moraleMods[playerIndex] ?? 0);
    const lifeContext = { ...created.lifeContext, morale: Math.max(10, Math.min(90, baseMorale)) };
    const rating = created.rating;
    const skillsMax = created.skillsMax;
    const hiddenTalent = created.hiddenTalent;

    const description = generateDescription(rng, {
      firstName: player.firstName, lastName: player.lastName, nickname,
      age: player.age, position: player.position, occupation: lifeContext.occupation,
      bodyType: player.bodyType, alcohol: personality.alcohol, discipline: personality.discipline,
      speed: skillsCurrent.speed, shooting: skillsCurrent.shooting, technique: skillsCurrent.technique,
      patriotism: personality.patriotism,
    });

    const res = generateResidence(rng, village.name as string, village.size as string, village.district as string);
    playerResidences.push(res.residence);

    await c.env.DB.prepare(
      "INSERT INTO players (id, team_id, first_name, last_name, nickname, age, position, overall_rating, skills, physical, personality, life_context, avatar, description, skills_max, hidden_talent, experience, residence, commute_km, weekly_wage, nationality) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(pid, teamId, player.firstName, player.lastName, nickname, player.age, player.position, rating,
      JSON.stringify(skillsCurrent), JSON.stringify(physical), JSON.stringify(personality),
      JSON.stringify(lifeContext), JSON.stringify(created.avatar), description,
      JSON.stringify(skillsMax), hiddenTalent, created.experience,
      res.residence, res.commuteKm, Math.round(10 + rating * 4), created.nationality,
    ).run();

    playerConvData.push({
      id: pid,
      firstName: player.firstName,
      lastName: player.lastName,
      nickname: nickname || undefined,
      avatar: JSON.stringify(created.avatar),
    });
  }

  // Relationships
  const rels = generateRelationships(rng, squad, villageInfo);
  // Add manager backstory extra relationships
  if (managerMods?.extraRelationships) {
    rels.push(...managerMods.extraRelationships);
    // Příběh „syn trenéra“ přidává otce a syna, jehož bratři by jinak synové nebyli.
    completeGeneratedFamilies(rng, squad, rels);
  }
  // Add neighbors — players who live in the same non-home village
  const residenceGroups = new Map<string, number[]>();
  playerResidences.forEach((res, i) => {
    if (res !== (village.name as string)) {
      const group = residenceGroups.get(res) ?? [];
      group.push(i);
      residenceGroups.set(res, group);
    }
  });
  for (const [, group] of residenceGroups) {
    if (group.length >= 2) {
      rels.push({ playerAIndex: group[0], playerBIndex: group[1], type: "neighbors", strength: rng.int(35, 60) });
    }
  }
  for (const rel of rels) {
    // strength z generátoru se MUSÍ zapsat — dřív INSERT sloupec vynechával
    // a všechny vztahy padaly na DB default 50 (řazení "nejsilnější" pak nefungovalo).
    await c.env.DB.prepare(
      "INSERT INTO relationships (id, player_a_id, player_b_id, type, strength) VALUES (?, ?, ?, ?, ?)"
    ).bind(uuid(), playerIds[rel.playerAIndex], playerIds[rel.playerBIndex], rel.type, rel.strength ?? 50).run();
  }

  // Assign squad numbers (1 = GK, 2-5 DEF, 6-8 MID, 9-11 FWD, rest 12+)
  {
    const posOrder = ["GK", "DEF", "MID", "FWD"];
    const sorted = playerIds.map((pid, i) => ({ pid, pos: squad[i].position, i }))
      .sort((a, b) => posOrder.indexOf(a.pos) - posOrder.indexOf(b.pos));
    let num = 1;
    for (const { pid } of sorted) {
      await c.env.DB.prepare("UPDATE players SET squad_number = ? WHERE id = ?").bind(num, pid).run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e));
      num++;
    }
  }

  // Create manager profile (graceful — table may not exist before migration 0006)
  if (body.managerName && body.managerBackstory) {
    // Před INSERTem smaž VŠECHNY předchozí managery týmu (AI fallback i předchozího lidského
    // vlastníka při převzetí týmu) — jinak zůstanou duplicitní záznamy a zpravodaj/profil může
    // vzít staré jméno trenéra. Tým má vždy jen jednoho aktuálního trenéra.
    await c.env.DB.prepare(
      "DELETE FROM managers WHERE team_id = ?"
    ).bind(teamId).run().catch((e) => logger.warn({ module: "teams" }, "delete previous manager", e));

    const mgrAttrs = generateManagerAttributes(body.managerBackstory, rng, village.district as string);
    // Licence podle vlastností z příběhu (bývalý hráč s koučinkem 65 má uznanou praxi na C).
    await c.env.DB.prepare(
      "INSERT INTO managers (id, user_id, team_id, name, backstory, avatar, age, coaching, motivation, tactics, youth_development, discipline, reputation, bio, birthplace, licence_level, birthplace_village_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM villages WHERE name = ? LIMIT 1))"
    ).bind(uuid(), userId, teamId, body.managerName, body.managerBackstory,
      JSON.stringify(body.managerAvatar ?? {}),
      mgrAttrs.age, mgrAttrs.coaching, mgrAttrs.motivation, mgrAttrs.tactics,
      mgrAttrs.youthDevelopment, mgrAttrs.discipline, mgrAttrs.reputation, mgrAttrs.bio,
      mgrAttrs.birthplace, deriveLicenceLevel(mgrAttrs), mgrAttrs.birthplace,
    ).run().catch((e) => logger.warn({ module: "teams" }, "insert manager profile", e));
  }

  step = "league-setup";
  // Ensure AI user exists
  await c.env.DB.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES ('ai', 'ai@system', 'none')").run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e));
  const district = village.district as string;

  // Get current active season (or create season 1)
  let season = await c.env.DB.prepare(
    "SELECT id, number FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1"
  ).first<{ id: string; number: number }>();
  if (!season) {
    const seasonId = "season-1";
    await c.env.DB.prepare(
      "INSERT OR IGNORE INTO seasons (id, number, status, u21_stakes) VALUES (?, 1, 'active', 1)"
    ).bind(seasonId).run();
    season = { id: seasonId, number: 1 };
  }

  // Initial contract pro nové hráče (initial squad)
  for (const pid of playerIds) {
    await c.env.DB.prepare(
      "INSERT INTO player_contracts (id, player_id, team_id, season_id, join_type, fee, is_active) VALUES (?, ?, ?, ?, 'generated', 0, 1)"
    ).bind(uuid(), pid, teamId, season.id).run().catch((e) => logger.warn({ module: "teams" }, "insert initial contract", e));
  }

  // Kam se klub zařadí: převzetí AI týmu v nejvyšší lize, která ho má, nebo nová liga.
  // Přednost má původní AI klub. Převzatý lidský klub jen tehdy, když je jeho bývalý vlastník
  // 45 dní neaktivní, do té doby se k němu může vrátit (ai-clubs/overwrite.ts).
  const place = await claimPlace(c.env.DB, { district, seasonId: season.id, villageId: body.villageId }, async (clubId) => {
    // Převzetí nechá id AI klubu, jen mu přepíše totožnost: zůstane historie zápasů, statistiky i vazby.
    // Jen dokud tým vede AI: dvě souběžná zakládání nesmí dostat tentýž klub.
    // Značky „jednou za sezónu“ (hlavní sponzor, zkratka) patří AI klubu, novému trenérovi ne:
    // jinak mu hra odmítla podepsat sponzora, protože ho AI klub už v sezóně měnil (prod 2026-10-28).
    const takeover = await c.env.DB.prepare("UPDATE teams SET name = ?, user_id = ?, village_id = ?, primary_color = ?, secondary_color = ?, badge_pattern = ?, jersey_pattern = ?, budget = ?, reputation = 50, stadium_name = ?, last_main_sponsor_change_season = NULL, prefix_changed_season = NULL WHERE id = ? AND user_id = 'ai'")
      .bind(body.name, userId, body.villageId, body.primaryColor ?? "#2D5F2D", body.secondaryColor ?? "#FFF", body.badgePattern ?? "shield", body.jerseyPattern ?? "solid",
        village.size === "small_city" || village.size === "city" ? 80000 : village.size === "town" || village.size === "village" ? 40000 : 20000,
        body.stadiumName ?? null, clubId).run();
    return (takeover.meta?.changes ?? 0) > 0;
  });
  if (place.kind === "refused") {
    // Kontrola nahoře prošla, mezitím místo zabral někdo jiný. Rozdělaný klub nesmí zůstat viset.
    logger.warn({ module: "teams" }, `místo v okrese ${district} mezitím zmizelo (${place.reason}), tým ${teamId} se ruší`);
    await discardUnplacedTeam(c.env.DB, teamId);
    unplacedTeamId = null;
    return place.reason === "full"
      ? c.json({ error: "league_full", message: place.message }, 409)
      : c.json({ error: place.message }, 409);
  }
  // Sezóna už běží (některá liga odehrála zápas)? Nová liga pak čeká v přípravném
  // období bez rozpisu, ten jí vytvoří rollover spolu s ostatními.
  const runningSeason = await getRunningSeason(c.env.DB, season.number);
  if (place.kind === "joined") {
    const existingLeague = { id: place.league.id, name: place.league.name };
    // ── JOIN existing league: replace an AI team ──
    const aiTeam = place.club;
    const oldId = aiTeam.id;
    const origTeamId = teamId;
    teamId = oldId;

    // Liga založená do zásoby (IV. třída) čeká bez rozpisu na prvního člověka: teď se rozběhne
    // podle vyšší soutěže okresu a zameškaná kola se dopočítají přes frontu zápasů. Stejně se rozjede
    // liga zmrazená uprostřed sezóny, té rozpis zůstal (league/waiting-league.ts).
    // III. třída založená registrací uprostřed sezóny sem nepatří, ta čeká na novou sezónu.
    const leagueState = await c.env.DB.prepare(
      `SELECT waiting, EXISTS (SELECT 1 FROM season_calendar sc WHERE sc.league_id = leagues.id AND sc.season_number = ?) AS has_calendar
         FROM leagues WHERE id = ?`,
    ).bind(season.number, existingLeague.id).first<{ waiting: number; has_calendar: number }>()
      .catch((e) => { logger.error({ module: "teams" }, `stav ligy ${existingLeague.id}`, e); return null; });
    const paused = leagueState?.waiting === 1 && leagueState.has_calendar === 1;
    const unscheduled = place.league.level === "iv_trida" && leagueState?.has_calendar === 0;
    if (paused || unscheduled) {
      const { startLeagueOnJoin } = await import("../league/start-league");
      const started = await startLeagueOnJoin(c.env, existingLeague.id);
      logger.info({ module: "teams" }, `liga ${existingLeague.name} po registraci: ${started?.ok ? `spuštěna, k dopočítání ${started.overdue}` : started?.reason ?? "spuštění selhalo"}`);
    }

    // Rezerva jde s áčkem. Bez tohohle zůstane U21 na původním vlastníkovi,
    // ten pak nemůže založit nový klub (systém mu tvrdí, že vede U21)
    // a nový majitel áčka svoji rezervu naopak neřídí.
    // Jméno, obec a barvy jdou s áčkem, jinak by U21 dál nesla jméno a obec AI klubu
    // (test 2026-10-28: SK Onšovice s rezervou „FK Fezko Strážný U21“ ve Strážném).
    await c.env.DB.prepare(
      `UPDATE teams SET user_id = ?, ai_since = NULL, ai_former_user_id = NULL, name = ?, village_id = ?,
              primary_color = ?, secondary_color = ?, badge_pattern = ?, jersey_pattern = ?
        WHERE parent_team_id = ? AND COALESCE(team_type,'senior') = 'u21'`,
    ).bind(userId, `${body.name} U21`, body.villageId, body.primaryColor ?? "#2D5F2D", body.secondaryColor ?? "#FFF",
      body.badgePattern ?? "shield", body.jerseyPattern ?? "solid", oldId).run()
      .catch((e) => logger.warn({ module: "teams" }, "převod U21 při převzetí klubu", e));

    // Sync jméno + barvu do aktivního poháru — převzatý AI tým je v cup_teams pod starým
    // AI jménem/barvou; bez tohoto by hráč svůj tým v pavouku nepoznal (viděl staré jméno).
    await c.env.DB.prepare("UPDATE cup_teams SET name = ?, primary_color = ? WHERE team_id = ?")
      .bind(body.name, body.primaryColor ?? "#2D5F2D", teamId).run()
      .catch((e) => logger.warn({ module: "teams" }, "sync cup_teams identity on takeover", e));

    // 1. Celý starý AI klub pryč: hráči (kromě cizích na hostování), zaměstnanci zpět do poolu,
    //    sponzoři, rozjednané přestupy, inzeráty, poptávky, přáteláky, deník AI trenéra, stadion,
    //    vybavení, telefon a transakce (ai-clubs/overwrite.ts). PŘED přesunem nových hráčů.
    await wipeAiClubForNewcomer(c.env.DB, teamId, { previousName: aiTeam.name, now: new Date() })
      .catch((e) => logger.error({ module: "teams" }, `úklid přepsaného AI klubu ${teamId}`, e));

    // 2. Move newly generated players + manager from origTeamId → teamId (oldId)
    await c.env.DB.prepare("UPDATE players SET team_id = ? WHERE team_id = ?").bind(teamId, origTeamId).run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e));
    // Počáteční smlouvy kádru vznikly výš na dočasném týmu. Jdou s hráči, jinak by po smazání
    // dočasného týmu zůstaly aktivní smlouvy klubu, který neexistuje (E2E 2026-12-09, F5).
    await c.env.DB.prepare("UPDATE player_contracts SET team_id = ? WHERE team_id = ?").bind(teamId, origTeamId).run()
      .catch((e) => logger.warn({ module: "teams" }, "přesun počátečních smluv při převzetí klubu", e));
    // AI trenér převzatého klubu mohl být uložený (profil se ukládá, jakmile ho někdo otevře).
    // Bez smazání by klub měl dva trenéry a každé místo by četlo jiného.
    await c.env.DB.prepare("DELETE FROM managers WHERE team_id = ?").bind(teamId).run().catch((e) => logger.warn({ module: "teams" }, "delete AI manager on takeover", e));
    await c.env.DB.prepare("UPDATE managers SET team_id = ? WHERE team_id = ?").bind(teamId, origTeamId).run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e));

    // Nový stadion a vybavení pro nového majitele. Startovní stadion se počítá ze stejného
    // id týmu a z obce nového klubu (village_id je už přepsané), stejně jako dřív tady.
    await ensureStadiumRow(c.env.DB, teamId);
    await ensureEquipmentRow(c.env.DB, teamId);
    await levelNewClub(c.env.DB, existingLeague.id, teamId);

    // Dočasný tým je teď prázdný a může zmizet.
    await c.env.DB.prepare("UPDATE sponsor_contracts SET team_id = ? WHERE team_id = ?").bind(teamId, origTeamId).run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e));
    await discardUnplacedTeam(c.env.DB, origTeamId);
    unplacedTeamId = null;

    // Mark all existing matches as seen
    await c.env.DB.prepare("UPDATE matches SET home_seen_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE home_team_id = ? AND status = 'simulated'").bind(teamId).run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e));
    await c.env.DB.prepare("UPDATE matches SET away_seen_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE away_team_id = ? AND status = 'simulated'").bind(teamId).run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e));

    // Update references from oldId to teamId (if ID changed — shouldn't happen now)
    if (oldId !== teamId) {
      for (const sql of [
        "UPDATE matches SET home_team_id = ? WHERE home_team_id = ?",
        "UPDATE matches SET away_team_id = ? WHERE away_team_id = ?",
        "UPDATE match_player_stats SET team_id = ? WHERE team_id = ?",
        "UPDATE player_stats SET team_id = ? WHERE team_id = ?",
        "UPDATE lineups SET team_id = ? WHERE team_id = ?",
        "UPDATE transactions SET team_id = ? WHERE team_id = ?",
        "UPDATE injuries SET team_id = ? WHERE team_id = ?",
        "UPDATE training_log SET team_id = ? WHERE team_id = ?",
      ]) { await c.env.DB.prepare(sql).bind(teamId, oldId).run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e)); }
      // Delete old team row if it still exists
      await c.env.DB.prepare("DELETE FROM teams WHERE id = ? AND id != ?").bind(oldId, teamId).run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e));
    }

    // Sync game_date from existing league teams
    const peerDate = await c.env.DB.prepare("SELECT game_date FROM teams WHERE league_id = ? AND game_date IS NOT NULL AND id != ? LIMIT 1")
      .bind(existingLeague.id, teamId).first<{ game_date: string }>().catch((e) => { logger.warn({ module: "teams" }, "db op failed", e); return null; });
    if (peerDate?.game_date) {
      await c.env.DB.prepare("UPDATE teams SET game_date = ? WHERE id = ?").bind(peerDate.game_date, teamId).run();
    }

    // ── Ensure schedule exists (may be missing if first team creation failed) ──
    const matchCount = await c.env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM matches WHERE league_id = ?"
    ).bind(existingLeague.id).first<{ cnt: number }>().catch((e) => { logger.warn({ module: "teams" }, "count league matches", e); return { cnt: 0 }; });

    if ((!matchCount || matchCount.cnt === 0) && runningSeason) {
      // Přípravné období: liga čeká na rollover, jen se srovná herní čas s běžící sezónou.
      await c.env.DB.prepare("UPDATE teams SET game_date = ?, season_start = ?, season_end = ? WHERE league_id = ?")
        .bind(runningSeason.gameDate, runningSeason.seasonStart, runningSeason.seasonEnd, existingLeague.id).run();
    } else if (!matchCount || matchCount.cnt === 0) {
      const leagueTeamIds = await c.env.DB.prepare(
        "SELECT id FROM teams WHERE league_id = ? ORDER BY name"
      ).bind(existingLeague.id).all().catch((e) => { logger.warn({ module: "teams" }, "fetch league teams for schedule", e); return { results: [] }; });

      const allTeamIds = leagueTeamIds.results.map((r) => r.id as string);

      if (allTeamIds.length >= 2) {
        const schedule = generateSchedule(rng, allTeamIds.length);
        const calendar = generateSeasonCalendar(existingLeague.id, season.number, new Date(), totalRounds(allTeamIds.length));

        for (const entry of calendar.entries) {
          await c.env.DB.prepare(
            "INSERT OR IGNORE INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, ?, ?, ?, 'scheduled')"
          ).bind(entry.id, existingLeague.id, season.number, entry.gameWeek, entry.matchDay, entry.scheduledAt).run().catch((e) => logger.warn({ module: "teams" }, "insert calendar entry (join)", e));
        }

        const calendarByWeek = new Map<number, string>();
        for (const entry of calendar.entries) {
          if (!calendarByWeek.has(entry.gameWeek)) {
            calendarByWeek.set(entry.gameWeek, entry.id);
          }
        }

        for (const match of schedule) {
          if (match.homeTeamIndex >= allTeamIds.length || match.awayTeamIndex >= allTeamIds.length) continue;
          const calId = calendarByWeek.get(match.round) ?? null;
          await c.env.DB.prepare(
            "INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES (?, ?, ?, ?, ?, ?, 'scheduled')"
          ).bind(uuid(), existingLeague.id, calId, match.round, allTeamIds[match.homeTeamIndex], allTeamIds[match.awayTeamIndex]).run().catch((e) => logger.warn({ module: "teams" }, "insert match (join)", e));
        }

        // Set game_date for all teams in the league
        if (calendar.entries.length > 0) {
          const firstMatch = new Date(calendar.entries[0].scheduledAt);
          firstMatch.setDate(firstMatch.getDate() - 1);
          await c.env.DB.prepare("UPDATE teams SET game_date = ? WHERE league_id = ?")
            .bind(firstMatch.toISOString(), existingLeague.id).run();
        }
      }
    }

    // Přízeň obce: převzatý AI klub mohl mít řádky vázané na svou původní obec,
    // nový manažer ale přichází z jiné. Staré se zahodí a založí se nový globální.
    // Bez řádku přízně tiše nic nedělaly reakce obce na výtržnosti, konec sezóny ani proslov.
    await c.env.DB.prepare("DELETE FROM village_team_favor WHERE team_id = ?").bind(teamId).run()
      .catch((e) => logger.warn({ module: "teams" }, "smazání přízně převzatého klubu", e));
    try {
      const { ensureGlobalFavor } = await import("../villages/officials-store");
      await ensureGlobalFavor(c.env.DB, body.villageId, teamId);
    } catch (e) {
      logger.warn({ module: "teams" }, "založení přízně obce (join)", e);
    }

    // Init phone conversations
    await initTeamConversations(c.env.DB, teamId, playerConvData).catch((e) => logger.warn({ module: "teams" }, "init conversations (join)", e));

    // Zpravodaj: nový trenér převzal tým
    try {
      const topRows = await c.env.DB.prepare(
        "SELECT first_name, last_name, position, overall_rating FROM players WHERE team_id = ? ORDER BY overall_rating DESC LIMIT 3"
      ).bind(teamId).all();
      const { headline, body: newsBody } = managerArrivalNews({
        team: body.name, village: village.name as string, manager: body.managerName,
        backstory: body.managerBackstory, squadSize: squad.length, topPlayers: topRows.results as never,
      }, pickRandom);
      await c.env.DB.prepare(
        "INSERT INTO news (id, league_id, team_id, type, headline, body, created_at) VALUES (?, ?, ?, 'manager_arrival', ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
      ).bind(uuid(), existingLeague.id, teamId, headline, newsBody).run();
    } catch (e) { logger.warn({ module: "teams" }, "manager arrival news generation", e); }

    // Generate free agents if pool is empty
    try {
      const { maintainFreeAgentPool } = await import("../transfers/free-agent-pool");
      const { createRng } = await import("../generators/rng");
      await maintainFreeAgentPool(c.env.DB, createRng(cryptoSeed()), new Date());
    } catch (e) { logger.warn({ module: "teams" }, "free agent pool generation (join)", e); }

    // Pub backfill — vygeneruj včerejší hospodu, ať není prázdná hned po setupu
    try {
      const { backfillYesterdayPubSession } = await import("../season/pub");
      const gd = await c.env.DB.prepare("SELECT game_date FROM teams WHERE id = ?").bind(teamId).first<{ game_date: string }>().catch((e) => { logger.warn({ module: "teams" }, "load team game_date for pub backfill", e); return null; });
      const gameDateStr = (gd?.game_date ?? new Date().toISOString()).slice(0, 10);
      await backfillYesterdayPubSession(c.env.DB, teamId, gameDateStr);
    } catch (e) { logger.warn({ module: "teams" }, "pub backfill (join)", e); }

    // Průvodce prvním týdnem: kapitán pošle první úkol (onboarding/first-week.ts).
    {
      const { startFirstWeekGuide } = await import("../onboarding/first-week");
      await startFirstWeekGuide(c.env.DB, teamId).catch((e) => logger.warn({ module: "teams" }, "průvodce prvním týdnem (join)", e));
    }

    await appointFounder(c.env.DB, userId, teamId);

    // Update KV session so teamId is no longer null (fixes post-onboarding auth)
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.slice(7);
      await updateSessionTeamId(c.env.SESSION_KV, token, teamId).catch((e) => logger.warn({ module: "teams" }, "updateSessionTeamId (join)", e));
    }

    return c.json({
      id: teamId,
      name: body.name,
      village: village.name,
      playersCount: squad.length,
      leagueId: existingLeague.id,
      leagueName: existingLeague.name,
    }, 201);
  }

  step = "create-league";
  // Ensure AI user exists (required for FK on AI team inserts)
  await c.env.DB.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES ('ai', 'ai@system', 'none')").run().catch((e) => logger.warn({ module: "teams" }, "db op failed", e));
  // Řádek ligy už vložil claimPlace, se zavřenými dveřmi. Otevře se níž, až v ní budou kluby.
  const { leagueId, slot } = place;
  const leagueLevel = slot.level;
  const leagueName = slot.name;

  // Get all villages in same district for AI teams
  // III. třída bere jen obce, které nepoužívá žádný senior tým (přebor si svoje drží).
  const allDistrictVillages = await c.env.DB.prepare(
    "SELECT id as code, name, district, region as region_code, population, size as category FROM villages WHERE district = ? AND id != ?"
  ).bind(district, body.villageId).all();
  const freeVillageIds = slot.villageIds ? new Set(slot.villageIds) : null;
  const districtVillages = {
    results: freeVillageIds
      ? allDistrictVillages.results.filter((v) => freeVillageIds.has(v.code as string))
      : allDistrictVillages.results,
  };

  const playerVillage = {
    name: village.name as string,
    code: body.villageId,
    region_code: village.region as string || "CZ020",
    category: villageInfo.category,
    population: village.population as number,
  };

  const leagueSetup = generateLeague(
    rng,
    body.name,
    playerVillage,
    districtVillages.results.map((v) => ({
      name: v.name as string,
      code: v.code as string,
      region_code: v.region_code as string || "CZ020",
      category: (v.category as string) === "hamlet" ? "vesnice"
        : (v.category as string) === "village" ? "obec"
        : (v.category as string) === "town" ? "mestys" : "mesto",
      population: v.population as number,
    })),
    surnameData.surnames,
    { male: firstnameData.male },
    district,
    undefined,
    leagueName,
  );

  // Set league on player team
  await c.env.DB.prepare(
    "UPDATE teams SET league_id = ? WHERE id = ?"
  ).bind(leagueId, teamId).run();
  unplacedTeamId = null;

  // Insert AI teams + their players into DB
  for (const lt of leagueSetup.teams) {
    if (lt.isPlayer) continue; // Skip player team — already inserted

    const aiTeamId = uuid();
    const aiVillage = districtVillages.results.find((v) => v.code === lt.villageCode);
    const aiVillageId = aiVillage?.code as string ?? body.villageId;
    const aiBudget = (aiVillage?.population as number ?? 500) > 5000 ? 80000
      : (aiVillage?.population as number ?? 500) > 1000 ? 40000 : 20000;

    step = `insert-ai-team-${lt.teamName}`;
    await c.env.DB.prepare(
      "INSERT INTO teams (id, user_id, village_id, name, primary_color, secondary_color, budget, league_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(aiTeamId, "ai", aiVillageId, lt.teamName, lt.primaryColor, lt.secondaryColor, aiBudget, leagueId).run();
    // Stadion hned se vznikem klubu. AI kluby Strakonic (2026-11-14) ho neměly a zápasy
    // u nich běžely na výchozím trávníku, bez opotřebení i údržby.
    await ensureStadiumRow(c.env.DB, aiTeamId);

    step = `insert-ai-players-${lt.teamName}`;
    if (lt.aiTeam?.squad) {
      const aiPlayerIds: string[] = [];
      for (const ap of lt.aiTeam.squad) {
        const apId = uuid();
        aiPlayerIds.push(apId);
        const apNickname = (ap as GeneratedPlayer & { nickname?: string | null }).nickname ?? "";
        // Úroveň podle obce TOHOTO AI klubu (dřív se brala obec lidského hráče), stejně jako
        // u lidského klubu. Srážka pro AI kluby (6–12 bodů) skončila 2026-10-25.
        const apCreated = createPlayer(rng, {
          identity: ap, position: ap.position as "GK" | "DEF" | "MID" | "FWD",
          level: levelFromVillageSize((aiVillage?.category as string | undefined) ?? villageSize),
        });
        const apSkills = apCreated.skills;
        const apPhysical = apCreated.physical;
        const apPersonality = apCreated.personality;
        const apLifeContext = apCreated.lifeContext;
        const apRating = apCreated.rating;
        const apDescription = generateDescription(rng, {
          firstName: ap.firstName, lastName: ap.lastName, nickname: apNickname,
          age: ap.age, position: ap.position, occupation: apLifeContext.occupation,
          bodyType: ap.bodyType, alcohol: apPersonality.alcohol, discipline: apPersonality.discipline,
          speed: apSkills.speed, shooting: apSkills.shooting, technique: apSkills.technique,
          patriotism: apPersonality.patriotism,
        });

        await c.env.DB.prepare(
          "INSERT INTO players (id, team_id, first_name, last_name, nickname, age, position, overall_rating, skills, physical, personality, life_context, avatar, description, skills_max, hidden_talent, experience, weekly_wage, nationality) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(apId, aiTeamId, ap.firstName, ap.lastName, apNickname, ap.age, ap.position, apRating,
          JSON.stringify(apSkills), JSON.stringify(apPhysical), JSON.stringify(apPersonality),
          JSON.stringify(apLifeContext), JSON.stringify(apCreated.avatar), apDescription,
          JSON.stringify(apCreated.skillsMax), apCreated.hiddenTalent,
          apCreated.experience,
          Math.round(10 + apRating * 4), apCreated.nationality,
        ).run();

        // Initial contract for AI team player
        await c.env.DB.prepare(
          "INSERT INTO player_contracts (id, player_id, team_id, season_id, join_type, fee, is_active) VALUES (?, ?, ?, ?, 'generated', 0, 1)"
        ).bind(uuid(), apId, aiTeamId, season.id).run().catch((e) => logger.warn({ module: "teams" }, "insert AI initial contract", e));
      }

      // AI team relationships
      if (lt.aiTeam.relationships) {
        for (const rel of lt.aiTeam.relationships) {
          if (rel.playerAIndex < aiPlayerIds.length && rel.playerBIndex < aiPlayerIds.length) {
            await c.env.DB.prepare(
              "INSERT INTO relationships (id, player_a_id, player_b_id, type, strength) VALUES (?, ?, ?, ?, ?)"
            ).bind(uuid(), aiPlayerIds[rel.playerAIndex], aiPlayerIds[rel.playerBIndex], rel.type, rel.strength ?? 50).run();
          }
        }
      }
    }
  }

  // ── Generate season schedule (all matches for the league) ──
  // Generate schedule from all teams in the league

  // Get AI team IDs from DB (they were just inserted)
  const leagueTeamIds = await c.env.DB.prepare(
    "SELECT id FROM teams WHERE league_id = ? ORDER BY name"
  ).bind(leagueId).all().catch((e) => { logger.warn({ module: "teams" }, "fetch league teams for new schedule", e); return { results: [] }; });

  const teamIds = leagueTeamIds.results.map((r) => r.id as string);

  step = "create-schedule";
  if (runningSeason) {
    // Sezóna ostatních lig už běží: týmy dostanou její sdílený herní čas a liga rozpis na
    // zbytek sezóny, vždy dvoukolový (když je potřeba, i se sobotami). Když se dvoukolo do
    // konce sezóny nevejde, zůstává přípravné období a rozpis vytvoří rollover.
    await c.env.DB.prepare("UPDATE teams SET game_date = ?, season_start = ?, season_end = ? WHERE league_id = ?")
      .bind(runningSeason.gameDate, runningSeason.seasonStart, runningSeason.seasonEnd, leagueId).run();
    const { insertLeagueSchedule, planMidSeasonSchedule } = await import("../league/mid-season-schedule");
    // Jen nový přebor (první klub v okrese). III. třída založená registrací dál čeká na rollover.
    const plan = leagueLevel === "okresni_prebor" && runningSeason.lastMatchAt && teamIds.length >= 2
      ? planMidSeasonSchedule({
          leagueId, seasonNumber: season.number, gameDate: new Date(runningSeason.gameDate),
          lastDate: new Date(runningSeason.lastMatchAt), teamCount: teamIds.length,
        }, rng)
      : null;
    if (plan && plan.format !== "preseason") {
      await insertLeagueSchedule(c.env.DB, leagueId, season.number, plan, teamIds);
    } else {
      logger.info({ module: "teams" }, `liga ${leagueName} založena v přípravném období (termínů do konce sezóny: ${plan?.matchDays ?? 0}), rozpis vytvoří rollover`);
    }
  } else if (teamIds.length >= 2) {
    const schedule = generateSchedule(rng, teamIds.length);
    const calendar = generateSeasonCalendar(leagueId, season.number, new Date(), totalRounds(teamIds.length));

    // Insert calendar entries
    for (const entry of calendar.entries) {
      await c.env.DB.prepare(
        "INSERT OR IGNORE INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, ?, ?, ?, 'scheduled')"
      ).bind(entry.id, leagueId, season.number, entry.gameWeek, entry.matchDay, entry.scheduledAt).run().catch((e) => logger.warn({ module: "teams" }, "insert calendar entry (create)", e));
    }

    // Insert matches — map schedule rounds to calendar entries
    const calendarByWeek = new Map<number, string>();
    for (const entry of calendar.entries) {
      if (!calendarByWeek.has(entry.gameWeek)) {
        calendarByWeek.set(entry.gameWeek, entry.id);
      }
    }

    for (const match of schedule) {
      if (match.homeTeamIndex >= teamIds.length || match.awayTeamIndex >= teamIds.length) continue;
      const calId = calendarByWeek.get(match.round) ?? null;
      await c.env.DB.prepare(
        "INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES (?, ?, ?, ?, ?, ?, 'scheduled')"
      ).bind(uuid(), leagueId, calId, match.round, teamIds[match.homeTeamIndex], teamIds[match.awayTeamIndex]).run().catch((e) => logger.warn({ module: "teams" }, "insert match (create)", e));
    }

    // Set game_date for all teams in the league (day before first match)
    if (calendar.entries.length > 0) {
      const firstMatch = new Date(calendar.entries[0].scheduledAt);
      firstMatch.setDate(firstMatch.getDate() - 1);
      await c.env.DB.prepare("UPDATE teams SET game_date = ? WHERE league_id = ?")
        .bind(firstMatch.toISOString(), leagueId).run();
    }
  }

  // Vytvoř U21 ligu + týmy + mirror rozpis (idempotentní). V přípravném období
  // vznikne liga i týmy bez zápasů, rozpis dorostu vytvoří rollover (krok 7).
  if (teamIds.length >= 2) {
    try {
      const { backfillU21ForLeague } = await import("../league/u21-generator");
      const result = await backfillU21ForLeague(c.env.DB, leagueId, rng);
      if (!result.skipped) {
        logger.info({ module: "teams" }, `U21 setup: liga ${result.u21LeagueId}, ${result.teamsCreated} týmů, ${result.playersCreated} hráčů, ${result.matches} zápasů`);
      }
    } catch (e) {
      logger.error({ module: "teams" }, "U21 backfill při tvorbě ligy selhal", e);
    }
  }
  await levelNewClub(c.env.DB, leagueId, teamId);
  await openLeague(c.env.DB, leagueId);

  // Stadion a vybavení od založení klubu, ne až při prvním otevření stránky.
  await ensureStadiumRow(c.env.DB, teamId);
  await ensureEquipmentRow(c.env.DB, teamId);

  // Přízeň obce hned od založení klubu. Dřív vznikala až při první návštěvě stránky
  // obce a do té doby reakce obce (výtržnosti, konec sezóny, proslov) tiše nic nedělaly.
  try {
    const { ensureGlobalFavor } = await import("../villages/officials-store");
    await ensureGlobalFavor(c.env.DB, body.villageId, teamId);
  } catch (e) {
    logger.warn({ module: "teams" }, "založení přízně obce (create)", e);
  }

  // Init phone conversations
  await initTeamConversations(c.env.DB, teamId, playerConvData).catch((e) => logger.warn({ module: "teams" }, "init conversations (create)", e));

  // Zpravodaj: článek o novém trenérovi
  try {
    const topRows = await c.env.DB.prepare(
      "SELECT first_name, last_name, position, overall_rating FROM players WHERE team_id = ? ORDER BY overall_rating DESC LIMIT 3"
    ).bind(teamId).all();
    const { headline, body: newsBody } = managerArrivalNews({
      team: body.name, village: village.name as string, manager: body.managerName,
      backstory: body.managerBackstory, squadSize: squad.length, topPlayers: topRows.results as never,
    }, pickRandom);
    await c.env.DB.prepare(
      "INSERT INTO news (id, league_id, team_id, type, headline, body, created_at) VALUES (?, ?, ?, 'manager_arrival', ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
    ).bind(uuid(), leagueId, teamId, headline, newsBody).run();
  } catch (e) { logger.warn({ module: "teams" }, "news generation for manager arrival", e); }

  // Generate initial free agent pool for this district
  try {
    const { maintainFreeAgentPool } = await import("../transfers/free-agent-pool");
    const { createRng } = await import("../generators/rng");
    const faRng = createRng(cryptoSeed());
    await maintainFreeAgentPool(c.env.DB, faRng, new Date());
  } catch (e) { logger.warn({ module: "teams" }, "initial free agent pool generation", e); }

  // Pub backfill — vygeneruj včerejší hospodu, ať není prázdná hned po setupu
  try {
    const { backfillYesterdayPubSession } = await import("../season/pub");
    await backfillYesterdayPubSession(c.env.DB, teamId, new Date().toISOString().slice(0, 10));
  } catch (e) { logger.warn({ module: "teams" }, "pub backfill (create)", e); }

  {
    const { startFirstWeekGuide } = await import("../onboarding/first-week");
    await startFirstWeekGuide(c.env.DB, teamId).catch((e) => logger.warn({ module: "teams" }, "průvodce prvním týdnem (create)", e));
  }

  await appointFounder(c.env.DB, userId, teamId);

  // Update KV session so teamId is no longer null (fixes post-onboarding auth)
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7);
    await updateSessionTeamId(c.env.SESSION_KV, token, teamId).catch((e) => logger.warn({ module: "teams" }, "updateSessionTeamId (create)", e));
  }

  return c.json({
    id: teamId,
    name: body.name,
    village: village.name,
    playersCount: squad.length,
    leagueId,
    leagueName,
    preseason: !!runningSeason,
  }, 201);
  } catch (e: any) {
    logger.error({ module: "teams", step }, "team creation failed", e);
    if (unplacedTeamId) await discardUnplacedTeam(c.env.DB, unplacedTeamId);
    return c.json({ error: e.message, step }, 500);
  }
});

// ── Návrat ke klubu, který mezitím vedl AI trenér (ai-clubs/reclaim.ts) ──
// Musí být před GET /:id, jinak by "reclaim-offer" chytila routa detailu týmu.

// GET /api/teams/reclaim-offer — klub, ke kterému se přihlášený bývalý vlastník může vrátit
teamsRouter.get("/reclaim-offer", async (c) => {
  const token = getTokenFromRequest(c);
  const session = token ? await getSession(c.env.SESSION_KV, token) : null;
  if (!session) return c.json({ error: "Musíš být přihlášen" }, 401);
  const club = await findReclaimableClub(c.env.DB, String(session.userId));
  return c.json({ club: club ? { teamId: club.teamId, name: club.name } : null });
});

// POST /api/teams/reclaim { teamId? } — vrátit se ke klubu, i se svým trenérem
teamsRouter.post("/reclaim", async (c) => {
  const token = getTokenFromRequest(c);
  const session = token ? await getSession(c.env.SESSION_KV, token) : null;
  if (!token || !session) return c.json({ error: "Musíš být přihlášen" }, 401);
  const userId = String(session.userId);
  const body = await c.req.json<{ teamId?: string }>()
    .catch((e): { teamId?: string } => { logger.warn({ module: "teams" }, "nečitelné tělo návratu ke klubu", e); return {}; });

  const offer = await findReclaimableClub(c.env.DB, userId);
  const teamId = typeof body.teamId === "string" && body.teamId ? body.teamId : offer?.teamId;
  if (!teamId) return c.json({ error: "Žádný klub, ke kterému by ses mohl vrátit." }, 404);
  // Čas převzetí je potřeba pro souhrn; návrat ho z týmu maže.
  const taken = await c.env.DB.prepare("SELECT ai_since FROM teams WHERE id = ? AND user_id = 'ai'").bind(teamId).first<{ ai_since: string | null }>()
    .catch((e) => { logger.warn({ module: "teams" }, "čas převzetí klubu před návratem", e); return null; });
  if (!(await reclaimClub(c.env.DB, userId, teamId))) {
    return c.json({ error: "Ke klubu se už vrátit nejde." }, 409);
  }
  // Rozdělaná práce AI trenéra (inzeráty, poptávky, čekající nabídky) se stáhne a majitel dostane
  // zprávu, co se mezitím stalo. Návrat už platí; chyba úklidu ho nezruší.
  await handOverToOwner(c.env, teamId, taken?.ai_since ?? null)
    .catch((e) => logger.error({ module: "teams" }, `předání klubu ${teamId} vracejícímu se majiteli`, e));

  // Session drží teamId (push, část rout). Stejně jako po založení klubu.
  await updateSessionTeamId(c.env.SESSION_KV, token, teamId)
    .catch((e) => logger.warn({ module: "teams" }, "updateSessionTeamId (reclaim)", e));
  const team = await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?").bind(teamId).first<{ name: string }>();
  return c.json({ id: teamId, name: team?.name ?? "" });
});

// GET /api/teams/:id
/** Finance klubu vidí jen jeho vlastník; cizí manažer by z nich vyčetl, kolik soupeř unese při přestupu. */
const PRIVATE_TEAM_FIELDS = [
  "budget", "phone_credit", "phone_credit_date", "youth_paid_base", "youth_paid_weeks", "youth_investment",
  // Akademie: kdo trénuje žáky a kdy klub nabíral, cizím klubům do toho nic není
  "academy_upkeep", "academy_coach_type", "academy_coach_player_id", "academy_coach_name", "academy_coach_prospect_id",
  "academy_founded_season", "academy_recruit_day_season", "academy_recruit_day_on", "academy_open_day_season",
] as const;

teamsRouter.get("/:id", async (c) => {
  const team = await c.env.DB.prepare(
    "SELECT t.*, v.name as village_name, v.population, v.size, v.district, v.region FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?"
  ).bind(c.req.param("id")).first<Record<string, unknown>>();
  if (!team) return c.json({ error: "Team not found" }, 404);

  let isOwner = false;
  const authHeader = c.req.header("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const { getSession } = await import("../auth/session");
    const session = await getSession(c.env.SESSION_KV, authHeader.slice(7));
    isOwner = !!session && String(session.userId) === String(team.user_id);
  }
  if (!isOwner) {
    for (const field of PRIVATE_TEAM_FIELDS) delete team[field];
  }
  // team.* už obsahuje badge_primary_color, badge_secondary_color, badge_initials, badge_symbol

  const stadium = await c.env.DB.prepare(
    `SELECT capacity, ${STAND_COLUMNS}, vip_box, pitch_condition, pitch_type FROM stadiums WHERE team_id = ? LIMIT 1`
  ).bind(c.req.param("id")).first<{ capacity: number; vip_box: number | null; pitch_condition: number; pitch_type: string } & Partial<Record<StandSide | "stand_ext_capacity", number | null>>>().catch((e) => { logger.warn({ module: "teams" }, "db op failed", e); return null; });
  const { calculateFacilityEffects: calcFxTeam } = await import("../stadium/stadium-generator");
  // Propojení zapisuje admin a je veřejné, profil ho ukazuje každému.
  const { sameOwnerClubs } = await import("../competition/club-links");
  const sameOwner = await sameOwnerClubs(c.env.DB, c.req.param("id"))
    .catch((e) => { logger.warn({ module: "teams" }, "kluby se stejným majitelem", e); return []; });

  return c.json({
    ...team,
    sameOwnerClubs: sameOwner,
    stadium: stadium ? { name: team.stadium_name, capacity: stadium.capacity + calcFxTeam({ ...standFacilities(stadium), vip_box: stadium.vip_box ?? 0 }).capacityBonus, pitchCondition: stadium.pitch_condition, pitchType: stadium.pitch_type } : null,
  });
});

// GET /api/teams/:id/body-overview — přehled Postava kádru (postava, část 3), jen vlastní tým.
teamsRouter.get("/:id/body-overview", async (c) => {
  const teamId = c.req.param("id");
  const { tymyDivaka } = await import("../auth/divak");
  if (!(await tymyDivaka(c)).has(teamId)) return c.json({ error: "Not your team" }, 403);
  const { loadBodyOverview } = await import("../season/body-overview");
  return c.json(await loadBodyOverview(c.env.DB, teamId));
});

// GET /api/teams/:id/players
teamsRouter.get("/:id/players", async (c) => {
  const teamId = c.req.param("id");
  const result = await c.env.DB.prepare(
    "SELECT * FROM players WHERE team_id = ? AND (status IS NULL OR status != 'released') ORDER BY CASE position WHEN 'GK' THEN 0 WHEN 'DEF' THEN 1 WHEN 'MID' THEN 2 WHEN 'FWD' THEN 3 END, overall_rating DESC"
  ).bind(teamId).all();

  // Zranění patří hráči, ne týmu: `injuries.team_id` je tým, kde se zranil, a po přesunu
  // mezi áčkem a U21 se nemění. Podle něj by zraněný hráč vypadal zdravý.
  const activeInjuries = await c.env.DB.prepare(
    "SELECT player_id, type, days_remaining FROM injuries WHERE days_remaining > 0 AND player_id IN (SELECT id FROM players WHERE team_id = ?)"
  ).bind(teamId).all<{ player_id: string; type: string; days_remaining: number }>()
    .catch((e) => { logger.warn({ module: "teams" }, "fetch team injuries", e); return { results: [] }; });
  // Prodaní hráči, kteří tu ještě dohrávají: `loan_from_team_id` u nich hostování neznamená.
  const { arrivalDayLabel, delayedDealsOfClub } = await import("../transfers/delayed-arrival");
  const { resolveClubTeamId: clubOfRoster } = await import("../transfers/offer-club-scope");
  const soldAhead = new Map((await delayedDealsOfClub(c.env.DB, (await clubOfRoster(c.env.DB, teamId)) ?? teamId)).outgoing
    .map((d) => [d.playerId, arrivalDayLabel(d.until, d.afterSeason)]));
  const injuryByPlayer = new Map(activeInjuries.results.map((r) => [r.player_id, { type: r.type, daysRemaining: r.days_remaining }]));

  // Vlastník podle session, ne podle URL. Tenhle seznam dřív vracel komukoli, i bez
  // přihlášení, surový `SELECT *`: potenciál, skrytý talent, přesnou povahu, truc
  // a mzdy všech soupeřů (bezpečnostní audit 2026-08-04).
  const { tymyDivaka } = await import("../auth/divak");
  const { ocistiRadekProCizi, verejnyZivotHrace, zamlzAtributy } = await import("../transfers/player-view");
  const divak = await tymyDivaka(c);

  const players = result.results.map((row) => {
    const lifeContext = JSON.parse(row.life_context as string);
    // Hráč na hostování zůstává kmenovému klubu vlastním i v cizím kádru.
    const vlastni = divak.has(teamId) || (!!row.loan_from_team_id && divak.has(row.loan_from_team_id as string));
    if (vlastni) {
      const physical = JSON.parse(row.physical as string);
      return {
        ...row,
        skills: JSON.parse(row.skills as string),
        physical,
        // Postava pro srovnání hráčů v profilu, stejně jako detail hráče.
        body: playerBodyView(physical),
        personality: JSON.parse(row.personality as string),
        lifeContext,
        avatar: JSON.parse(row.avatar as string),
        injury: injuryByPlayer.get(row.id as string) ?? null,
        soldAhead: soldAhead.get(row.id as string) ?? null,
        absence: (lifeContext as Record<string, unknown>)?.absence ?? null,
      };
    }
    const { row: cisty, doplnitDoSkills } = ocistiRadekProCizi(row);
    const skills = zamlzAtributy(JSON.parse(row.skills as string));
    for (const [k, v] of Object.entries(doplnitDoSkills)) if (skills[k] == null) skills[k] = v;
    const physical = zamlzAtributy(JSON.parse(row.physical as string));
    return {
      ...cisty,
      skills,
      physical,
      // Ze zamlžených hodnot, aby postava neprozradila přesnou váhu cizího hráče.
      body: playerBodyView(physical),
      personality: zamlzAtributy(JSON.parse(row.personality as string)),
      lifeContext: verejnyZivotHrace(lifeContext),
      avatar: JSON.parse(row.avatar as string),
      injury: injuryByPlayer.get(row.id as string) ?? null,
      soldAhead: soldAhead.get(row.id as string) ?? null,
      absence: null,
    };
  });
  return c.json(players);
});

// GET /api/teams/:id/absences — seznam hráčů s aktivní absencí pro dnešek
teamsRouter.get("/:id/absences", async (c) => {
  const teamId = c.req.param("id");
  const result = await c.env.DB.prepare(
    `SELECT id, first_name, last_name, position, avatar, json_extract(life_context, '$.absence') as absence
     FROM players
     WHERE team_id = ? AND (status IS NULL OR status != 'released') AND json_extract(life_context, '$.absence') IS NOT NULL`
  ).bind(teamId).all<{ id: string; first_name: string; last_name: string; position: string; avatar: string; absence: string }>();

  const absences = result.results.map((r) => {
    let parsed: Record<string, unknown> | null = null;
    try { parsed = r.absence ? JSON.parse(r.absence) : null; } catch (e) { logger.warn({ module: "teams" }, `parse absence of ${r.id}`, e); parsed = null; }
    return {
      playerId: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      position: r.position,
      avatar: r.avatar ? JSON.parse(r.avatar) : null,
      absence: parsed,
    };
  });

  return c.json({ absences });
});

// GET /api/teams/:id/players/:playerId
teamsRouter.get("/:id/players/:playerId", async (c) => {
  const teamId = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM players WHERE id = ?")
    .bind(c.req.param("playerId")).first<Record<string, unknown>>();
  if (!row) return c.json({ error: "Player not found" }, 404);

  // `teamId` z URL musí patřit přihlášenému uživateli. Dřív stačilo do URL dosadit
  // tým daného hráče a detail vrátil nezamlžená data včetně absence (audit 2026-08-04).
  const { tymyDivaka } = await import("../auth/divak");
  const divakovo = (await tymyDivaka(c)).has(teamId);
  const isOwn = divakovo && row.team_id === teamId;
  // Kmenový klub hráče na hostování — pořád je to jeho hráč, takže žádné rozmazávání
  // atributů. Akce v UI ale zůstávají na `isOwn`, ten hráč teď hraje jinde.
  // Porovnává se KLUB: hráč půjčený z U21 má v `loan_from_team_id` id rezervy, a kdyby
  // se bral jen přesný tým, kmenový klub by svého hráče viděl jako cizího (nabídka,
  // sledování, skaut, zamlžené dovednosti).
  let isParentClub = false;
  if (divakovo && row.loan_from_team_id) {
    const { resolveClubTeamId: clubOfTeam } = await import("../transfers/offer-club-scope");
    const [ownerClub, viewerClub] = await Promise.all([
      clubOfTeam(c.env.DB, row.loan_from_team_id as string),
      clubOfTeam(c.env.DB, teamId),
    ]).catch((e) => { logger.warn({ module: "teams" }, "kmenový klub hostujícího hráče", e); return [null, null] as const; });
    isParentClub = !!ownerClub && ownerClub === (viewerClub ?? teamId);
  }
  // Hráč mé U21 je taky můj: v URL je áčko, hráč má ale `team_id` rezervy. Bez toho
  // profil vlastního U21 hráče ukazoval dovednosti na pětky a bez mzdy jako u soupeře.
  // Stejně jako `isParentClub` jen ruší zamlžení, akce v UI zůstávají na `isOwn`.
  const isOwnU21 = divakovo && !isOwn && !!(await c.env.DB.prepare(
    "SELECT 1 AS ok FROM teams WHERE id = ? AND parent_team_id = ? AND team_type = 'u21'"
  ).bind(row.team_id, teamId).first<{ ok: number }>()
    .catch((e) => { logger.warn({ module: "teams" }, "check U21 ownership for player detail", e); return null; }));
  const skills = JSON.parse(row.skills as string);
  const physical = JSON.parse(row.physical as string);
  const personality = JSON.parse(row.personality as string);
  const lifeContext = JSON.parse(row.life_context as string);

  // Foreign players: round attributes to nearest 5, hide personality details
  if (!isOwn && !isParentClub && !isOwnU21) {
    const blur = (v: number) => Math.round(v / 5) * 5;
    for (const k of Object.keys(skills)) { if (typeof skills[k] === "number") skills[k] = blur(skills[k]); }
    for (const k of Object.keys(physical)) { if (typeof physical[k] === "number") physical[k] = blur(physical[k]); }
    // Hide precise personality — show only rough level
    for (const k of Object.keys(personality)) {
      if (typeof personality[k] === "number") personality[k] = blur(personality[k]);
    }
  }
  const { ocistiRadekProCizi, verejnyZivotHrace } = await import("../transfers/player-view");
  const cizi = !isOwn && !isParentClub && !isOwnU21;
  // Cizí klub: jen whitelist `life_context` (kondice a morálka po desítkách, povolání)
  // a řádek bez potenciálu, skrytého talentu, vztahu k trenérovi a mzdy.
  const vystupniZivot = cizi ? verejnyZivotHrace(lifeContext) : lifeContext;
  const ocisteny = cizi ? ocistiRadekProCizi(row) : { row, doplnitDoSkills: {} as Record<string, number> };
  for (const [k, v] of Object.entries(ocisteny.doplnitDoSkills)) if (skills[k] == null) skills[k] = v;

  // Check for active injury
  const injury = await c.env.DB.prepare(
    "SELECT type, days_remaining FROM injuries WHERE player_id = ? AND days_remaining > 0 ORDER BY days_remaining DESC LIMIT 1"
  ).bind(c.req.param("playerId")).first<{ type: string; days_remaining: number }>()
    .catch((e) => { logger.warn({ module: "teams" }, "fetch injury for player detail", e); return null; });

  // Check if this player is on viewing team's watchlist
  const watched = await c.env.DB.prepare(
    "SELECT 1 FROM player_watchlist WHERE team_id = ? AND player_id = ? LIMIT 1"
  ).bind(teamId, c.req.param("playerId")).first<{ 1: number }>()
    .catch((e) => { logger.warn({ module: "teams" }, "fetch watchlist status", e); return null; });

  // Teams watching this player (scouting visibility)
  const watchers = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.primary_color, t.secondary_color, t.badge_pattern
     FROM player_watchlist w JOIN teams t ON w.team_id = t.id
     WHERE w.player_id = ? ORDER BY w.created_at ASC`
  ).bind(c.req.param("playerId")).all<{ id: string; name: string; primary_color: string; secondary_color: string; badge_pattern: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "fetch watchers", e); return { results: [] }; });

  // Absence pro nejbližší zápas — jen pro vlastní hráče (u cizích to nedává smysl)
  let absence: AbsencePlayerInfo | null = null;
  if (isOwn) {
    const { findUpcomingMatchContext, getAbsentPlayersMap } = await import("../events/match-absences");
    const ctx = await findUpcomingMatchContext(c.env.DB, row.team_id as string);
    if (ctx) {
      const map = await getAbsentPlayersMap(c.env.DB, row.team_id as string, ctx);
      absence = map.get(c.req.param("playerId")) ?? null;
    }
  }

  // Hostování — kdo hráče vlastní, kde hraje a kolik dní do návratu. Počítá se
  // v HERNÍM čase (loan_until se zapisuje herním datem, viz daily-tick), jinak by
  // při offsetu vycházel nesmyslný počet dní.
  let loan: {
    ownerTeamId: string; ownerTeamName: string;
    borrowerTeamId: string; borrowerTeamName: string;
    until: string; daysLeft: number; fee: number;
    isParentClub: boolean; isBorrower: boolean; canRecall: boolean;
    /** Záznam hostování pro odkaz na přehled (transfers/loan-agreements.ts). */
    agreementId: string | null;
  } | null = null;
  // Koupený hráč, který teprve přijde (transfers/delayed-arrival.ts), není na hostování. Cenu
  // a odkaz na jednání vidí jen obě strany obchodu.
  const { delayedDealForDisplay, arrivalWindowFor } = await import("../transfers/delayed-arrival");
  const delayedDeal = row.loan_from_team_id ? await delayedDealForDisplay(c.env.DB, row.id as string) : null;
  const isDealSeller = divakovo && delayedDeal?.sellerClubTeamId === teamId;
  const transferDeal = delayedDeal ? {
    buyerTeamId: delayedDeal.buyerClubTeamId, buyerName: delayedDeal.buyerName,
    sellerTeamId: delayedDeal.sellerClubTeamId, sellerName: delayedDeal.sellerName,
    until: delayedDeal.until, afterSeason: delayedDeal.afterSeason,
    isBuyer: isParentClub, isSeller: isDealSeller,
    price: isParentClub || isDealSeller ? delayedDeal.price : null,
    offerId: isParentClub || isDealSeller ? delayedDeal.offerId : null,
  } : null;
  if (row.loan_from_team_id && !delayedDeal) {
    const ownerTeamId = row.loan_from_team_id as string;
    const borrowerTeamId = row.team_id as string;
    const [owner, borrower, clock, smlouva] = await Promise.all([
      c.env.DB.prepare("SELECT name FROM teams WHERE id = ?").bind(ownerTeamId).first<{ name: string }>(),
      c.env.DB.prepare("SELECT name FROM teams WHERE id = ?").bind(borrowerTeamId).first<{ name: string }>(),
      c.env.DB.prepare("SELECT game_date FROM teams WHERE id = ?").bind(teamId).first<{ game_date: string }>(),
      c.env.DB.prepare(
        "SELECT fee FROM player_contracts WHERE player_id = ? AND team_id = ? AND join_type = 'loan' AND is_active = 1 ORDER BY joined_at DESC LIMIT 1"
      ).bind(row.id as string, borrowerTeamId).first<{ fee: number | null }>(),
    ]).catch((e) => { logger.warn({ module: "teams" }, "údaje o hostování", e); return [null, null, null, null] as const; });

    const until = (row.loan_until as string | null) ?? null;
    const dnesHerne = clock?.game_date ?? new Date().toISOString();
    const zbyva = until
      ? Math.max(0, Math.ceil((new Date(until).getTime() - new Date(dnesHerne).getTime()) / 86400000))
      : 0;
    const fee = smlouva?.fee ?? 0;
    const agreement = (isParentClub || isOwn) ? await c.env.DB.prepare(
      "SELECT id FROM loan_agreements WHERE player_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1",
    ).bind(row.id as string).first<{ id: string }>()
      .catch((e) => { logger.warn({ module: "teams" }, "záznam hostování hráče", e); return null; }) : null;
    loan = {
      ownerTeamId, ownerTeamName: owner?.name ?? "",
      borrowerTeamId, borrowerTeamName: borrower?.name ?? "",
      until: until ?? "", daysLeft: zbyva, fee,
      isParentClub, isBorrower: isOwn,
      // Stáhnout zpátky smí kmenový klub kdykoli; o poplatku rozhoduje podmínka hraní
      // (při porušení zůstane celý, jinak se vrací poměrná část), viz přehled hostování.
      canRecall: isParentClub,
      agreementId: agreement?.id ?? null,
    };
  }

  // Změna váhy za ~měsíc (postava, část 2). Jen u vlastních hráčů, cizí profil je zamlžený.
  let trend30d: number | null = null;
  if (!cizi && typeof physical.weight === "number") {
    const gd = await c.env.DB.prepare("SELECT game_date FROM teams WHERE id = ?").bind(teamId)
      .first<{ game_date: string | null }>()
      .catch((e) => { logger.warn({ module: "teams" }, "game_date for weight trend", e); return null; });
    const today = (gd?.game_date ?? new Date().toISOString()).slice(0, 10);
    const { weightTrend } = await import("../season/body-drift");
    const log = await c.env.DB.prepare("SELECT game_date, weight FROM weight_log WHERE player_id = ? ORDER BY game_date DESC LIMIT 12")
      .bind(row.id as string).all<{ game_date: string; weight: number }>()
      .catch((e) => { logger.warn({ module: "teams" }, "weight log for trend", e); return { results: [] as { game_date: string; weight: number }[] }; });
    trend30d = weightTrend(physical.weight, log.results.map((r) => ({ gameDate: r.game_date, weight: r.weight })), today);
  }

  // Smí divák na hráče nabídnout? Rozjednaná nabídka nebo blokace po odmítnutí se ukáže
  // hned na profilu, ne až chybou po odeslání. Nabízí cizí klub a u hostujícího hráče i ten,
  // kdo si ho půjčil (odkup); kmenový klub ani majitel U21 ne.
  let offerState: {
    activeOfferId: string | null; retry: import("../transfers/offer-cooldown").OfferRetryBlock | null;
    /** Kdy může hráč přijít, když ne hned. `null` = domluvit jde jen příchod hned. */
    arrivalWindow: import("@okresni-masina/shared").ArrivalWindow | null;
  } | null = null;
  let inquiryState: Awaited<ReturnType<typeof import("../transfers/price-inquiry").inquiryStateFor>> | null = null;
  if (divakovo && !delayedDeal && !isParentClub && !isOwnU21 && (!isOwn || !!row.loan_from_team_id)) {
    const { resolveClubTeamId } = await import("../transfers/offer-club-scope");
    const { offerRetryBlock } = await import("../transfers/offer-cooldown");
    const clubTeamId = (await resolveClubTeamId(c.env.DB, teamId)
      .catch((e) => { logger.warn({ module: "teams" }, "klub diváka pro stav nabídky", e); return null; })) ?? teamId;
    const active = await c.env.DB.prepare(
      `SELECT id FROM transfer_offers
       WHERE player_id = ? AND from_team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?)
         AND status IN ('pending','countered') LIMIT 1`,
    ).bind(row.id as string, clubTeamId, clubTeamId).first<{ id: string }>()
      .catch((e) => { logger.warn({ module: "teams" }, "rozjednaná nabídka diváka", e); return null; });
    const retry = active ? null : await offerRetryBlock(c.env.DB, row.id as string, clubTeamId)
      .catch((e) => { logger.warn({ module: "teams" }, "blokace další nabídky", e); return null; });
    const sellerClubTeamId = await resolveClubTeamId(c.env.DB, row.team_id as string)
      .catch((e) => { logger.warn({ module: "teams" }, "klub hráče pro termín příchodu", e); return null; });
    const window = sellerClubTeamId && !row.loan_from_team_id && row.status !== "quit"
      ? await arrivalWindowFor(c.env.DB, sellerClubTeamId, clubTeamId)
        .catch((e) => { logger.warn({ module: "teams" }, "termíny příchodu hráče", e); return null; })
      : null;
    offerState = { activeOfferId: active?.id ?? null, retry, arrivalWindow: window };
    // Dotaz na cenu: jen cizí hráč (ne odkup vlastního hostujícího).
    if (!isOwn) {
      const { inquiryStateFor } = await import("../transfers/price-inquiry");
      inquiryState = await inquiryStateFor(c.env.DB, row.id as string, clubTeamId)
        .catch((e) => { logger.warn({ module: "teams" }, "stav dotazu na cenu", e); return null; });
    }
  }

  // Cizí hráč s inzerátem, u kterého prodávající odkryl potenciál: stejné rozpětí jako na trhu.
  const { revealedPotentialForPlayer } = await import("../transfers/revealed-potential");
  const revealedPotential = cizi
    ? await revealedPotentialForPlayer(c.env.DB, {
        id: row.id as string, age: row.age as number, rating: row.overall_rating as number, position: row.position as string,
        hiddenTalent: (row.hidden_talent as number | null) ?? null, skillsMax: (row.skills_max as string | null) ?? null,
      })
    : null;

  return c.json({
    ...ocisteny.row,
    isOwn,
    isParentClub,
    loan,
    transferDeal,
    offerState,
    inquiryState,
    revealedPotential,
    skills,
    physical,
    // Počítá se až ze zamlžených hodnot: u cizího hráče nesmí prozradit přesnou váhu.
    body: { ...playerBodyView(physical), trend30d },
    personality,
    lifeContext: vystupniZivot,
    avatar: JSON.parse(row.avatar as string),
    injury: injury ? { type: injury.type, daysRemaining: injury.days_remaining } : null,
    absence,
    isWatched: !!watched,
    watchers: watchers.results ?? [],
  });
});

// GET /api/teams/:id/manager — get manager profile for team
teamsRouter.get("/:id/manager", async (c) => {
  const tId = c.req.param("id");
  // AI klub dostane deterministického trenéra, který se při prvním čtení uloží.
  const { ensureAiManager, loadManagerRow } = await import("../coach/ai-manager");
  const row = (await loadManagerRow(c.env.DB, tId)) ?? (await ensureAiManager(c.env.DB, tId));
  if (!row) return c.json(null);

  return c.json({
    id: row.id,
    userId: row.user_id,
    name: row.name,
    // Web podle toho přidá za jméno štítek „(AI)“ (jediný viditelný rozdíl AI klubu).
    coachIsAi: row.user_id === "ai",
    hasCarp: (await (await import("../golden-carp/store")).carpHolder(c.env.DB)) === tId,
    backstory: row.backstory,
    avatar: JSON.parse(row.avatar as string),
    age: row.age,
    coaching: row.coaching ?? 40,
    motivation: row.motivation ?? 40,
    tactics: row.tactics ?? 40,
    youthDevelopment: row.youth_development ?? 40,
    discipline: row.discipline ?? 40,
    reputation: row.reputation ?? 30,
    bio: row.bio,
    birthplace: row.birthplace,
    birthplaceVillageId: await birthplaceVillageId(c.env.DB, row),
    licenceLevel: row.licence_level ?? 0,
    licenceSource: row.licence_source ?? "derived",
    licenceObtainedAt: row.licence_obtained_at ?? null,
  });
});

// PATCH /api/teams/:id/manager — edit kosmeticke pole (name, bio, avatar)
// Atributy a backstory jsou gameplay-locked, nedaji se editovat.
// GET /api/teams/:id/manager/history — odkud se vzal každý bod atributů trenéra
teamsRouter.get("/:id/manager/history", async (c) => {
  const tId = c.req.param("id");
  const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? 25) || 25));

  const rows = await c.env.DB.prepare(
    `SELECT attr, old_value, new_value, delta, raw_delta, source, description, game_date, created_at
       FROM manager_attr_log WHERE team_id = ? ORDER BY id DESC LIMIT ?`,
  ).bind(tId, limit).all<{
    attr: string; old_value: number; new_value: number; delta: number; raw_delta: number;
    source: string; description: string; game_date: string | null; created_at: string;
  }>().catch((e) => {
    logger.warn({ module: "teams" }, "load manager attr history", e);
    return { results: [] as Array<Record<string, never>> };
  });

  const { MANAGER_ATTR_LABELS } = await import("../lib/manager-attrs");
  return c.json({
    items: (rows.results ?? []).map((r) => ({
      attr: r.attr,
      attrLabel: MANAGER_ATTR_LABELS[r.attr as keyof typeof MANAGER_ATTR_LABELS] ?? r.attr,
      oldValue: r.old_value,
      newValue: r.new_value,
      delta: r.delta,
      rawDelta: r.raw_delta,
      source: r.source,
      description: r.description,
      date: r.game_date ?? r.created_at,
    })),
  });
});

teamsRouter.patch("/:id/manager", async (c) => {
  const tId = c.req.param("id");

  // Auth — load session, must be team owner
  const { getTokenFromRequest, getSession } = await import("../auth/session");
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Unauthorized" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Invalid session" }, 401);
  const userId = String(session.userId);

  // Najit manazera (preferuj uzivatelskeho pred AI)
  const manager = await c.env.DB.prepare(
    "SELECT id, user_id FROM managers WHERE team_id = ? ORDER BY CASE WHEN user_id = 'ai' THEN 1 ELSE 0 END, created_at DESC LIMIT 1"
  ).bind(tId).first<{ id: string; user_id: string }>();
  if (!manager) return c.json({ error: "Manager not found" }, 404);
  if (manager.user_id === "ai") return c.json({ error: "Cannot edit AI manager" }, 403);
  if (manager.user_id !== userId) return c.json({ error: "Not your manager" }, 403);

  // Parse body
  let body: { name?: unknown; bio?: unknown; avatar?: unknown; age?: unknown; birthplace?: unknown; birthplaceVillageId?: unknown };
  try { body = await c.req.json(); } catch (e) {
    logger.warn({ module: "teams" }, "parse manager PATCH body", e);
    return c.json({ error: "Invalid JSON" }, 400);
  }

  // Validace name
  let nameToUpdate: string | null = null;
  if (body.name !== undefined) {
    if (typeof body.name !== "string") return c.json({ error: "name must be string" }, 400);
    const trimmed = body.name.trim();
    if (trimmed.length < 1 || trimmed.length > 30) {
      return c.json({ error: "name must be 1–30 characters" }, 400);
    }
    if (hasOffensiveWord(trimmed)) return c.json({ error: OFFENSIVE_NAME_ERROR }, 400);
    nameToUpdate = trimmed;
  }

  // Validace bio (povolen i prazdny string = clear)
  let bioToUpdate: string | null | undefined = undefined;
  if (body.bio !== undefined) {
    if (body.bio === null) {
      bioToUpdate = null;
    } else {
      if (typeof body.bio !== "string") return c.json({ error: "bio must be string or null" }, 400);
      const trimmed = body.bio.trim();
      if (trimmed.length > 300) return c.json({ error: "bio max 300 characters" }, 400);
      bioToUpdate = trimmed;
    }
  }

  // Validace avatar — facesjs config, sanity check min 5 klicu
  let avatarToUpdate: string | null = null;
  if (body.avatar !== undefined) {
    if (!body.avatar || typeof body.avatar !== "object" || Array.isArray(body.avatar)) {
      return c.json({ error: "avatar must be an object" }, 400);
    }
    const keys = Object.keys(body.avatar as Record<string, unknown>);
    if (keys.length < 5) return c.json({ error: "avatar config incomplete" }, 400);
    avatarToUpdate = JSON.stringify(body.avatar);
  }

  // Validace age — 18-80 (kosmeticky, zadny gameplay impact)
  let ageToUpdate: number | null = null;
  if (body.age !== undefined) {
    if (typeof body.age !== "number" || !Number.isInteger(body.age) || body.age < 18 || body.age > 80) {
      return c.json({ error: "age must be integer 18–80" }, 400);
    }
    ageToUpdate = body.age;
  }

  // Bydliště je obec ze hry: profil obce podle id pozná, kdo tam bydlí. Volný text zůstal
  // jen pro starší klienty a uloží id, když se název shoduje s obcí.
  let birthplaceToUpdate: string | null | undefined = undefined;
  let birthplaceVillageToUpdate: string | null | undefined = undefined;
  if (body.birthplaceVillageId !== undefined) {
    if (body.birthplaceVillageId === null) {
      birthplaceToUpdate = null;
      birthplaceVillageToUpdate = null;
    } else {
      if (typeof body.birthplaceVillageId !== "string") return c.json({ error: "birthplaceVillageId must be string or null" }, 400);
      const village = await c.env.DB.prepare("SELECT id, name FROM villages WHERE id = ?").bind(body.birthplaceVillageId)
        .first<{ id: string; name: string }>();
      if (!village) return c.json({ error: "Obec nenalezena" }, 400);
      birthplaceToUpdate = village.name;
      birthplaceVillageToUpdate = village.id;
    }
  } else if (body.birthplace !== undefined) {
    if (body.birthplace === null) {
      birthplaceToUpdate = null;
    } else {
      if (typeof body.birthplace !== "string") return c.json({ error: "birthplace must be string or null" }, 400);
      const trimmed = body.birthplace.trim();
      if (trimmed.length > 50) return c.json({ error: "birthplace max 50 characters" }, 400);
      birthplaceToUpdate = trimmed || null;
    }
    const byName = birthplaceToUpdate
      ? await c.env.DB.prepare("SELECT id FROM villages WHERE name = ? LIMIT 1").bind(birthplaceToUpdate).first<{ id: string }>()
      : null;
    birthplaceVillageToUpdate = byName?.id ?? null;
  }

  // Update — COALESCE drz puvodni hodnoty kdyz field neni v body.
  // bio a birthplace pouzivaji CASE flag protoze chceme rozlisit "nezmenit" vs "nastavit na null".
  await c.env.DB.prepare(
    `UPDATE managers SET
       name = COALESCE(?, name),
       bio = CASE WHEN ? = 1 THEN ? ELSE bio END,
       avatar = COALESCE(?, avatar),
       age = COALESCE(?, age),
       birthplace = CASE WHEN ? = 1 THEN ? ELSE birthplace END,
       birthplace_village_id = CASE WHEN ? = 1 THEN ? ELSE birthplace_village_id END
     WHERE id = ? AND user_id != 'ai'`
  ).bind(
    nameToUpdate,
    bioToUpdate === undefined ? 0 : 1,
    bioToUpdate === undefined ? null : bioToUpdate,
    avatarToUpdate,
    ageToUpdate,
    birthplaceToUpdate === undefined ? 0 : 1,
    birthplaceToUpdate === undefined ? null : birthplaceToUpdate,
    birthplaceVillageToUpdate === undefined ? 0 : 1,
    birthplaceVillageToUpdate === undefined ? null : birthplaceVillageToUpdate,
    manager.id,
  ).run();

  // Re-fetch a vrat aktualizovany profil (stejny tvar jako GET)
  const updated = await c.env.DB.prepare(
    "SELECT * FROM managers WHERE id = ?"
  ).bind(manager.id).first<Record<string, unknown>>();
  if (!updated) return c.json({ error: "Update failed" }, 500);

  return c.json({
    id: updated.id,
    userId: updated.user_id,
    name: updated.name,
    coachIsAi: updated.user_id === "ai",
    backstory: updated.backstory,
    avatar: JSON.parse(updated.avatar as string),
    age: updated.age,
    coaching: updated.coaching ?? 40,
    motivation: updated.motivation ?? 40,
    tactics: updated.tactics ?? 40,
    youthDevelopment: updated.youth_development ?? 40,
    discipline: updated.discipline ?? 40,
    reputation: updated.reputation ?? 30,
    bio: updated.bio,
    birthplace: updated.birthplace,
    birthplaceVillageId: await birthplaceVillageId(c.env.DB, updated),
  });
});

// GET /api/teams/:id/league-teams — all teams in same league
// Včetně AI klubů: šipky na profilu klubu a stadionu procházejí celou ligu,
// AI klub je pro hráče stejný klub jako každý jiný.
teamsRouter.get("/:id/league-teams", async (c) => {
  const team = await c.env.DB.prepare("SELECT league_id FROM teams WHERE id = ?")
    .bind(c.req.param("id")).first<{ league_id: string }>();
  if (!team?.league_id) return c.json([]);

  const result = await c.env.DB.prepare(
    "SELECT t.id, t.name, t.primary_color, t.secondary_color, v.name as village_name, v.district FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.league_id = ? ORDER BY t.name"
  ).bind(team.league_id).all();
  return c.json(result.results);
});

// GET /api/teams/:id/relationships
teamsRouter.get("/:id/relationships", async (c) => {
  const result = await c.env.DB.prepare(
    `SELECT r.*, pa.first_name || ' ' || pa.last_name as player_a_name, pb.first_name || ' ' || pb.last_name as player_b_name
    FROM relationships r JOIN players pa ON r.player_a_id = pa.id JOIN players pb ON r.player_b_id = pb.id WHERE pa.team_id = ?`
  ).bind(c.req.param("id")).all();
  return c.json(result.results);
});

// GET /api/teams/:id/stats — statistiky kádru pro aktuální sezónu
// LEFT JOIN players → player_stats: vrací VŠECHNY aktivní hráče i s nulovými staty
teamsRouter.get("/:id/stats", async (c) => {
  const teamId = c.req.param("id");

  const season = await c.env.DB.prepare(
    "SELECT id FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1"
  ).first<{ id: string }>().catch((e) => { logger.warn({ module: "teams" }, "fetch active season for stats", e); return null; });

  const seasonId = season?.id ?? null;

  const result = await c.env.DB.prepare(
    `SELECT p.id as player_id, p.first_name, p.last_name, p.nickname, p.position, p.avatar,
            COALESCE(ps.appearances, 0) as appearances,
            COALESCE(ps.goals, 0) as goals,
            COALESCE(ps.assists, 0) as assists,
            COALESCE(ps.yellow_cards, 0) as yellow_cards,
            COALESCE(ps.red_cards, 0) as red_cards,
            COALESCE(ps.minutes_played, 0) as minutes_played,
            ps.avg_rating,
            COALESCE(ps.clean_sheets, 0) as clean_sheets,
            COALESCE(ps.man_of_match, 0) as man_of_match
     FROM players p
     LEFT JOIN player_stats ps
       ON ps.player_id = p.id AND ps.team_id = p.team_id AND ps.season_id = ?
     WHERE p.team_id = ? AND (p.status IS NULL OR p.status = 'active')
     ORDER BY COALESCE(ps.goals, 0) DESC, COALESCE(ps.assists, 0) DESC, p.overall_rating DESC`
  ).bind(seasonId, teamId).all().catch((e) => { logger.warn({ module: "teams" }, "fetch player stats", e); return { results: [] }; });

  const stats = result.results.map((row) => ({
    playerId: row.player_id,
    firstName: row.first_name,
    lastName: row.last_name,
    nickname: row.nickname,
    position: row.position,
    avatar: row.avatar ? JSON.parse(row.avatar as string) : null,
    appearances: row.appearances,
    goals: row.goals,
    assists: row.assists,
    yellowCards: row.yellow_cards,
    redCards: row.red_cards,
    minutesPlayed: row.minutes_played,
    avgRating: row.avg_rating,
    cleanSheets: row.clean_sheets,
    manOfMatch: row.man_of_match,
  }));

  return c.json({
    stats,
    topScorers: [...stats].sort((a, b) => (b.goals as number) - (a.goals as number)).slice(0, 5),
    topAssists: [...stats].sort((a, b) => (b.assists as number) - (a.assists as number)).slice(0, 5),
  });
});

// GET /api/teams/:id/growth — kolik skill bodů hráči získali tréninkem+zápasy za posl. N dní (default 30)
teamsRouter.get("/:id/growth", async (c) => {
  const teamId = c.req.param("id");
  const days = Math.max(1, Math.min(365, parseInt(c.req.query("days") ?? "30", 10) || 30));

  const rows = await c.env.DB.prepare(
    `SELECT tl.player_id, SUM(tl.change) as total
       FROM training_log tl
       JOIN players p ON p.id = tl.player_id
      WHERE p.team_id = ?
        AND tl.created_at > datetime('now', ?)
      GROUP BY tl.player_id
      HAVING total > 0`
  ).bind(teamId, `-${days} days`).all<{ player_id: string; total: number }>();

  return c.json({
    days,
    growth: rows.results.map((r) => ({ playerId: r.player_id, totalChange: r.total })),
  });
});

// GET /api/teams/:id/club — klubová identita (skeleton — postupně se rozšíří)
teamsRouter.get("/:id/club", async (c) => {
  const teamId = c.req.param("id");
  const team = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.primary_color, t.secondary_color, t.badge_pattern, t.jersey_pattern, t.stadium_name,
            t.away_primary_color, t.away_secondary_color, t.away_jersey_pattern, t.jersey_sponsor,
            t.home_shorts_color, t.home_socks_color, t.away_shorts_color, t.away_socks_color,
            t.badge_primary_color, t.badge_secondary_color, t.badge_initials, t.badge_symbol,
            t.scarf_pattern,
            t.anthem_url, t.anthem_lyrics, t.anthem_title, t.anthem_style, t.anthem_attempts_used, t.anthem_task_id,
            t.stadium_nickname, t.stadium_built_year, t.stadium_specialita, t.stadium_tribuna_north, t.stadium_tribuna_south,
            t.team_nickname, t.club_motto, t.founding_year, t.founding_story, t.colors_meaning,
            v.name as village_name, v.district, v.region, v.population
     FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?`
  ).bind(teamId).first();
  if (!team) return c.json({ error: "Team not found" }, 404);

  const stadium = await c.env.DB.prepare(
    `SELECT capacity, ${STAND_COLUMNS}, vip_box, pitch_condition, pitch_type FROM stadiums WHERE team_id = ? LIMIT 1`
  ).bind(teamId).first<{ capacity: number; vip_box: number | null; pitch_condition: number; pitch_type: string } & Partial<Record<StandSide | "stand_ext_capacity", number | null>>>()
    .catch((e) => { logger.warn({ module: "teams" }, "fetch stadium for /club", e); return null; });
  const { calculateFacilityEffects: calcFxClub } = await import("../stadium/stadium-generator");
  const clubCapacity = stadium ? stadium.capacity + calcFxClub({ ...standFacilities(stadium), vip_box: stadium.vip_box ?? 0 }).capacityBonus : null;

  // Hlavní sponzor — spravuje se přes /sponzori, ne v /klub/dres
  const mainSponsor = await c.env.DB.prepare(
    "SELECT sponsor_name FROM sponsor_contracts WHERE team_id = ? AND status = 'active' AND (category = 'main' OR category IS NULL) LIMIT 1"
  ).bind(teamId).first<{ sponsor_name: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "fetch main sponsor for /club", e); return null; });

  // Stadion sponsor — blokuje editaci názvu stadionu (každý stadium kontrakt dává jméno)
  const stadiumNamingSponsor = await c.env.DB.prepare(
    "SELECT sponsor_name FROM sponsor_contracts WHERE team_id = ? AND status = 'active' AND category = 'stadium' LIMIT 1"
  ).bind(teamId).first<{ sponsor_name: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "fetch stadium naming sponsor", e); return null; });

  return c.json({
    id: team.id,
    name: team.name,
    primaryColor: team.primary_color,
    secondaryColor: team.secondary_color,
    badgePattern: team.badge_pattern,
    jerseyPattern: team.jersey_pattern,
    village: { name: team.village_name, district: team.district, region: team.region, population: team.population },
    identity: {
      nickname: team.team_nickname,
      motto: team.club_motto,
      foundingYear: team.founding_year,
      foundingStory: team.founding_story,
      colorsMeaning: team.colors_meaning,
    },
    stadium: {
      name: team.stadium_name,
      capacity: clubCapacity,
      pitchCondition: stadium?.pitch_condition ?? null,
      pitchType: stadium?.pitch_type ?? null,
      nickname: team.stadium_nickname,
      builtYear: team.stadium_built_year,
      specialita: team.stadium_specialita,
      tribunaNorth: team.stadium_tribuna_north,
      tribunaSouth: team.stadium_tribuna_south,
      namingSponsor: stadiumNamingSponsor?.sponsor_name ?? null,
    },
    jersey: {
      pattern: team.jersey_pattern,
      homePrimary: team.primary_color,
      homeSecondary: team.secondary_color,
      awayPrimary: team.away_primary_color,
      awaySecondary: team.away_secondary_color,
      awayPattern: team.away_jersey_pattern,
      sponsor: mainSponsor?.sponsor_name ?? null,
      homeShortsColor: team.home_shorts_color,
      homeSocksColor: team.home_socks_color,
      awayShortsColor: team.away_shorts_color,
      awaySocksColor: team.away_socks_color,
    },
    badge: {
      pattern: team.badge_pattern,
      primary: team.badge_primary_color ?? team.primary_color,
      secondary: team.badge_secondary_color ?? team.secondary_color,
      customPrimary: team.badge_primary_color,
      customSecondary: team.badge_secondary_color,
      customInitials: team.badge_initials,
      symbol: team.badge_symbol,
    },
    scarfPattern: team.scarf_pattern ?? null,
    anthem: {
      url: team.anthem_url,
      lyrics: team.anthem_lyrics,
      title: team.anthem_title,
      style: team.anthem_style,
      attemptsUsed: (team.anthem_attempts_used as number) ?? 0,
      attemptsMax: ANTHEM_MAX_ATTEMPTS,
      generating: !!(await c.env.DB.prepare("SELECT id FROM team_anthems WHERE team_id = ? AND url IS NULL AND suno_task_id IS NOT NULL LIMIT 1").bind(teamId).first()),
    },
    // Nahrané chorály. Bez přihlášení, stejně jako hymna: profil klubu je
    // veřejný a poslechnout si, jak zní cizí kotel, je půlka zábavy.
    // Posílají se jen ty s nahrávkou, zbytek by byl na cizím profilu šum.
    chants: await (async () => {
      const zaklad = c.env.API_BASE_URL || new URL(c.req.url).origin;
      const rows = await c.env.DB.prepare(
        `SELECT id, kind, text, duvod, sila, audio_vybrana
           FROM fan_chants
          WHERE team_id = ? AND status = 'zpiva' AND audio_a IS NOT NULL
          ORDER BY (kind = 'domov') DESC, sila DESC`,
      ).bind(teamId).all<{
        id: string; kind: string; text: string; duvod: string;
        sila: number; audio_vybrana: string | null;
      }>().catch((e) => {
        logger.warn({ module: "teams" }, `chorály klubu ${teamId}`, e);
        return { results: [] as never[] };
      });
      return (rows.results ?? []).map((r) => ({
        id: r.id, kind: r.kind, text: r.text, duvod: r.duvod, sila: r.sila,
        url: `${zaklad}/api/choraly/${r.id}/audio?v=${r.audio_vybrana ?? "a"}`,
      }));
    })(),
    mascot: await (async () => {
      const m = await c.env.DB.prepare(
        "SELECT name, image_url, story FROM team_mascots WHERE team_id = ? AND is_selected = 1 LIMIT 1"
      ).bind(teamId).first<{ name: string; image_url: string | null; story: string | null }>();
      return {
        name: m?.name ?? null,
        imageUrl: m?.image_url ?? null,
        story: m?.story ?? null,
      };
    })(),
  });
});

// PATCH /api/teams/:id/club — update klubové identity (zatím dres + znak)
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const VALID_JERSEY_PATTERNS = new Set(["solid", "stripes", "hoops", "halves", "sash", "sleeves", "chest_band", "pinstripes", "quarters", "gradient"]);
const VALID_BADGE_PATTERNS = new Set([
  "shield", "rounded_shield", "crest", "double_shield",
  "circle", "oval", "square", "diamond",
  "hexagon", "octagon", "triangle", "star",
  "pennant", "banner", "chevron", "arch",
]);
const VALID_SCARF_PATTERNS = new Set(["classic", "bar", "block", "hooped", "halves", "vertical", "solid"]);
const ANTHEM_MAX_ATTEMPTS = 3;
// Whitelist anglických stylových presetů — Suno API je sensitive na české názvy umělců
const ANTHEM_STYLE_PRESETS = new Set([
  "czech football anthem, marching tempo, strong male choir, energetic",
  "czech folk song, accordion, mixed choir, cheerful tempo",
  "czech rock anthem, electric guitar, drums, stadium feeling",
  "czech folk ballad, acoustic guitar, male voice, simple accompaniment",
  "czech punk rock, fast tempo, raw vocals, punk energy",
]);
const ANTHEM_DEFAULT_STYLE = "czech football anthem, marching tempo, strong male choir, energetic";

teamsRouter.patch("/:id/club", async (c) => {
  const teamId = c.req.param("id");

  // Auth + ownership check
  const authHeader = c.req.header("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return c.json({ error: "Nepřihlášen" }, 401);
  const token = authHeader.slice(7);
  const { getSession } = await import("../auth/session");
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  const team = await c.env.DB.prepare("SELECT user_id FROM teams WHERE id = ?")
    .bind(teamId).first<{ user_id: string }>();
  if (!team) return c.json({ error: "Tým nenalezen" }, 404);
  if (team.user_id !== session.userId) return c.json({ error: "Přístup odepřen" }, 403);

  const body = await c.req.json().catch((e) => { logger.warn({ module: "teams" }, "PATCH /club: invalid JSON body", e); return null; }) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return c.json({ error: "Neplatná data" }, 400);

  // Validace per field
  const updates: Array<{ col: string; val: string | null }> = [];

  function validateHex(field: string, val: unknown, allowNull = false): string | null | undefined {
    if (val === undefined) return undefined;
    if (val === null) return allowNull ? null : undefined;
    if (typeof val !== "string" || !HEX_RE.test(val)) {
      throw new Error(`Pole ${field} musí být hex barva (např. #2D5F2D)`);
    }
    return val;
  }
  function validateEnum(field: string, val: unknown, allowed: Set<string>, allowNull = false): string | null | undefined {
    if (val === undefined) return undefined;
    if (val === null) return allowNull ? null : undefined;
    if (typeof val !== "string" || !allowed.has(val)) {
      throw new Error(`Pole ${field} má neplatnou hodnotu`);
    }
    return val;
  }

  try {
    const homeP = validateHex("homePrimary", body.homePrimary);
    if (homeP !== undefined) updates.push({ col: "primary_color", val: homeP });
    const homeS = validateHex("homeSecondary", body.homeSecondary);
    if (homeS !== undefined) updates.push({ col: "secondary_color", val: homeS });
    const homePattern = validateEnum("homePattern", body.homePattern, VALID_JERSEY_PATTERNS);
    if (homePattern !== undefined) updates.push({ col: "jersey_pattern", val: homePattern });

    const awayP = validateHex("awayPrimary", body.awayPrimary, true);
    if (awayP !== undefined) updates.push({ col: "away_primary_color", val: awayP });
    const awayS = validateHex("awaySecondary", body.awaySecondary, true);
    if (awayS !== undefined) updates.push({ col: "away_secondary_color", val: awayS });
    const awayPattern = validateEnum("awayPattern", body.awayPattern, VALID_JERSEY_PATTERNS, true);
    if (awayPattern !== undefined) updates.push({ col: "away_jersey_pattern", val: awayPattern });

    const badgePattern = validateEnum("badgePattern", body.badgePattern, VALID_BADGE_PATTERNS);
    if (badgePattern !== undefined) updates.push({ col: "badge_pattern", val: badgePattern });

    const scarfPattern = validateEnum("scarfPattern", body.scarfPattern, VALID_SCARF_PATTERNS, true);
    if (scarfPattern !== undefined) updates.push({ col: "scarf_pattern", val: scarfPattern });

    const homeShorts = validateHex("homeShortsColor", body.homeShortsColor, true);
    if (homeShorts !== undefined) updates.push({ col: "home_shorts_color", val: homeShorts });
    const homeSocks = validateHex("homeSocksColor", body.homeSocksColor, true);
    if (homeSocks !== undefined) updates.push({ col: "home_socks_color", val: homeSocks });
    const awayShorts = validateHex("awayShortsColor", body.awayShortsColor, true);
    if (awayShorts !== undefined) updates.push({ col: "away_shorts_color", val: awayShorts });
    const awaySocks = validateHex("awaySocksColor", body.awaySocksColor, true);
    if (awaySocks !== undefined) updates.push({ col: "away_socks_color", val: awaySocks });

    const badgePrimary = validateHex("badgePrimary", body.badgePrimary, true);
    if (badgePrimary !== undefined) updates.push({ col: "badge_primary_color", val: badgePrimary });
    const badgeSecondary = validateHex("badgeSecondary", body.badgeSecondary, true);
    if (badgeSecondary !== undefined) updates.push({ col: "badge_secondary_color", val: badgeSecondary });

    if (body.badgeInitials !== undefined) {
      if (body.badgeInitials === null || body.badgeInitials === "") {
        updates.push({ col: "badge_initials", val: null });
      } else if (typeof body.badgeInitials !== "string" || body.badgeInitials.length > 5) {
        throw new Error("Iniciály: max 5 znaků");
      } else {
        updates.push({ col: "badge_initials", val: body.badgeInitials.trim().toUpperCase() });
      }
    }
    if (body.badgeSymbol !== undefined) {
      if (body.badgeSymbol === null || body.badgeSymbol === "") {
        updates.push({ col: "badge_symbol", val: null });
      } else if (typeof body.badgeSymbol !== "string") {
        throw new Error("Symbol: max 4 znaky (emoji)");
      } else if (!body.badgeSymbol.startsWith("svg:") && body.badgeSymbol.length > 4) {
        throw new Error("Symbol: max 4 znaky (emoji)");
      } else {
        updates.push({ col: "badge_symbol", val: body.badgeSymbol });
      }
    }

    // sponsor field v body se ignoruje — hlavní sponzor se spravuje přes /sponzori
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }

  if (updates.length === 0) return c.json({ error: "Žádné platné změny" }, 400);

  const setClause = updates.map((u) => `${u.col} = ?`).join(", ");
  const values = updates.map((u) => u.val);
  await c.env.DB.prepare(`UPDATE teams SET ${setClause} WHERE id = ?`).bind(...values, teamId).run();

  return c.json({ ok: true, updated: updates.map((u) => u.col) });
});

// POST /api/teams/:id/club/anthem/lyrics — vygeneruje text hymny přes Gemini
// body: { mode: "auto" | "custom", hints?: string }  (hints = user's klíčová slova/fráze)
teamsRouter.post("/:id/club/anthem/lyrics", async (c) => {
  const teamId = c.req.param("id");

  // Auth + ownership check
  const authHeader = c.req.header("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return c.json({ error: "Nepřihlášen" }, 401);
  const token = authHeader.slice(7);
  const { getSession } = await import("../auth/session");
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  const team = await c.env.DB.prepare(
    `SELECT t.user_id, t.name, t.primary_color, t.secondary_color, t.badge_initials, t.badge_symbol,
            t.stadium_name, v.name as village_name, v.district
     FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?`
  ).bind(teamId).first<{
    user_id: string; name: string; primary_color: string; secondary_color: string;
    badge_initials: string | null; badge_symbol: string | null;
    stadium_name: string | null; village_name: string; district: string;
  }>();
  if (!team) return c.json({ error: "Tým nenalezen" }, 404);
  if (team.user_id !== session.userId) return c.json({ error: "Přístup odepřen" }, 403);

  const body = await c.req.json<{ mode?: "auto" | "custom"; hints?: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "anthem/lyrics invalid body", e); return { mode: "auto" as const, hints: "" }; });
  const mode = body.mode ?? "auto";
  const hints = (body.hints ?? "").trim().slice(0, 500);

  const geminiApiKey = c.env.GEMINI_API_KEY;
  if (!geminiApiKey) return c.json({ error: "Gemini API klíč nenastaven" }, 500);

  const clubInfo = [
    `Klub: ${team.name}`,
    `Vesnice: ${team.village_name}, okres ${team.district}`,
    team.stadium_name ? `Stadion: ${team.stadium_name}` : "",
    team.badge_initials ? `Iniciály/přezdívka: ${team.badge_initials}` : "",
    team.badge_symbol ? `Symbol klubu: ${team.badge_symbol}` : "",
    `Barvy: ${team.primary_color} / ${team.secondary_color}`,
  ].filter(Boolean).join("\n");

  const prompt = mode === "custom" && hints
    ? `Napiš český text klubové hymny pro amatérský vesnický fotbalový klub.

INFORMACE O KLUBU:
${clubInfo}

POVINNÁ SLOVA/FRÁZE/TÉMATA OD MANAŽERA (musí být v textu zahrnuta):
${hints}

Požadavky:
- Česky, gramaticky správně
- 2 sloky + refrén (celkem 10-16 řádků)
- Rýmuje se (AABB nebo ABAB)
- Tón: hrdý, vesnický, fotbalový, s nadsázkou
- První řádek = název hymny (bez "Titulek:" prefixu, bez uvozovek)
- Označ "[Sloka 1]", "[Refrén]", "[Sloka 2]", "[Refrén]"
- Vrať POUZE text hymny, žádné další komentáře`
    : `Napiš český text klubové hymny pro amatérský vesnický fotbalový klub.

INFORMACE O KLUBU:
${clubInfo}

Požadavky:
- Česky, gramaticky správně
- 2 sloky + refrén (celkem 10-16 řádků)
- Rýmuje se (AABB nebo ABAB)
- Tón: hrdý, vesnický, fotbalový, s humorem a nadsázkou
- Zmiň vesnici/město, barvy nebo přezdívku klubu
- První řádek = název hymny (bez "Titulek:" prefixu, bez uvozovek)
- Označ "[Sloka 1]", "[Refrén]", "[Sloka 2]", "[Refrén]"
- Vrať POUZE text hymny, žádné další komentáře`;

  const res = await geminiFetch(GEMINI_TEXT_MODEL,
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TEXT_MODEL}:generateContent?key=${geminiApiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: geminiOutputTokens(1500), temperature: 0.85, thinkingConfig: { thinkingBudget: 0 } },
      }),
    },
  );

  if (!res.ok) {
    const errBody = await res.text().catch((e) => { logger.warn({ module: "teams" }, "tělo chybové odpovědi Gemini", e); return ""; });
    logger.warn({ module: "teams" }, `Gemini API error for anthem: ${res.status} ${errBody.slice(0, 200)}`);
    return c.json({ error: "Generace hymny selhala" }, 502);
  }

  const json = await res.json() as GeminiResponse;
  const text = geminiResponseText(json, "teams");
  if (!text) return c.json({ error: "Prázdná odpověď z Gemini" }, 502);

  // První neprázdný řádek = titulek, zbytek = lyrics
  const lines = text.split("\n");
  const titleLine = lines.find((l) => l.trim().length > 0) ?? team.name;
  const title = titleLine.replace(/^#+\s*/, "").replace(/^\*+|\*+$/g, "").trim();
  const lyricsBody = text.slice(text.indexOf(titleLine) + titleLine.length).trim();

  return c.json({ title, lyrics: lyricsBody, fullText: text });
});

// Helper — auth + ownership check
async function requireTeamOwner(c: import("hono").Context<{ Bindings: Bindings }>, teamId: string) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return { error: c.json({ error: "Nepřihlášen" }, 401) };
  const token = authHeader.slice(7);
  const { getSession } = await import("../auth/session");
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return { error: c.json({ error: "Neplatná session" }, 401) };
  const team = await c.env.DB.prepare("SELECT user_id FROM teams WHERE id = ?")
    .bind(teamId).first<{ user_id: string }>();
  if (!team) return { error: c.json({ error: "Tým nenalezen" }, 404) };
  if (team.user_id !== session.userId) return { error: c.json({ error: "Přístup odepřen" }, 403) };
  return { session };
}

// POST /api/teams/:id/club/anthem/generate — vygeneruje audio přes Suno (async), ukládá do historie
// body: { title, lyrics, style }
teamsRouter.post("/:id/club/anthem/generate", async (c) => {
  const teamId = c.req.param("id");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  const attemptsRes = await c.env.DB.prepare("SELECT COALESCE(anthem_attempts_used, 0) as used FROM teams WHERE id = ?")
    .bind(teamId).first<{ used: number }>();
  const used = attemptsRes?.used ?? 0;
  if (used >= ANTHEM_MAX_ATTEMPTS) {
    return c.json({ error: `Vyčerpal jsi všechny ${ANTHEM_MAX_ATTEMPTS} pokusy generace hymny.` }, 403);
  }

  const body = await c.req.json<{ title?: string; lyrics?: string; style?: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "anthem/generate invalid body", e); return { title: "", lyrics: "", style: "" }; });
  const title = (body.title ?? "").trim();
  const lyrics = (body.lyrics ?? "").trim();
  const rawStyle = (body.style ?? "").trim();
  const style = ANTHEM_STYLE_PRESETS.has(rawStyle) ? rawStyle : ANTHEM_DEFAULT_STYLE;
  if (!title || !lyrics) return c.json({ error: "Chybí název nebo text hymny" }, 400);
  if (lyrics.length > 3000) return c.json({ error: "Text je příliš dlouhý (max 3000 znaků)" }, 400);

  const sunoApiKey = c.env.SUNO_API_KEY;
  if (!sunoApiKey) {
    return c.json({ error: "Hudební generace není aktivovaná (chybí API klíč)" }, 503);
  }

  // Bez kreditu Suno zadání odmítne. Zjistit to předem je levnější a manažer dostane
  // srozumitelnou odpověď. Když se zůstatek přečíst nedá, zkusí se zadání stejně.
  const { zbyvajiciKredit, KREDITU_ZA_NAHRAVKU } = await import("../fans/fan-chant-audio");
  const credit = await zbyvajiciKredit(sunoApiKey);
  if (credit !== null && credit < KREDITU_ZA_NAHRAVKU) {
    logger.error({ module: "teams", teamId }, `hymna: u Suna zbývá ${credit} kreditů, generace stojí ${KREDITU_ZA_NAHRAVKU}, dobij na sunoapi.org`);
    return c.json({ error: anthemRejectedMessage(null) }, 503);
  }

  const sunoRes = await fetch("https://api.sunoapi.org/api/v1/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${sunoApiKey}` },
    body: JSON.stringify({
      prompt: lyrics, style, title,
      customMode: true, instrumental: false, model: "V4",
      callBackUrl: `${c.env.API_BASE_URL ?? "https://api-test.prales.fun"}/api/teams/${teamId}/club/anthem/callback`,
    }),
  });

  if (!sunoRes.ok) {
    const errBody = await sunoRes.text().catch((e) => { logger.warn({ module: "teams" }, "tělo chybové odpovědi Suno", e); return ""; });
    logger.warn({ module: "teams", teamId }, `Suno API error: ${sunoRes.status} ${errBody.slice(0, 200)}`);
    return c.json({ error: anthemRejectedMessage(sunoRes.status) }, 502);
  }

  // Odmítnutí chodí i s HTTP 200, důvod je jen v `code` a `msg`.
  const reply = readSunoTaskReply(await sunoRes.json());
  const taskId = reply.taskId;
  if (!taskId) {
    logger.error({ module: "teams", teamId }, `Suno hymnu nepřijalo: code ${reply.code ?? "?"} ${reply.msg ?? ""}`.trim());
    return c.json({ error: anthemRejectedMessage(reply.code) }, 502);
  }

  const anthemId = crypto.randomUUID();
  await c.env.DB.prepare(
    "INSERT INTO team_anthems (id, team_id, title, lyrics, style, suno_task_id, is_selected) VALUES (?, ?, ?, ?, ?, ?, 0)"
  ).bind(anthemId, teamId, title, lyrics, style, taskId).run();
  await c.env.DB.prepare("UPDATE teams SET anthem_attempts_used = COALESCE(anthem_attempts_used, 0) + 1 WHERE id = ?")
    .bind(teamId).run();

  return c.json({ anthemId, taskId, attemptsUsed: used + 1, maxAttempts: ANTHEM_MAX_ATTEMPTS });
});

// GET /api/teams/:id/club/anthem/status — polling stavu všech pending hymen
teamsRouter.get("/:id/club/anthem/status", async (c) => {
  const teamId = c.req.param("id");

  // Pending hymny (url IS NULL, suno_task_id IS NOT NULL)
  const pending = await c.env.DB.prepare(
    "SELECT id, suno_task_id FROM team_anthems WHERE team_id = ? AND url IS NULL AND suno_task_id IS NOT NULL"
  ).bind(teamId).all<{ id: string; suno_task_id: string }>();

  if ((pending.results ?? []).length === 0) {
    return c.json({ status: "idle" });
  }

  const sunoApiKey = c.env.SUNO_API_KEY;
  if (!sunoApiKey) return c.json({ status: "pending", pendingCount: pending.results.length });

  const apiBase = c.env.API_BASE_URL || new URL(c.req.url).origin;
  const errorStatuses = ["SENSITIVE_WORD_ERROR", "CREDIT_INSUFFICIENT", "GENERATE_FAILED", "PARAM_ERROR", "CALLBACK_EXCEPTION"];
  const messages: string[] = [];

  for (const row of pending.results) {
    const sunoRes = await fetch(`https://api.sunoapi.org/api/v1/generate/record-info?taskId=${row.suno_task_id}`, {
      headers: { Authorization: `Bearer ${sunoApiKey}` },
    });
    if (!sunoRes.ok) continue;

    const statusJson = await sunoRes.json() as {
      data?: { status?: string; errorMessage?: string; response?: { sunoData?: Array<{ audioUrl?: string }> } };
    };
    const sunoStatus = statusJson.data?.status;
    const audioUrl = statusJson.data?.response?.sunoData?.[0]?.audioUrl;

    if (sunoStatus === "SUCCESS" && audioUrl) {
      try {
        const audioRes = await fetch(audioUrl);
        if (!audioRes.ok) throw new Error(`audio fetch ${audioRes.status}`);
        const audioBuffer = await audioRes.arrayBuffer();
        await c.env.SEED_DATA.put(`anthem/${row.id}.mp3`, audioBuffer, { httpMetadata: { contentType: "audio/mpeg" } });
        const streamUrl = `${apiBase}/api/teams/${teamId}/club/anthem/${row.id}/stream`;
        await c.env.DB.prepare("UPDATE team_anthems SET url = ?, suno_task_id = NULL WHERE id = ?").bind(streamUrl, row.id).run();

        // Pokud nemá žádnou selected hymnu, auto-select tuhle
        const hasSelected = await c.env.DB.prepare("SELECT id FROM team_anthems WHERE team_id = ? AND is_selected = 1 LIMIT 1")
          .bind(teamId).first();
        if (!hasSelected) {
          await c.env.DB.prepare("UPDATE team_anthems SET is_selected = 1 WHERE id = ?").bind(row.id).run();
          await c.env.DB.prepare(
            "UPDATE teams SET anthem_url = ?, anthem_title = (SELECT title FROM team_anthems WHERE id = ?), anthem_lyrics = (SELECT lyrics FROM team_anthems WHERE id = ?), anthem_style = (SELECT style FROM team_anthems WHERE id = ?) WHERE id = ?"
          ).bind(streamUrl, row.id, row.id, row.id, teamId).run();
        }
        messages.push(`SUCCESS:${row.id}`);
      } catch (e) {
        logger.warn({ module: "teams" }, "anthem R2 upload failed", e);
      }
    } else if (sunoStatus && errorStatuses.includes(sunoStatus)) {
      // Při chybě smažeme pouze row (přísná politika — pokus se NEvrací)
      await c.env.DB.prepare("DELETE FROM team_anthems WHERE id = ?").bind(row.id).run();
      const rawErr = statusJson.data?.errorMessage || sunoStatus;
      let czechMsg = rawErr;
      if (sunoStatus === "SENSITIVE_WORD_ERROR") czechMsg = "Styl obsahuje zakázané slovo (jméno interpreta).";
      else if (sunoStatus === "CREDIT_INSUFFICIENT") czechMsg = "Nedostatek kreditů u Suno AI.";
      else if (sunoStatus === "GENERATE_FAILED") czechMsg = "Suno nedokázala hudbu vygenerovat. Zkus jiný styl.";
      else if (sunoStatus === "PARAM_ERROR") czechMsg = "Chybný formát textu nebo stylu.";
      messages.push(`ERROR:${row.id}:${czechMsg}`);
      logger.warn({ module: "teams" }, `Suno anthem error: ${sunoStatus} ${rawErr}`);
    }
  }

  return c.json({ status: "polled", messages });
});

// GET /api/teams/:id/club/anthem/list — všechny hymny týmu
teamsRouter.get("/:id/club/anthem/list", async (c) => {
  const teamId = c.req.param("id");
  const rows = await c.env.DB.prepare(
    "SELECT id, title, lyrics, style, url, is_selected, created_at, suno_task_id FROM team_anthems WHERE team_id = ? ORDER BY created_at DESC"
  ).bind(teamId).all<{ id: string; title: string; lyrics: string; style: string; url: string | null; is_selected: number; created_at: string; suno_task_id: string | null }>();
  const attempts = await c.env.DB.prepare("SELECT COALESCE(anthem_attempts_used, 0) as used FROM teams WHERE id = ?")
    .bind(teamId).first<{ used: number }>();

  return c.json({
    anthems: (rows.results ?? []).map((r) => ({
      id: r.id, title: r.title, lyrics: r.lyrics, style: r.style, url: r.url,
      isSelected: r.is_selected === 1, createdAt: r.created_at,
      generating: !r.url && !!r.suno_task_id,
    })),
    attemptsUsed: attempts?.used ?? 0,
    maxAttempts: ANTHEM_MAX_ATTEMPTS,
  });
});

// POST /api/teams/:id/club/anthem/:anthemId/select — nastaví hymnu jako aktuální
teamsRouter.post("/:id/club/anthem/:anthemId/select", async (c) => {
  const teamId = c.req.param("id");
  const anthemId = c.req.param("anthemId");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  const row = await c.env.DB.prepare("SELECT id, team_id, title, lyrics, style, url FROM team_anthems WHERE id = ? AND team_id = ?")
    .bind(anthemId, teamId).first<{ id: string; team_id: string; title: string; lyrics: string; style: string; url: string | null }>();
  if (!row) return c.json({ error: "Hymna nenalezena" }, 404);
  if (!row.url) return c.json({ error: "Hymna ještě není hotová" }, 400);

  await c.env.DB.prepare("UPDATE team_anthems SET is_selected = 0 WHERE team_id = ?").bind(teamId).run();
  await c.env.DB.prepare("UPDATE team_anthems SET is_selected = 1 WHERE id = ?").bind(anthemId).run();
  await c.env.DB.prepare(
    "UPDATE teams SET anthem_url = ?, anthem_title = ?, anthem_lyrics = ?, anthem_style = ? WHERE id = ?"
  ).bind(row.url, row.title, row.lyrics, row.style, teamId).run();

  return c.json({ ok: true });
});

// DELETE /api/teams/:id/club/anthem/:anthemId — smaže hymnu z historie + R2
teamsRouter.delete("/:id/club/anthem/:anthemId", async (c) => {
  const teamId = c.req.param("id");
  const anthemId = c.req.param("anthemId");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  const row = await c.env.DB.prepare("SELECT is_selected FROM team_anthems WHERE id = ? AND team_id = ?")
    .bind(anthemId, teamId).first<{ is_selected: number }>();
  if (!row) return c.json({ error: "Hymna nenalezena" }, 404);

  await c.env.SEED_DATA.delete(`anthem/${anthemId}.mp3`).catch((e) => {
    logger.warn({ module: "teams" }, "anthem R2 delete failed", e);
  });
  await c.env.DB.prepare("DELETE FROM team_anthems WHERE id = ?").bind(anthemId).run();

  if (row.is_selected === 1) {
    // Pokud byla selected, vyber jinou nejnovější (pokud existuje) nebo clear teams
    const next = await c.env.DB.prepare(
      "SELECT id, title, lyrics, style, url FROM team_anthems WHERE team_id = ? AND url IS NOT NULL ORDER BY created_at DESC LIMIT 1"
    ).bind(teamId).first<{ id: string; title: string; lyrics: string; style: string; url: string }>();
    if (next) {
      await c.env.DB.prepare("UPDATE team_anthems SET is_selected = 1 WHERE id = ?").bind(next.id).run();
      await c.env.DB.prepare(
        "UPDATE teams SET anthem_url = ?, anthem_title = ?, anthem_lyrics = ?, anthem_style = ? WHERE id = ?"
      ).bind(next.url, next.title, next.lyrics, next.style, teamId).run();
    } else {
      await c.env.DB.prepare(
        "UPDATE teams SET anthem_url = NULL, anthem_title = NULL, anthem_lyrics = NULL, anthem_style = NULL WHERE id = ?"
      ).bind(teamId).run();
    }
  }

  return c.json({ ok: true });
});

// GET /api/teams/:id/club/anthem/:anthemId/stream — mp3 z R2
teamsRouter.get("/:id/club/anthem/:anthemId/stream", async (c) => {
  const anthemId = c.req.param("anthemId");
  const obj = await c.env.SEED_DATA.get(`anthem/${anthemId}.mp3`);
  if (!obj) return c.json({ error: "Hymna není k dispozici" }, 404);
  return new Response(obj.body, {
    headers: { "Content-Type": "audio/mpeg", "Cache-Control": "public, max-age=3600" },
  });
});

// PATCH /api/teams/:id/club/identity — manuální update identity fields
teamsRouter.patch("/:id/club/identity", async (c) => {
  const teamId = c.req.param("id");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  type IdentityBody = {
    nickname?: string | null;
    motto?: string | null;
    foundingYear?: number | null;
    foundingStory?: string | null;
    colorsMeaning?: string | null;
  };
  const body: IdentityBody = await c.req.json<IdentityBody>()
    .catch((e) => { logger.warn({ module: "teams" }, "club/identity invalid body", e); return {} as IdentityBody; });

  const updates: Array<{ col: string; val: string | number | null }> = [];

  function strOrNull(field: string, val: unknown, maxLen: number): string | null | undefined {
    if (val === undefined) return undefined;
    if (val === null || val === "") return null;
    if (typeof val !== "string") throw new Error(`Pole ${field} musí být text`);
    const trimmed = val.trim();
    if (trimmed.length > maxLen) throw new Error(`Pole ${field}: max ${maxLen} znaků`);
    return trimmed;
  }

  try {
    const nickname = strOrNull("nickname", body.nickname, 40);
    if (nickname && hasOffensiveWord(nickname)) throw new Error(OFFENSIVE_NAME_ERROR);
    if (nickname !== undefined) updates.push({ col: "team_nickname", val: nickname });
    const motto = strOrNull("motto", body.motto, 120);
    if (motto !== undefined) updates.push({ col: "club_motto", val: motto });
    const story = strOrNull("foundingStory", body.foundingStory, 2000);
    if (story !== undefined) updates.push({ col: "founding_story", val: story });
    const colors = strOrNull("colorsMeaning", body.colorsMeaning, 500);
    if (colors !== undefined) updates.push({ col: "colors_meaning", val: colors });
    if (body.foundingYear !== undefined) {
      if (body.foundingYear === null) updates.push({ col: "founding_year", val: null });
      else {
        const y = Number(body.foundingYear);
        if (!Number.isInteger(y) || y < 1800 || y > 2100) throw new Error("Rok založení musí být 1800-2100");
        updates.push({ col: "founding_year", val: y });
      }
    }
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }

  if (updates.length === 0) return c.json({ error: "Žádné změny" }, 400);
  const setClause = updates.map((u) => `${u.col} = ?`).join(", ");
  await c.env.DB.prepare(`UPDATE teams SET ${setClause} WHERE id = ?`)
    .bind(...updates.map((u) => u.val), teamId).run();

  return c.json({ ok: true, updated: updates.map((u) => u.col) });
});

// POST /api/teams/:id/club/identity/generate — AI generace textu (motto/story/colorsMeaning)
teamsRouter.post("/:id/club/identity/generate", async (c) => {
  const teamId = c.req.param("id");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  const body = await c.req.json<{ kind?: "motto" | "story" | "colors" }>()
    .catch((e) => { logger.warn({ module: "teams" }, "club/identity/generate invalid body", e); return { kind: undefined }; });
  const kind = body.kind;
  if (!kind || !["motto", "story", "colors"].includes(kind)) {
    return c.json({ error: "Neplatný typ generace" }, 400);
  }

  const team = await c.env.DB.prepare(
    `SELECT t.name, t.primary_color, t.secondary_color, t.team_nickname, t.badge_symbol, t.stadium_name, t.founding_year,
            v.name as village_name, v.district, v.region
     FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?`
  ).bind(teamId).first<{
    name: string; primary_color: string; secondary_color: string;
    team_nickname: string | null; badge_symbol: string | null;
    stadium_name: string | null; founding_year: number | null;
    village_name: string; district: string; region: string;
  }>();
  if (!team) return c.json({ error: "Tým nenalezen" }, 404);

  const geminiKey = c.env.GEMINI_API_KEY;
  if (!geminiKey) return c.json({ error: "Gemini není nastaveno" }, 500);

  const primaryName = hexToCzechColorName(team.primary_color);
  const secondaryName = hexToCzechColorName(team.secondary_color);
  const clubInfo = [
    `Klub: ${team.name}`,
    `Vesnice: ${team.village_name}, okres ${team.district}, region ${team.region}`,
    team.team_nickname ? `Přezdívka: ${team.team_nickname}` : "",
    team.badge_symbol ? `Symbol klubu: ${team.badge_symbol}` : "",
    team.stadium_name ? `Stadion: ${team.stadium_name}` : "",
    team.founding_year ? `Rok založení: ${team.founding_year}` : "",
    `Barvy: ${primaryName} a ${secondaryName}`,
  ].filter(Boolean).join("\n");

  let prompt = "";
  let maxTokens = 400;
  if (kind === "motto") {
    prompt = `Vymysli klubové motto pro amatérský vesnický fotbalový klub.

${clubInfo}

Požadavky:
- Česky, gramaticky správně
- Krátké (max 60 znaků, ideálně 3-6 slov)
- Vesnický humor, fotbalový duch, hrdost
- Lze použít slovní hříčku, rým nebo ironii
- Vrať POUZE motto, žádné uvozovky, žádné komentáře`;
    maxTokens = 100;
  } else if (kind === "story") {
    prompt = `Napiš krátký humorný příběh o založení amatérského vesnického fotbalového klubu.

${clubInfo}

Požadavky:
- Česky, gramaticky správně
- 3-5 vět
- Vesnický humor, nadsázka (např. založili v hospodě, na poli, po pohřbu)
- Zmínit vesnici, rok (pokud je zadán), charakteristické osoby
- Vrať POUZE text, žádné komentáře ani uvozovky`;
    maxTokens = 500;
  } else if (kind === "colors") {
    prompt = `Vymysli význam klubových barev pro vesnický fotbalový klub.

${clubInfo}

Požadavky:
- Česky, gramaticky správně
- 1-2 věty (max 200 znaků)
- Co barvy symbolizují — mohou být vtipné (např. "zelená jako traktor starosty", "bílá jako pěna z piva U Medvěda")
- NIKDY neuváděj hex kódy barev (jako #2D5F2D), používej jen jejich české názvy
- Vrať POUZE text, žádné komentáře ani uvozovky`;
    maxTokens = 200;
  }

  const res = await geminiFetch(GEMINI_TEXT_MODEL,
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TEXT_MODEL}:generateContent?key=${geminiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: geminiOutputTokens(maxTokens), temperature: 0.9, thinkingConfig: { thinkingBudget: 0 } },
      }),
    },
  );
  if (!res.ok) {
    const errBody = await res.text().catch((e) => { logger.warn({ module: "teams" }, "tělo chybové odpovědi Gemini", e); return ""; });
    logger.warn({ module: "teams" }, `Gemini identity error: ${res.status} ${errBody.slice(0, 200)}`);
    return c.json({ error: "Generace selhala" }, 502);
  }
  const json = await res.json() as GeminiResponse;
  const text = geminiResponseText(json, "teams");
  if (!text) return c.json({ error: "Prázdná odpověď" }, 502);

  return c.json({ text });
});

// PATCH /api/teams/:id/club/stadium — update stadion metadata (jméno, přezdívka, rok, specialita, tribuny)
teamsRouter.patch("/:id/club/stadium", async (c) => {
  const teamId = c.req.param("id");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  type StadiumBody = {
    stadiumName?: string | null;
    nickname?: string | null;
    builtYear?: number | null;
    specialita?: string | null;
    tribunaNorth?: string | null;
    tribunaSouth?: string | null;
  };
  const body: StadiumBody = await c.req.json<StadiumBody>()
    .catch((e) => { logger.warn({ module: "teams" }, "club/stadium invalid body", e); return {} as StadiumBody; });

  const updates: Array<{ col: string; val: string | number | null }> = [];

  function strOrNull(field: string, val: unknown, maxLen: number): string | null | undefined {
    if (val === undefined) return undefined;
    if (val === null || val === "") return null;
    if (typeof val !== "string") throw new Error(`Pole ${field} musí být text`);
    const trimmed = val.trim();
    if (trimmed.length > maxLen) throw new Error(`Pole ${field}: max ${maxLen} znaků`);
    return trimmed;
  }

  try {
    const name = strOrNull("stadiumName", body.stadiumName, 60);
    if (name !== undefined) {
      const namingSponsor = await c.env.DB.prepare(
        "SELECT sponsor_name FROM sponsor_contracts WHERE team_id = ? AND status = 'active' AND category = 'stadium' LIMIT 1"
      ).bind(teamId).first<{ sponsor_name: string }>();
      if (namingSponsor) {
        return c.json({ error: `Název stadionu nemůžeš měnit, určuje ho sponzor "${namingSponsor.sponsor_name}".` }, 403);
      }
      updates.push({ col: "stadium_name", val: name });
    }
    const nick = strOrNull("nickname", body.nickname, 40);
    if (nick !== undefined) updates.push({ col: "stadium_nickname", val: nick });
    const specialita = strOrNull("specialita", body.specialita, 80);
    if (specialita !== undefined) updates.push({ col: "stadium_specialita", val: specialita });
    const tn = strOrNull("tribunaNorth", body.tribunaNorth, 40);
    if (tn !== undefined) updates.push({ col: "stadium_tribuna_north", val: tn });
    const ts = strOrNull("tribunaSouth", body.tribunaSouth, 40);
    if (ts !== undefined) updates.push({ col: "stadium_tribuna_south", val: ts });
    if (body.builtYear !== undefined) {
      if (body.builtYear === null) updates.push({ col: "stadium_built_year", val: null });
      else {
        const y = Number(body.builtYear);
        if (!Number.isInteger(y) || y < 1800 || y > 2100) throw new Error("Rok výstavby musí být 1800-2100");
        updates.push({ col: "stadium_built_year", val: y });
      }
    }
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }

  if (updates.length === 0) return c.json({ error: "Žádné změny" }, 400);
  const setClause = updates.map((u) => `${u.col} = ?`).join(", ");
  await c.env.DB.prepare(`UPDATE teams SET ${setClause} WHERE id = ?`)
    .bind(...updates.map((u) => u.val), teamId).run();

  return c.json({ ok: true, updated: updates.map((u) => u.col) });
});

// ═══════════════════════════════════════════════════════════════════
// MASKOT — historie (max 3), Replicate Flux pro image gen
// ═══════════════════════════════════════════════════════════════════
const MASCOT_MAX_ATTEMPTS = 3;
const VALID_ANIMALS = new Set([
  "bear", "lion", "eagle", "wolf", "boar", "deer", "horse",
  "rooster", "dog", "cow", "bull", "fox", "dragon", "pirate",
  "jester", "human", "pepper", "tree",
]);
const VALID_MASCOT_STYLES = new Set([
  "cartoon", "sports_mascot", "retro_80s", "watercolor", "minimalist",
]);

function hexToCzechColorName(hex: string): string {
  const c = hex.replace("#", "");
  const r = parseInt(c.substring(0, 2), 16);
  const g = parseInt(c.substring(2, 4), 16);
  const b = parseInt(c.substring(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  const lum = (r + g + b) / 3;
  if (chroma < 25) {
    if (lum > 220) return "bílá";
    if (lum > 170) return "světle šedá";
    if (lum > 80) return "šedá";
    if (lum > 40) return "tmavě šedá";
    return "černá";
  }
  const shade = lum > 180 ? "světle " : lum < 70 ? "tmavě " : "";
  if (r > 200 && g > 200 && b < 100) return "žlutá";
  if (r > 200 && g > 150 && g < 200 && b < 100) return "oranžová";
  if (r > g && r > b) return `${shade}červená`;
  if (g > r && g > b) return `${shade}zelená`;
  if (b > r && b > g) return `${shade}modrá`;
  if (r === g && r > b) return `${shade}žlutá`;
  if (r === b && r > g) return `${shade}fialová`;
  if (g === b && g > r) return `${shade}tyrkysová`;
  return `${shade}barva`;
}

function hexToColorName(hex: string): string {
  const c = hex.replace("#", "");
  const r = parseInt(c.substring(0, 2), 16);
  const g = parseInt(c.substring(2, 4), 16);
  const b = parseInt(c.substring(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  const lum = (r + g + b) / 3;
  if (chroma < 25) {
    if (lum > 220) return "pure white";
    if (lum > 170) return "light gray";
    if (lum > 80) return "gray";
    if (lum > 40) return "dark gray";
    return "black";
  }
  const lightBucket = lum > 180 ? "light " : lum < 70 ? "dark " : "";
  if (r > 200 && g > 200 && b < 100) return "bright yellow";
  if (r > 200 && g > 150 && g < 200 && b < 100) return "orange";
  if (r > g && r > b) return `${lightBucket}red`;
  if (g > r && g > b) return `${lightBucket}green`;
  if (b > r && b > g) return `${lightBucket}blue`;
  if (r === g && r > b) return `${lightBucket}yellow`;
  if (r === b && r > g) return `${lightBucket}purple`;
  if (g === b && g > r) return `${lightBucket}cyan`;
  return `${lightBucket}colored`;
}

const JERSEY_PATTERN_DESC: Record<string, string> = {
  solid: "solid color",
  stripes: "vertical striped",
  hoops: "horizontal striped",
  halves: "two-colored half-split",
  sash: "sash design",
  sleeves: "contrast sleeves",
  chest_band: "chest band",
  pinstripes: "thin pinstriped",
  quarters: "quartered color-blocked",
  gradient: "gradient",
};

function mascotPromptFor(animal: string, style: string, _name: string, jersey: { primary: string; secondary: string; pattern: string }): string {
  const animalDesc: Record<string, string> = {
    bear: "friendly brown bear",
    lion: "majestic lion",
    eagle: "fierce eagle",
    wolf: "cool gray wolf",
    boar: "strong wild boar",
    deer: "noble deer with antlers",
    horse: "galloping horse",
    rooster: "proud rooster",
    dog: "loyal dog",
    cow: "happy cartoon cow",
    bull: "strong bull",
    fox: "clever red fox",
    dragon: "friendly green dragon",
    pirate: "pirate character with eyepatch",
    jester: "colorful jester character",
    human: "cheerful human mascot character",
    pepper: "anthropomorphic red chili pepper with face",
    tree: "anthropomorphic oak tree with face",
  };
  const styleDesc: Record<string, string> = {
    cartoon: "Disney Pixar 3D cartoon style, cute round proportions, big expressive eyes, soft lighting",
    sports_mascot: "NBA style sports mascot, bold confident pose, vibrant colors, dynamic action",
    retro_80s: "vintage 1980s sports logo style, simple bold lines, limited palette, flat design",
    watercolor: "soft watercolor painting, loose brush strokes, artistic, pastel colors",
    minimalist: "minimalist flat vector illustration, simple geometric shapes, thick outlines, 2-3 colors",
  };
  const base = animalDesc[animal] ?? animal;
  const styleStr = styleDesc[style] ?? style;
  const primaryName = hexToColorName(jersey.primary);
  const secondaryName = hexToColorName(jersey.secondary);
  const patternDesc = JERSEY_PATTERN_DESC[jersey.pattern] ?? "solid color";
  return `${base} as football team mascot, wearing a ${patternDesc} football jersey in ${primaryName} and ${secondaryName} colors with matching shorts, no text or numbers on the jersey, holding a soccer ball, ${styleStr}, centered composition, full body shot, clean white background`;
}

// POST /api/teams/:id/club/mascot/generate
teamsRouter.post("/:id/club/mascot/generate", async (c) => {
  const teamId = c.req.param("id");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  const attemptsRes = await c.env.DB.prepare("SELECT COALESCE(mascot_attempts_used, 0) as used FROM teams WHERE id = ?")
    .bind(teamId).first<{ used: number }>();
  const used = attemptsRes?.used ?? 0;
  if (used >= MASCOT_MAX_ATTEMPTS) {
    return c.json({ error: `Vyčerpal jsi všechny ${MASCOT_MAX_ATTEMPTS} pokusy generace maskota.` }, 403);
  }

  const body = await c.req.json<{ name?: string; animal?: string; style?: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "mascot/generate invalid body", e); return { name: "", animal: "", style: "" }; });
  const name = (body.name ?? "").trim().slice(0, 50);
  const animal = (body.animal ?? "").trim();
  const style = (body.style ?? "").trim();
  if (!name) return c.json({ error: "Chybí jméno maskota" }, 400);
  if (!VALID_ANIMALS.has(animal)) return c.json({ error: "Neplatný typ bytosti" }, 400);
  if (!VALID_MASCOT_STYLES.has(style)) return c.json({ error: "Neplatný styl" }, 400);

  const token = c.env.REPLICATE_API_TOKEN;
  if (!token) return c.json({ error: "Image generace není aktivovaná (chybí API token)" }, 503);

  // Získat team colors + jersey pattern pro prompt
  const team = await c.env.DB.prepare("SELECT primary_color, secondary_color, jersey_pattern FROM teams WHERE id = ?")
    .bind(teamId).first<{ primary_color: string; secondary_color: string; jersey_pattern: string | null }>();
  const prompt = mascotPromptFor(animal, style, name, {
    primary: team?.primary_color ?? "#2D5F2D",
    secondary: team?.secondary_color ?? "#FFFFFF",
    pattern: team?.jersey_pattern ?? "solid",
  });
  logger.warn({ module: "teams" }, `Mascot prompt: ${prompt}`);

  // Volání Replicate (Flux Schnell - rychlý)
  const replicateRes = await fetch("https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      Prefer: "wait",
    },
    body: JSON.stringify({
      input: {
        prompt,
        num_outputs: 1,
        aspect_ratio: "1:1",
        output_format: "png",
        output_quality: 90,
        num_inference_steps: 4,
      },
    }),
  });

  if (!replicateRes.ok) {
    const errBody = await replicateRes.text().catch((e) => { logger.warn({ module: "teams" }, "tělo chybové odpovědi Replicate", e); return ""; });
    logger.warn({ module: "teams" }, `Replicate error: ${replicateRes.status} ${errBody.slice(0, 300)}`);
    if (replicateRes.status === 402 || errBody.toLowerCase().includes("insufficient credit")) {
      return c.json({ error: "Replicate účet nemá kredity. Kontaktuj administrátora aby dokoupil kredity na https://replicate.com/account/billing." }, 402);
    }
    if (replicateRes.status === 401) {
      return c.json({ error: "Replicate API token je neplatný. Kontaktuj administrátora." }, 502);
    }
    if (replicateRes.status === 429) {
      return c.json({ error: "Replicate rate limit, zkus za chvíli znovu." }, 429);
    }
    return c.json({ error: `Generace obrázku selhala (Replicate ${replicateRes.status})` }, 502);
  }

  const predictionJson = await replicateRes.json() as { output?: string | string[]; status?: string; error?: string };
  if (predictionJson.status === "failed" || predictionJson.error) {
    logger.warn({ module: "teams" }, `Replicate prediction failed: ${predictionJson.error}`);
    return c.json({ error: "Generace obrázku selhala" }, 502);
  }
  const imageUrl = Array.isArray(predictionJson.output) ? predictionJson.output[0] : predictionJson.output;
  if (!imageUrl) return c.json({ error: "Replicate nevrátilo obrázek" }, 502);

  // Stáhnout a uložit do R2
  const imgRes = await fetch(imageUrl);
  if (!imgRes.ok) return c.json({ error: "Nepodařilo se stáhnout obrázek" }, 502);
  const imgBuffer = await imgRes.arrayBuffer();
  const mascotId = crypto.randomUUID();
  await c.env.SEED_DATA.put(`mascot/${mascotId}.png`, imgBuffer, { httpMetadata: { contentType: "image/png" } });
  const apiBase = c.env.API_BASE_URL || new URL(c.req.url).origin;
  const publicUrl = `${apiBase}/api/teams/${teamId}/club/mascot/${mascotId}/image`;

  await c.env.DB.prepare(
    "INSERT INTO team_mascots (id, team_id, name, animal, style, image_url, is_selected) VALUES (?, ?, ?, ?, ?, ?, 0)"
  ).bind(mascotId, teamId, name, animal, style, publicUrl).run();
  await c.env.DB.prepare("UPDATE teams SET mascot_attempts_used = COALESCE(mascot_attempts_used, 0) + 1 WHERE id = ?")
    .bind(teamId).run();

  // Auto-select pokud je to první
  const hasSelected = await c.env.DB.prepare("SELECT id FROM team_mascots WHERE team_id = ? AND is_selected = 1 LIMIT 1")
    .bind(teamId).first();
  if (!hasSelected) {
    await c.env.DB.prepare("UPDATE team_mascots SET is_selected = 1 WHERE id = ?").bind(mascotId).run();
  }

  return c.json({ mascotId, url: publicUrl, attemptsUsed: used + 1, maxAttempts: MASCOT_MAX_ATTEMPTS });
});

// POST /api/teams/:id/club/mascot/:mascotId/story — AI příběh maskota
teamsRouter.post("/:id/club/mascot/:mascotId/story", async (c) => {
  const teamId = c.req.param("id");
  const mascotId = c.req.param("mascotId");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  const row = await c.env.DB.prepare("SELECT id, name, animal, style FROM team_mascots WHERE id = ? AND team_id = ?")
    .bind(mascotId, teamId).first<{ id: string; name: string; animal: string; style: string }>();
  if (!row) return c.json({ error: "Maskot nenalezen" }, 404);

  const team = await c.env.DB.prepare(
    `SELECT t.name, v.name as village_name, v.district FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?`
  ).bind(teamId).first<{ name: string; village_name: string; district: string }>();

  const geminiKey = c.env.GEMINI_API_KEY;
  if (!geminiKey) return c.json({ error: "Gemini není nastaveno" }, 500);

  const prompt = `Napiš krátký humorný příběh (2-3 věty, česky) o maskotu fotbalového klubu ${team?.name}.

Maskot se jmenuje "${row.name}" a je to ${row.animal}.
Klub je z vesnice ${team?.village_name} (okres ${team?.district}).

Požadavky:
- Česky, přirozeně
- 2-3 věty max
- Vesnický humor, nadsázka
- Zmínit vesnici nebo okres
- Vrať POUZE text, žádné další komentáře`;

  const geminiRes = await geminiFetch(GEMINI_TEXT_MODEL,
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TEXT_MODEL}:generateContent?key=${geminiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: geminiOutputTokens(400), temperature: 0.9, thinkingConfig: { thinkingBudget: 0 } },
      }),
    },
  );
  if (!geminiRes.ok) return c.json({ error: "Příběh se nepovedlo vygenerovat" }, 502);
  const json = await geminiRes.json() as GeminiResponse;
  const story = geminiResponseText(json, "teams");
  if (!story) return c.json({ error: "Prázdná odpověď" }, 502);

  await c.env.DB.prepare("UPDATE team_mascots SET story = ? WHERE id = ?").bind(story, mascotId).run();
  return c.json({ story });
});

// GET /api/teams/:id/club/mascot/list
teamsRouter.get("/:id/club/mascot/list", async (c) => {
  const teamId = c.req.param("id");
  const rows = await c.env.DB.prepare(
    "SELECT id, name, animal, style, story, image_url, is_selected, created_at FROM team_mascots WHERE team_id = ? ORDER BY created_at DESC"
  ).bind(teamId).all<{ id: string; name: string; animal: string; style: string; story: string | null; image_url: string | null; is_selected: number; created_at: string }>();

  const attempts = await c.env.DB.prepare("SELECT COALESCE(mascot_attempts_used, 0) as used FROM teams WHERE id = ?")
    .bind(teamId).first<{ used: number }>();

  return c.json({
    mascots: (rows.results ?? []).map((r) => ({
      id: r.id, name: r.name, animal: r.animal, style: r.style,
      story: r.story, imageUrl: r.image_url, isSelected: r.is_selected === 1,
      createdAt: r.created_at,
    })),
    attemptsUsed: attempts?.used ?? 0,
    maxAttempts: MASCOT_MAX_ATTEMPTS,
  });
});

// POST /api/teams/:id/club/mascot/:mascotId/select
teamsRouter.post("/:id/club/mascot/:mascotId/select", async (c) => {
  const teamId = c.req.param("id");
  const mascotId = c.req.param("mascotId");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  const row = await c.env.DB.prepare("SELECT id FROM team_mascots WHERE id = ? AND team_id = ?")
    .bind(mascotId, teamId).first();
  if (!row) return c.json({ error: "Maskot nenalezen" }, 404);

  await c.env.DB.prepare("UPDATE team_mascots SET is_selected = 0 WHERE team_id = ?").bind(teamId).run();
  await c.env.DB.prepare("UPDATE team_mascots SET is_selected = 1 WHERE id = ?").bind(mascotId).run();
  return c.json({ ok: true });
});

// DELETE /api/teams/:id/club/mascot/:mascotId
teamsRouter.delete("/:id/club/mascot/:mascotId", async (c) => {
  const teamId = c.req.param("id");
  const mascotId = c.req.param("mascotId");
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;

  const row = await c.env.DB.prepare("SELECT is_selected FROM team_mascots WHERE id = ? AND team_id = ?")
    .bind(mascotId, teamId).first<{ is_selected: number }>();
  if (!row) return c.json({ error: "Maskot nenalezen" }, 404);

  await c.env.SEED_DATA.delete(`mascot/${mascotId}.png`).catch((e) => {
    logger.warn({ module: "teams" }, "mascot R2 delete failed", e);
  });
  await c.env.DB.prepare("DELETE FROM team_mascots WHERE id = ?").bind(mascotId).run();

  if (row.is_selected === 1) {
    const next = await c.env.DB.prepare(
      "SELECT id FROM team_mascots WHERE team_id = ? ORDER BY created_at DESC LIMIT 1"
    ).bind(teamId).first<{ id: string }>();
    if (next) {
      await c.env.DB.prepare("UPDATE team_mascots SET is_selected = 1 WHERE id = ?").bind(next.id).run();
    }
  }
  return c.json({ ok: true });
});

// GET /api/teams/:id/club/mascot/:mascotId/image — obrázek z R2
teamsRouter.get("/:id/club/mascot/:mascotId/image", async (c) => {
  const mascotId = c.req.param("mascotId");
  const obj = await c.env.SEED_DATA.get(`mascot/${mascotId}.png`);
  if (!obj) return c.json({ error: "Obrázek není k dispozici" }, 404);
  return new Response(obj.body, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
  });
});

// GET /api/teams/:id/players/:playerId/career-stats — kariérní statistiky hráče
teamsRouter.get("/:id/players/:playerId/career-stats", async (c) => {
  const playerId = c.req.param("playerId");

  const result = await c.env.DB.prepare(
    `SELECT ps.*, s.number as season_number,
       t.name as team_name, t.primary_color as team_color, t.secondary_color as team_secondary,
       t.badge_pattern as team_badge, t.id as stats_team_id,
       l.name as league_name
     FROM player_stats ps
     JOIN seasons s ON ps.season_id = s.id
     JOIN teams t ON ps.team_id = t.id
     LEFT JOIN leagues l ON l.season_id = ps.season_id AND t.league_id = l.id
     WHERE ps.player_id = ?
     ORDER BY s.number`
  ).bind(playerId).all().catch((e) => { logger.warn({ module: "teams" }, "query player data", e); return { results: [] }; });

  const seasons = result.results.map((row) => ({
    season: row.season_number,
    teamId: row.stats_team_id,
    teamName: row.team_name,
    teamColor: row.team_color || "#2D5F2D",
    teamSecondary: row.team_secondary || "#FFFFFF",
    teamBadge: row.team_badge || "shield",
    leagueName: row.league_name ?? null,
    appearances: row.appearances,
    goals: row.goals,
    assists: row.assists,
    yellowCards: row.yellow_cards,
    redCards: row.red_cards,
    avgRating: row.avg_rating,
    cleanSheets: row.clean_sheets,
    minutesPlayed: row.minutes_played,
  }));

  // Career totals
  const totals = {
    appearances: seasons.reduce((s, r) => s + (r.appearances as number), 0),
    goals: seasons.reduce((s, r) => s + (r.goals as number), 0),
    assists: seasons.reduce((s, r) => s + (r.assists as number), 0),
    yellowCards: seasons.reduce((s, r) => s + (r.yellowCards as number), 0),
    redCards: seasons.reduce((s, r) => s + (r.redCards as number), 0),
  };

  // Halový turnaj stojí vedle ligy, do kariérních součtů se nepočítá.
  const { playerCarps } = await import("../golden-carp/stats");
  const carps = await playerCarps(c.env.DB, playerId).catch((e) => { logger.warn({ module: "teams" }, "statistiky z halového turnaje", e); return []; });

  // Starty za výběr veteránů taky ne, patří lize, ne klubu.
  const { playerVeteranSeasons } = await import("../veterans/view");
  const veterans = await playerVeteranSeasons(c.env.DB, playerId).catch((e) => { logger.warn({ module: "teams" }, "starty za výběr veteránů", e); return []; });

  return c.json({ seasons, totals, carps, veterans });
});

// GET /api/teams/:id/players/:playerId/attendance — docházka hráče
//   - tréninky: kumulativní X/Y + procento (nemáme per-day historii)
//   - zápasy: seznam zameškaných v aktuální sezóně s důvodem + SMS
teamsRouter.get("/:id/players/:playerId/attendance", async (c) => {
  const teamId = c.req.param("id");
  const playerId = c.req.param("playerId");

  // Získat jméno hráče (pro fuzzy match v matches.absences[].name)
  const player = await c.env.DB.prepare(
    "SELECT first_name, last_name FROM players WHERE id = ? AND team_id = ?"
  ).bind(playerId, teamId).first<{ first_name: string; last_name: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "fetch player for attendance", e); return null; });
  if (!player) return c.json({ error: "Player not found in this team" }, 404);
  const fullName = `${player.first_name} ${player.last_name}`;

  // Aktivní sezóna
  const season = await c.env.DB.prepare(
    "SELECT id FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1"
  ).first<{ id: string }>().catch((e) => { logger.warn({ module: "teams" }, "fetch active season for player attendance", e); return null; });

  // Training attendance z teams.training_attendance
  const teamRow = await c.env.DB.prepare("SELECT training_attendance FROM teams WHERE id = ?")
    .bind(teamId).first<{ training_attendance: string | null }>().catch((e) => { logger.warn({ module: "teams" }, "fetch team training_attendance for player", e); return null; });
  let trainingAttended = 0;
  let trainingTotal = 0;
  try {
    const att = JSON.parse(teamRow?.training_attendance ?? "{}") as Record<string, { attended: number; total: number }>;
    if (att[playerId]) {
      trainingAttended = att[playerId].attended ?? 0;
      trainingTotal = att[playerId].total ?? 0;
    }
  } catch (e) { logger.warn({ module: "teams" }, "parse training_attendance for player", e); }
  const trainingPct = trainingTotal > 0 ? Math.round((trainingAttended / trainingTotal) * 100) : 0;

  // Zápasy aktuální sezóny pro tým
  let matches: Array<{
    matchId: string; date: string | null; round: number | null;
    opponent: string; opponentId: string; isHome: boolean;
    homeScore: number | null; awayScore: number | null;
    status: "played" | "missed";
    reason: string | null; smsText: string | null;
  }> = [];
  if (season) {
    const matchRows = await c.env.DB.prepare(
      `SELECT m.id, m.home_team_id, m.away_team_id, m.home_score, m.away_score,
              m.simulated_at, m.round, m.absences,
              m.home_lineup_data, m.away_lineup_data,
              ht.name as home_name, at.name as away_name
       FROM matches m
       JOIN leagues l ON m.league_id = l.id
       LEFT JOIN teams ht ON m.home_team_id = ht.id
       LEFT JOIN teams at ON m.away_team_id = at.id
       WHERE (m.home_team_id = ? OR m.away_team_id = ?)
         AND m.status = 'simulated'
         AND l.season_id = ?
       ORDER BY m.simulated_at DESC`
    ).bind(teamId, teamId, season.id).all<Record<string, unknown>>()
      .catch((e) => { logger.warn({ module: "teams" }, "fetch matches for attendance", e); return { results: [] }; });

    // Které zápasy hráč skutečně hrál (z match_player_stats)
    const playedRes = await c.env.DB.prepare(
      `SELECT mps.match_id FROM match_player_stats mps
       JOIN matches m ON mps.match_id = m.id
       JOIN leagues l ON m.league_id = l.id
       WHERE mps.player_id = ? AND mps.team_id = ? AND l.season_id = ?`
    ).bind(playerId, teamId, season.id).all<{ match_id: string }>()
      .catch((e) => { logger.warn({ module: "teams" }, "fetch played matches", e); return { results: [] }; });
    const playedSet = new Set(playedRes.results.map((r) => r.match_id));

    matches = matchRows.results.map((row) => {
      const isHome = row.home_team_id === teamId;
      const opponentId = isHome ? (row.away_team_id as string) : (row.home_team_id as string);
      const opponent = isHome ? (row.away_name as string) : (row.home_name as string);
      const matchId = row.id as string;
      const played = playedSet.has(matchId);
      let reason: string | null = null;
      let smsText: string | null = null;
      if (!played) {
        // 1) Najít v matches.absences (omluva s důvodem + SMS)
        let absenceFound: { name: string; reason: string; smsText?: string; teamId?: string } | undefined;
        try {
          const absences = JSON.parse((row.absences as string) ?? "[]") as Array<{ name: string; reason: string; smsText?: string; teamId?: string }>;
          const ours = absences.filter((a) => !a.teamId || a.teamId === teamId);
          absenceFound = ours.find((a) => a.name === fullName);
        } catch (e) { logger.warn({ module: "teams" }, "parse absences", e); }

        if (absenceFound) {
          reason = absenceFound.reason;
          smsText = absenceFound.smsText ?? null;
        } else {
          // 2) Zkontrolovat lineup_data — byl v nominaci, ale nezasáhl?
          const lineupRaw = (isHome ? row.home_lineup_data : row.away_lineup_data) as string | null;
          let inLineup = false;
          try {
            const lineup = JSON.parse(lineupRaw ?? "null") as { starters?: Array<{ id: string }>; subs?: Array<{ id: string }> } | null;
            if (lineup) {
              const ids = [...(lineup.starters ?? []), ...(lineup.subs ?? [])].map((p) => p.id);
              inLineup = ids.includes(playerId);
            }
          } catch (e) { logger.warn({ module: "teams" }, "parse lineup_data for attendance", e); }
          reason = inLineup ? "Na lavičce" : "Nenominován";
        }
      }
      return {
        matchId,
        date: (row.simulated_at as string) ?? null,
        round: (row.round as number) ?? null,
        opponent,
        opponentId,
        isHome,
        homeScore: (row.home_score as number) ?? null,
        awayScore: (row.away_score as number) ?? null,
        status: played ? "played" as const : "missed" as const,
        reason,
        smsText,
      };
    });
  }

  const matchesPlayed = matches.filter((m) => m.status === "played").length;
  const matchesAvailable = matches.length;
  const matchesMissed = matches.filter((m) => m.status === "missed");

  return c.json({
    training: { attended: trainingAttended, total: trainingTotal, pct: trainingPct },
    matches: {
      available: matchesAvailable,
      played: matchesPlayed,
      missedCount: matchesMissed.length,
      missed: matchesMissed.map((m) => ({
        matchId: m.matchId, date: m.date, round: m.round,
        opponent: m.opponent, opponentId: m.opponentId, isHome: m.isHome,
        homeScore: m.homeScore, awayScore: m.awayScore,
        reason: m.reason, smsText: m.smsText,
      })),
      all: matches.map((m) => ({
        matchId: m.matchId, date: m.date, round: m.round,
        opponent: m.opponent, opponentId: m.opponentId,
        status: m.status, reason: m.reason,
      })),
    },
  });
});

// GET /api/teams/:id/attendance — týmový přehled docházky všech aktivních hráčů
teamsRouter.get("/:id/attendance", async (c) => {
  const teamId = c.req.param("id");

  const season = await c.env.DB.prepare(
    "SELECT id FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1"
  ).first<{ id: string }>().catch((e) => { logger.warn({ module: "teams" }, "fetch active season for team attendance", e); return null; });

  // Aktivní hráči
  const playersRes = await c.env.DB.prepare(
    "SELECT id, first_name, last_name, position FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active')"
  ).bind(teamId).all<{ id: string; first_name: string; last_name: string; position: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "fetch players for attendance", e); return { results: [] }; });

  // Training attendance
  const teamRow = await c.env.DB.prepare("SELECT training_attendance FROM teams WHERE id = ?")
    .bind(teamId).first<{ training_attendance: string | null }>().catch((e) => { logger.warn({ module: "teams" }, "fetch team training_attendance", e); return null; });
  let attMap: Record<string, { attended: number; total: number }> = {};
  try { attMap = JSON.parse(teamRow?.training_attendance ?? "{}"); } catch (e) { logger.warn({ module: "teams" }, "parse team training_attendance", e); }

  // Zápasy a absences pro celou sezónu
  let matchPlayedCounts: Record<string, number> = {};
  let matchAbsenceBreakdown: Record<string, { injury: number; suspension: number; excuse: number; bench: number; notNominated: number }> = {};
  let matchesAvailable = 0;
  if (season) {
    const matchRows = await c.env.DB.prepare(
      `SELECT m.id, m.home_team_id, m.away_team_id, m.absences,
              m.home_lineup_data, m.away_lineup_data
       FROM matches m
       JOIN leagues l ON m.league_id = l.id
       WHERE (m.home_team_id = ? OR m.away_team_id = ?)
         AND m.status = 'simulated' AND l.season_id = ?`
    ).bind(teamId, teamId, season.id).all<{ id: string; home_team_id: string; away_team_id: string; absences: string | null; home_lineup_data: string | null; away_lineup_data: string | null }>()
      .catch((e) => { logger.warn({ module: "teams" }, "fetch matches for team attendance", e); return { results: [] }; });
    matchesAvailable = matchRows.results.length;

    const matchIds = matchRows.results.map((r) => r.id);
    const playedByMatch: Record<string, Set<string>> = {};
    if (matchIds.length > 0) {
      const placeholders = matchIds.map(() => "?").join(",");
      const playedRes = await c.env.DB.prepare(
        `SELECT player_id, match_id FROM match_player_stats
         WHERE team_id = ? AND match_id IN (${placeholders})`
      ).bind(teamId, ...matchIds).all<{ player_id: string; match_id: string }>()
        .catch((e) => { logger.warn({ module: "teams" }, "fetch played matches for team attendance", e); return { results: [] }; });
      for (const r of playedRes.results) {
        matchPlayedCounts[r.player_id] = (matchPlayedCounts[r.player_id] ?? 0) + 1;
        if (!playedByMatch[r.match_id]) playedByMatch[r.match_id] = new Set();
        playedByMatch[r.match_id].add(r.player_id);
      }
    }

    const nameToId: Record<string, string> = {};
    for (const p of playersRes.results) nameToId[`${p.first_name} ${p.last_name}`] = p.id;
    for (const p of playersRes.results) matchAbsenceBreakdown[p.id] = { injury: 0, suspension: 0, excuse: 0, bench: 0, notNominated: 0 };

    for (const m of matchRows.results) {
      const isHome = m.home_team_id === teamId;
      const lineupRaw = isHome ? m.home_lineup_data : m.away_lineup_data;
      let lineupIds: Set<string> = new Set();
      try {
        const lineup = JSON.parse(lineupRaw ?? "null") as { starters?: Array<{ id: string }>; subs?: Array<{ id: string }> } | null;
        if (lineup) {
          for (const p of [...(lineup.starters ?? []), ...(lineup.subs ?? [])]) lineupIds.add(p.id);
        }
      } catch (e) { logger.warn({ module: "teams" }, "parse lineup in team attendance", e); }

      // Absences (omluvy)
      const absentIds = new Set<string>();
      try {
        const absences = JSON.parse(m.absences ?? "[]") as Array<{ name: string; reason: string; teamId?: string }>;
        const ours = absences.filter((a) => !a.teamId || a.teamId === teamId);
        for (const a of ours) {
          const pid = nameToId[a.name];
          if (!pid) continue;
          absentIds.add(pid);
          if (a.reason === "Zranění") matchAbsenceBreakdown[pid].injury++;
          else if (a.reason === "Stopka za karty") matchAbsenceBreakdown[pid].suspension++;
          else matchAbsenceBreakdown[pid].excuse++;
        }
      } catch (e) { logger.warn({ module: "teams" }, "parse absences in team attendance", e); }

      // Pro každého hráče který nehrál tento zápas a není v absences:
      //   - byl v lineup → bench (nedostal šanci)
      //   - nebyl v lineup → notNominated (trenér ho nepostavil)
      const playedThisMatch = playedByMatch[m.id] ?? new Set();
      for (const p of playersRes.results) {
        if (playedThisMatch.has(p.id)) continue;
        if (absentIds.has(p.id)) continue;
        if (lineupIds.has(p.id)) matchAbsenceBreakdown[p.id].bench++;
        else matchAbsenceBreakdown[p.id].notNominated++;
      }
    }
  }

  const players = playersRes.results.map((p) => {
    const att = attMap[p.id] ?? { attended: 0, total: 0 };
    const trainingPct = att.total > 0 ? Math.round((att.attended / att.total) * 100) : 0;
    const matchesPlayed = matchPlayedCounts[p.id] ?? 0;
    const breakdown = matchAbsenceBreakdown[p.id] ?? { injury: 0, suspension: 0, excuse: 0, bench: 0, notNominated: 0 };
    return {
      playerId: p.id,
      firstName: p.first_name,
      lastName: p.last_name,
      position: p.position,
      trainingAttended: att.attended,
      trainingTotal: att.total,
      trainingPct,
      matchesAvailable,
      matchesPlayed,
      matchesMissed: matchesAvailable - matchesPlayed,
      breakdown,
    };
  });

  return c.json({ players, matchesAvailable });
});

// GET /api/teams/:id/pub-sessions — historie hospodských session
teamsRouter.get("/:id/pub-sessions", async (c) => {
  const teamId = c.req.param("id");
  const limit = Math.min(Number(c.req.query("limit") ?? 20), 60);

  const rows = await c.env.DB.prepare(
    `SELECT id, game_date, attendees, incidents, daily_special, created_at FROM pub_sessions
     WHERE team_id = ? ORDER BY game_date DESC, created_at DESC LIMIT ?`,
  ).bind(teamId, limit).all<{ id: number; game_date: string; attendees: string; incidents: string; daily_special: string | null; created_at: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "load pub sessions history", e); return { results: [] }; });

  const sessions = rows.results.map((s) => {
    let attendees: Array<Record<string, unknown>> = [];
    let incidents: unknown[] = [];
    try { attendees = JSON.parse(s.attendees); } catch (e) { logger.warn({ module: "teams" }, "parse pub attendees", e); }
    try { incidents = JSON.parse(s.incidents); } catch (e) { logger.warn({ module: "teams" }, "parse pub incidents", e); }
    return { id: s.id, gameDate: s.game_date, attendees, incidents, dailySpecial: s.daily_special, createdAt: s.created_at };
  });

  // Enrich visitor attendees with their avatars (from cizích týmů — nemáme je v lokálním players fetch)
  const visitorIds = new Set<string>();
  for (const s of sessions) {
    for (const a of s.attendees) if (a.isVisitor) visitorIds.add(a.playerId as string);
  }
  if (visitorIds.size > 0) {
    const ids = [...visitorIds];
    const ph = ids.map(() => "?").join(",");
    const rows = await c.env.DB.prepare(
      `SELECT id, avatar FROM players WHERE id IN (${ph})`,
    ).bind(...ids).all<{ id: string; avatar: string }>()
      .catch((e) => { logger.warn({ module: "teams" }, "load visitor avatars", e); return { results: [] }; });
    const avatarMap = new Map<string, unknown>();
    for (const r of rows.results) {
      try { avatarMap.set(r.id, JSON.parse(r.avatar)); } catch (e) { logger.warn({ module: "teams" }, "parse visitor avatar", e); }
    }
    for (const s of sessions) {
      s.attendees = s.attendees.map((a) => a.isVisitor ? { ...a, avatar: avatarMap.get(a.playerId as string) ?? a.avatar ?? null } : a);
    }
  }

  return c.json({ sessions });
});

// GET /api/teams/:id/pub-session — poslední hospodská session
teamsRouter.get("/:id/pub-session", async (c) => {
  const teamId = c.req.param("id");

  const session = await c.env.DB.prepare(
    `SELECT id, game_date, attendees, incidents, daily_special, created_at FROM pub_sessions
     WHERE team_id = ? ORDER BY game_date DESC, created_at DESC LIMIT 1`,
  ).bind(teamId).first<{ id: number; game_date: string; attendees: string; incidents: string; daily_special: string | null; created_at: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "load pub session", e); return null; });

  if (!session) return c.json({ session: null });

  let attendees: Array<Record<string, unknown>> = [];
  let incidents: unknown[] = [];
  try { attendees = JSON.parse(session.attendees); } catch (e) { logger.warn({ module: "teams" }, "parse pub attendees", e); }
  try { incidents = JSON.parse(session.incidents); } catch (e) { logger.warn({ module: "teams" }, "parse pub incidents", e); }

  // Enrich visitor attendees with avatars
  const visitorIds = attendees.filter((a) => a.isVisitor).map((a) => a.playerId as string);
  if (visitorIds.length > 0) {
    const ph = visitorIds.map(() => "?").join(",");
    const rows = await c.env.DB.prepare(
      `SELECT id, avatar FROM players WHERE id IN (${ph})`,
    ).bind(...visitorIds).all<{ id: string; avatar: string }>()
      .catch((e) => { logger.warn({ module: "teams" }, "load visitor avatars", e); return { results: [] }; });
    const avatarMap = new Map<string, unknown>();
    for (const r of rows.results) {
      try { avatarMap.set(r.id, JSON.parse(r.avatar)); } catch (e) { logger.warn({ module: "teams" }, "parse visitor avatar", e); }
    }
    attendees = attendees.map((a) => a.isVisitor ? { ...a, avatar: avatarMap.get(a.playerId as string) ?? a.avatar ?? null } : a);
  }

  return c.json({
    session: {
      id: session.id,
      gameDate: session.game_date,
      attendees,
      incidents,
      dailySpecial: session.daily_special,
      createdAt: session.created_at,
    },
  });
});

// GET /api/teams/:id/players/:playerId/weight-log — vývoj váhy (postava, část 2), jen vlastní hráči.
// Vlastní = hráč mého týmu, mé U21 nebo můj hráč na hostování. Posledních 12 záznamů.
teamsRouter.get("/:id/players/:playerId/weight-log", async (c) => {
  const playerId = c.req.param("playerId");
  const player = await c.env.DB.prepare("SELECT team_id, loan_from_team_id FROM players WHERE id = ?").bind(playerId)
    .first<{ team_id: string | null; loan_from_team_id: string | null }>()
    .catch((e) => { logger.warn({ module: "teams" }, "weight-log player", e); return null; });
  if (!player?.team_id) return c.json({ error: "Player not found" }, 404);

  const { tymyDivaka } = await import("../auth/divak");
  const viewerTeams = await tymyDivaka(c);
  let own = viewerTeams.has(player.team_id) || (!!player.loan_from_team_id && viewerTeams.has(player.loan_from_team_id));
  if (!own) {
    const parent = await c.env.DB.prepare("SELECT parent_team_id FROM teams WHERE id = ? AND team_type = 'u21'").bind(player.team_id)
      .first<{ parent_team_id: string | null }>()
      .catch((e) => { logger.warn({ module: "teams" }, "weight-log u21 parent", e); return null; });
    own = !!parent?.parent_team_id && viewerTeams.has(parent.parent_team_id);
  }
  if (!own) return c.json({ error: "Not your player" }, 403);

  const rows = await c.env.DB.prepare(
    "SELECT id, game_date, weight, source FROM weight_log WHERE player_id = ? ORDER BY game_date DESC, id DESC LIMIT 12",
  ).bind(playerId).all<{ id: number; game_date: string; weight: number; source: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "load weight log", e); return { results: [] as { id: number; game_date: string; weight: number; source: string }[] }; });
  return c.json({ entries: rows.results.map((r) => ({ id: r.id, gameDate: r.game_date, weight: r.weight, source: r.source })) });
});

// GET /api/teams/:id/players/:playerId/condition-log — vývoj kondice (timeline)
// Query: ?days=14 (default), ?limit=200 (max). Vrací entries za posledních N dní (dle created_at).
teamsRouter.get("/:id/players/:playerId/condition-log", async (c) => {
  const playerId = c.req.param("playerId");
  const days = Math.max(1, Math.min(Number(c.req.query("days") ?? 14), 365));
  const limit = Math.min(Number(c.req.query("limit") ?? 200), 500);

  const rows = await c.env.DB.prepare(
    `SELECT id, old_value, new_value, delta, source, description, game_date, created_at
     FROM condition_log
     WHERE player_id = ?
       AND created_at >= datetime('now', ?)
     ORDER BY created_at DESC, id DESC
     LIMIT ?`,
  ).bind(playerId, `-${days} days`, limit).all<{
    id: number; old_value: number; new_value: number; delta: number;
    source: string; description: string | null; game_date: string | null; created_at: string;
  }>().catch((e) => { logger.warn({ module: "teams" }, "load condition log", e); return { results: [] }; });

  return c.json({
    days,
    entries: rows.results.map((r) => ({
      id: r.id,
      oldValue: r.old_value,
      newValue: r.new_value,
      delta: r.delta,
      source: r.source,
      description: r.description,
      gameDate: r.game_date,
      createdAt: r.created_at,
    })),
  });
});

// GET /api/teams/:id/transfer-overview — přehled přestupů klubu (příchody a odchody)
teamsRouter.get("/:id/transfer-overview", async (c) => {
  const teamId = c.req.param("id");
  const { loadTransferOverview } = await import("../transfers/transfer-overview");
  const transfers = await loadTransferOverview(c.env.DB, teamId, 40).catch((e) => {
    logger.warn({ module: "teams", teamId }, "přehled přestupů", e);
    return [];
  });
  return c.json({ transfers });
});

// GET /api/teams/:id/players/:playerId/career-history — historie klubů hráče
teamsRouter.get("/:id/players/:playerId/career-history", async (c) => {
  const playerId = c.req.param("playerId");

  // U výměny je `fee` jen doplatek, ne cena hráče, a druhý hráč se musí jmenovat.
  // Hráč, který doplatek přinesl, má join_type 'transfer' jako každý jiný přestup —
  // že šlo o výměnu, se pozná jedině z nabídky, která ji uzavřela. Pozor na směr:
  // from_team_id je ten, kdo nabízí (kupující), to_team_id majitel hráče.
  // Závora na join_type je nutná — bez ní se chytne starší kontrakt v témže klubu.
  const SWAP_PARTNER_SQL = `
       CASE WHEN pc.join_type IN ('transfer', 'swap') THEN COALESCE(
         (SELECT GROUP_CONCAT(COALESCE(sp.first_name || ' ' || sp.last_name, sdp.first_name || ' ' || sdp.last_name), ', ')
            FROM transfer_offer_swap_players s
            LEFT JOIN players sp ON sp.id = s.player_id
            LEFT JOIN departed_players sdp ON sdp.id = s.player_id
           WHERE s.offer_id = (SELECT o.id FROM transfer_offers o
                                WHERE o.status = 'accepted' AND o.player_id = pc.player_id AND o.from_team_id = pc.team_id
                                  AND EXISTS (SELECT 1 FROM transfer_offer_swap_players x WHERE x.offer_id = o.id)
                                LIMIT 1)),
         (SELECT COALESCE(mp.first_name || ' ' || mp.last_name, mdp.first_name || ' ' || mdp.last_name)
            FROM transfer_offers o2
            JOIN transfer_offer_swap_players s2 ON s2.offer_id = o2.id AND s2.player_id = pc.player_id
            LEFT JOIN players mp ON mp.id = o2.player_id
            LEFT JOIN departed_players mdp ON mdp.id = o2.player_id
           WHERE o2.status = 'accepted' AND o2.to_team_id = pc.team_id LIMIT 1)
       ) END as swap_partner,
       CASE WHEN pc.join_type = 'transfer' THEN
         (SELECT o.installments FROM transfer_offers o
           WHERE o.status = 'accepted' AND o.player_id = pc.player_id AND o.from_team_id = pc.team_id
           ORDER BY o.resolved_at DESC LIMIT 1) END as installments,
       CASE WHEN pc.join_type = 'transfer' THEN
         (SELECT o.sell_on_pct FROM transfer_offers o
           WHERE o.status = 'accepted' AND o.player_id = pc.player_id AND o.from_team_id = pc.team_id
           ORDER BY o.resolved_at DESC LIMIT 1) END as sell_on_pct`;

  const contracts = await c.env.DB.prepare(
    `SELECT pc.*, t.name as team_name, t.primary_color as team_color,
       t.secondary_color as team_secondary, t.badge_pattern as team_badge,
       s.number as season_number, ${SWAP_PARTNER_SQL}
     FROM player_contracts pc
     JOIN teams t ON pc.team_id = t.id
     JOIN seasons s ON pc.season_id = s.id
     WHERE pc.player_id = ?
     ORDER BY pc.joined_at DESC`
  ).bind(playerId).all().catch((e) => { logger.warn({ module: "teams" }, "query player data", e); return { results: [] }; });

  // If no contracts exist, create one from current player data
  if (contracts.results.length === 0) {
    const player = await c.env.DB.prepare("SELECT team_id FROM players WHERE id = ?")
      .bind(playerId).first<{ team_id: string }>().catch((e) => { logger.warn({ module: "teams" }, "fetch player for contract", e); return null; });
    const season = await c.env.DB.prepare("SELECT id, number FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1")
      .first<{ id: string; number: number }>().catch((e) => { logger.warn({ module: "teams" }, "fetch season for contract", e); return null; });

    if (player && season) {
      const contractId = crypto.randomUUID();
      await c.env.DB.prepare(
        "INSERT INTO player_contracts (id, player_id, team_id, season_id, join_type, is_active) VALUES (?, ?, ?, ?, 'generated', 1)"
      ).bind(contractId, playerId, player.team_id, season.id).run().catch((e) => logger.warn({ module: "teams" }, "insert player contract", e));

      // Re-query
      const fresh = await c.env.DB.prepare(
        `SELECT pc.*, t.name as team_name, t.primary_color as team_color,
           t.secondary_color as team_secondary, t.badge_pattern as team_badge,
           s.number as season_number, ${SWAP_PARTNER_SQL}
         FROM player_contracts pc
         JOIN teams t ON pc.team_id = t.id
         JOIN seasons s ON pc.season_id = s.id
         WHERE pc.player_id = ?
         ORDER BY pc.joined_at DESC`
      ).bind(playerId).all().catch((e) => { logger.warn({ module: "teams" }, "query player data", e); return { results: [] }; });
      contracts.results = fresh.results;
    }
  }

  const JOIN_LABELS: Record<string, string> = {
    generated: "Zakládající člen",
    transfer: "Přestup",
    free_agent: "Volný hráč",
    youth: "Z mládeže",
    loan: "Hostování",
    swap: "Výměna",
    pub: "Tip od hospodského",
    friend: "Tip kapitána",
    recommendation: "Tip starosty",
  };

  return c.json({
    contracts: contracts.results.map((row) => ({
      id: row.id,
      teamId: row.team_id,
      teamName: row.team_name,
      teamColor: row.team_color || "#2D5F2D",
      teamSecondary: row.team_secondary || "#FFFFFF",
      teamBadge: row.team_badge || "shield",
      seasonNumber: row.season_number,
      joinedAt: row.joined_at,
      leftAt: row.left_at,
      joinType: row.join_type,
      joinLabel: row.swap_partner && row.join_type === "transfer"
        ? JOIN_LABELS.swap
        : (JOIN_LABELS[row.join_type as string] ?? row.join_type),
      leaveType: row.leave_type,
      fee: row.fee,
      swapPartner: (row.swap_partner as string | null) ?? null,
      // Cena (fee) je celková; tady jen, jestli se platila na splátky a s procenty.
      installments: (row.installments as number | null) ?? 0,
      sellOnPct: (row.sell_on_pct as number | null) ?? 0,
      isActive: row.is_active === 1,
    })),
  });
});

// ─── Tier-based fanbase + Bus subsidies ─────────────────────────────────────

import {
  haversineKm,
  loadFanbaseAggregate,
  loadRegionalPopulation,
  expectedAttendance,
  homeAdvantageFromFanbase,
  distanceConversionMod,
} from "../season/fanbase-helpers";
import {
  BUS_CONFIG,
  FANBASE_CONFIG,
  type BusSize,
} from "../season/fanbase-config";
import { recordTransaction } from "../season/finance-processor";

// GET /api/teams/:id/fanbase — aktuální tier breakdown + spádové obce + promo stav
teamsRouter.get("/:id/fanbase", async (c) => {
  const teamId = c.req.param("id");

  const { fb, agg } = await loadFanbaseAggregate(c.env.DB, teamId);

  const homeRow = await c.env.DB.prepare(
    `SELECT v.id as village_id, v.name as village_name, v.population, v.size, v.district, v.lat, v.lng,
            t.reputation, t.game_date
     FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?`,
  )
    .bind(teamId)
    .first<{
      village_id: string;
      village_name: string;
      population: number;
      size: string;
      district: string;
      lat: number;
      lng: number;
      reputation: number;
      game_date: string | null;
    }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load home village", e);
      return null;
    });

  if (!homeRow) {
    return c.json({ error: "Tým nenalezen" }, 404);
  }

  // Tabulka je `stadiums` (dřívější překlep `stadium` → dotaz vždy spadl do .catch
  // a kapacita byla věčných 200). Efektivní kapacita = základ + bonus tribun
  // − míst, které bere VIP lóže (0, pokud jsou tribuny zbořené), stejně jako
  // v match-runneru.
  const stadiumRow = await c.env.DB.prepare(
    `SELECT capacity, ${STAND_COLUMNS}, vip_box FROM stadiums WHERE team_id = ?`,
  )
    .bind(teamId)
    .first<{ capacity: number; vip_box: number | null } & Partial<Record<StandSide | "stand_ext_capacity", number | null>>>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load stadium capacity", e);
      return null;
    });
  const { calculateFacilityEffects } = await import("../stadium/stadium-generator");
  const capacity = (stadiumRow?.capacity ?? 200)
    + calculateFacilityEffects({ ...standFacilities(stadiumRow), vip_box: stadiumRow?.vip_box ?? 0 }).capacityBonus;

  const satelliteRows = await c.env.DB.prepare(
    `SELECT bsf.village_id, v.name, v.population, v.lat, v.lng,
            bsf.casual_count, bsf.regular_count, bsf.hardcore_count,
            bsf.consecutive_buses
     FROM bus_satellite_fans bsf
     JOIN villages v ON bsf.village_id = v.id
     WHERE bsf.team_id = ?`,
  )
    .bind(teamId)
    .all<{
      village_id: string;
      name: string;
      population: number;
      lat: number;
      lng: number;
      casual_count: number;
      regular_count: number;
      hardcore_count: number;
      consecutive_buses: number;
    }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load satellites", e);
      return { results: [] as never[] };
    });

  const satellites = satelliteRows.results.map((r) => {
    const dist = haversineKm(homeRow.lat, homeRow.lng, r.lat, r.lng);
    return {
      villageId: r.village_id,
      villageName: r.name,
      population: r.population,
      distanceKm: Number(dist.toFixed(2)),
      conversionMod: Number(distanceConversionMod(dist).toFixed(2)),
      casualCount: r.casual_count,
      regularCount: r.regular_count,
      hardcoreCount: r.hardcore_count,
      consecutiveBuses: r.consecutive_buses,
    };
  });

  const { regionalPopulation } = await loadRegionalPopulation(c.env.DB, teamId);
  // Seed = teamId + gameDate → stabilní odhad pro daný den, refresh nezpůsobí změnu
  const seedKey = `${teamId}:${homeRow.game_date ?? "noday"}`;
  const expected = expectedAttendance(agg, homeRow.population, regionalPopulation, seedKey);
  const ha = homeAdvantageFromFanbase(agg, expected.total, capacity);

  return c.json({
    tiers: {
      hardcore: agg.hardcore,
      regular: agg.regular,
      casual: agg.casual,
    },
    totalLoyal: agg.total,
    sources: {
      home: agg.fromHome,
      promo: agg.fromPromo,
      satellites: agg.fromSatellites,
    },
    homeVillage: {
      id: homeRow.village_id,
      name: homeRow.village_name,
      population: homeRow.population,
      size: homeRow.size,
      // Městská varianta busů (MHD místo traktoru) jen pro Pražský přebor
      isCity: homeRow.district === "Praha",
    },
    capacity,
    reputation: homeRow.reputation,
    satellites,
    promo: {
      consecutive: fb.promo_consecutive_matches,
      unpromotedStreak: fb.promo_unpromoted_streak,
      casualFromPromo: fb.promo_casual_count ?? 0,
      nextThreshold:
        fb.promo_consecutive_matches < 3
          ? 3
          : fb.promo_consecutive_matches < 6
            ? 6
            : null,
    },
    progression: {
      casualToRegularStreak: fb.casual_to_regular_streak,
      casualToRegularNeeded:
        FANBASE_CONFIG.PROMOTION.casualToRegular.matchesNeeded,
      regularToHardcoreStreak: fb.regular_to_hardcore_streak,
      regularToHardcoreNeeded:
        FANBASE_CONFIG.PROMOTION.regularToHardcore.matchesNeeded,
    },
    expectedNextHomeAttendance: expected.total,
    expectedBreakdown: {
      hardcore: expected.hardcore,
      regular: expected.regular,
      casual: expected.casual,
      walkUp: expected.walkUp,
    },
    homeAdvantageModifier: Number(ha.total.toFixed(3)),
    homeAdvantageBreakdown: {
      fromFans: Number(ha.fromFans.toFixed(3)),
      atmosphere: ha.atmosphere,
    },
  });
});

// GET /api/teams/:id/fanbase/history?days=60 — pro sparkline
teamsRouter.get("/:id/fanbase/history", async (c) => {
  const teamId = c.req.param("id");
  const days = Math.min(180, Math.max(7, Number(c.req.query("days") ?? 60)));

  const rows = await c.env.DB.prepare(
    `SELECT gamedate, hardcore_total, regular_total, casual_total, total_loyal,
            reputation_at_time, satisfaction_at_time
     FROM fanbase_snapshots WHERE team_id = ?
     ORDER BY gamedate DESC LIMIT ?`,
  )
    .bind(teamId, days)
    .all<{
      gamedate: string;
      hardcore_total: number;
      regular_total: number;
      casual_total: number;
      total_loyal: number;
      reputation_at_time: number;
      satisfaction_at_time: number | null;
    }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load fanbase history", e);
      return { results: [] as never[] };
    });

  return c.json({
    history: rows.results.reverse().map((r) => ({
      gamedate: r.gamedate,
      hardcore: r.hardcore_total,
      regular: r.regular_total,
      casual: r.casual_total,
      totalLoyal: r.total_loyal,
      reputation: r.reputation_at_time,
      satisfaction: r.satisfaction_at_time,
    })),
  });
});

// GET /api/teams/:id/villages-nearby — obce do 10 km z domácí obce
teamsRouter.get("/:id/villages-nearby", async (c) => {
  const teamId = c.req.param("id");

  const homeRow = await c.env.DB.prepare(
    `SELECT v.id as village_id, v.lat, v.lng, t.league_id
     FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?`,
  )
    .bind(teamId)
    .first<{
      village_id: string;
      lat: number;
      lng: number;
      league_id: string | null;
    }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load home village for nearby", e);
      return null;
    });

  if (!homeRow || homeRow.lat == null || homeRow.lng == null) {
    return c.json({ villages: [] });
  }

  const latMin = homeRow.lat - 0.12;
  const latMax = homeRow.lat + 0.12;
  const lngMin = homeRow.lng - 0.18;
  const lngMax = homeRow.lng + 0.18;

  const candidates = await c.env.DB.prepare(
    `SELECT v.id, v.name, v.population, v.lat, v.lng
     FROM villages v
     WHERE v.lat BETWEEN ? AND ?
       AND v.lng BETWEEN ? AND ?
       AND v.id != ?`,
  )
    .bind(latMin, latMax, lngMin, lngMax, homeRow.village_id)
    .all<{
      id: string;
      name: string;
      population: number;
      lat: number;
      lng: number;
    }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load nearby candidates", e);
      return { results: [] as never[] };
    });

  const result = candidates.results
    .map((v) => ({
      id: v.id,
      name: v.name,
      population: v.population,
      distanceKm: Number(
        haversineKm(homeRow.lat, homeRow.lng, v.lat, v.lng).toFixed(2),
      ),
    }))
    .filter((v) => v.distanceKm <= BUS_CONFIG.MAX_DISTANCE_KM)
    .sort((a, b) => a.distanceKm - b.distanceKm);

  return c.json({ villages: result });
});

// POST /api/teams/:id/match/:mid/bus — objednat autobus pro home zápas
teamsRouter.post("/:id/match/:mid/bus", async (c) => {
  const teamId = c.req.param("id");
  const matchId = c.req.param("mid");
  // teamsRouter je připojený dřív než obecná kontrola vlastníka, vlastnictví se hlídá tady.
  const auth = await requireTeamOwner(c, teamId);
  if (auth.error) return auth.error;
  const body = (await c.req.json().catch((e) => { logger.warn({ module: "teams" }, "neplatné tělo objednávky autobusu", e); return {}; })) as {
    sourceVillageId?: string;
    busSize?: BusSize;
  };
  const sourceVillageId = body.sourceVillageId;
  const busSize = body.busSize;

  if (
    !sourceVillageId ||
    (busSize !== "traktor" && busSize !== "karosa" && busSize !== "autokar")
  ) {
    return c.json(
      {
        error:
          "sourceVillageId a busSize (traktor|karosa|autokar) jsou povinné",
      },
      400,
    );
  }

  // Zápas může být ligový/přátelský (matches) nebo pohárový (cup_matches) — u poháru je
  // domácím tým navázaný přes cup_teams.team_id (velkoklub reálný tým nemá).
  let match = await c.env.DB.prepare(
    `SELECT m.id, m.home_team_id, m.status, t.game_date
     FROM matches m JOIN teams t ON m.home_team_id = t.id
     WHERE m.id = ?`,
  )
    .bind(matchId)
    .first<{
      id: string;
      home_team_id: string;
      status: string;
      game_date: string;
    }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load match for bus order", e);
      return null;
    });

  if (!match) {
    match = await c.env.DB.prepare(
      `SELECT cm.id, hc.team_id AS home_team_id, cm.status, t.game_date
       FROM cup_matches cm
       JOIN cup_teams hc ON hc.id = cm.home_cup_team_id
       JOIN teams t ON t.id = hc.team_id
       WHERE cm.id = ?`,
    )
      .bind(matchId)
      .first<{
        id: string;
        home_team_id: string;
        status: string;
        game_date: string;
      }>()
      .catch((e) => {
        logger.warn({ module: "teams" }, "load cup match for bus order", e);
        return null;
      });
  }

  if (!match) {
    return c.json({ error: "Zápas nenalezen" }, 404);
  }
  if (match.home_team_id !== teamId) {
    return c.json({ error: "Nejsi domácí tým" }, 403);
  }
  if (match.status !== "scheduled" && match.status !== "lineups_open") {
    return c.json({ error: "Bus lze objednat jen pro nadcházející zápas" }, 409);
  }

  const homeVillage = await c.env.DB.prepare(
    "SELECT v.lat, v.lng FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?",
  )
    .bind(teamId)
    .first<{ lat: number; lng: number }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load home village for bus", e);
      return null;
    });
  const sourceVillage = await c.env.DB.prepare(
    "SELECT lat, lng, name FROM villages WHERE id = ?",
  )
    .bind(sourceVillageId)
    .first<{ lat: number; lng: number; name: string }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load source village for bus", e);
      return null;
    });

  if (
    !homeVillage ||
    !sourceVillage ||
    homeVillage.lat == null ||
    sourceVillage.lat == null
  ) {
    return c.json({ error: "Souřadnice obcí nejsou k dispozici" }, 400);
  }
  const distance = haversineKm(
    homeVillage.lat,
    homeVillage.lng,
    sourceVillage.lat,
    sourceVillage.lng,
  );
  if (distance > BUS_CONFIG.MAX_DISTANCE_KM) {
    return c.json(
      {
        error: `Obec je ${distance.toFixed(1)} km daleko (max ${BUS_CONFIG.MAX_DISTANCE_KM} km)`,
      },
      400,
    );
  }

  const existing = await c.env.DB.prepare(
    "SELECT id FROM bus_subsidies WHERE team_id = ? AND match_id = ? AND source_village_id = ?",
  )
    .bind(teamId, matchId, sourceVillageId)
    .first<{ id: string }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "check existing bus order", e);
      return null;
    });
  if (existing) {
    return c.json({ error: "Bus pro tuto obec a zápas je už objednaný" }, 409);
  }

  const cost = BUS_CONFIG.SIZES[busSize].cost;
  const teamRow = await c.env.DB.prepare("SELECT budget FROM teams WHERE id = ?")
    .bind(teamId)
    .first<{ budget: number }>();
  if (!teamRow || teamRow.budget < cost) {
    return c.json({ error: `Nedostatek prostředků (${cost} Kč)` }, 400);
  }

  await recordTransaction(
    c.env.DB,
    teamId,
    "bus_subsidy",
    -cost,
    `${BUS_CONFIG.SIZES[busSize].label} z ${sourceVillage.name}`,
    match.game_date,
    matchId,
  );

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO bus_subsidies (id, team_id, match_id, source_village_id, bus_size, cost)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, teamId, matchId, sourceVillageId, busSize, cost)
    .run();

  const satellite = await c.env.DB.prepare(
    "SELECT casual_count, consecutive_buses FROM bus_satellite_fans WHERE team_id = ? AND village_id = ?",
  )
    .bind(teamId, sourceVillageId)
    .first<{ casual_count: number; consecutive_buses: number }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load satellite for bus response", e);
      return null;
    });

  return c.json({
    success: true,
    cost,
    busSize,
    sourceVillage: sourceVillage.name,
    distanceKm: Number(distance.toFixed(2)),
    streakAfter: (satellite?.consecutive_buses ?? 0) + 1,
    expectedAttendees: BUS_CONFIG.SIZES[busSize].attendeesMin,
  });
});

// GET /api/teams/:id/match/:mid/bus — info o objednaných busech pro zápas
teamsRouter.get("/:id/match/:mid/bus", async (c) => {
  const teamId = c.req.param("id");
  const matchId = c.req.param("mid");

  const rows = await c.env.DB.prepare(
    `SELECT bs.id, bs.bus_size, bs.cost, bs.attendees_brought,
            bs.source_village_id, v.name as village_name
     FROM bus_subsidies bs
     JOIN villages v ON bs.source_village_id = v.id
     WHERE bs.team_id = ? AND bs.match_id = ?`,
  )
    .bind(teamId, matchId)
    .all<{
      id: string;
      bus_size: BusSize;
      cost: number;
      attendees_brought: number | null;
      source_village_id: string;
      village_name: string;
    }>()
    .catch((e) => {
      logger.warn({ module: "teams" }, "load buses for match", e);
      return { results: [] as never[] };
    });

  return c.json({
    buses: rows.results.map((r) => ({
      id: r.id,
      busSize: r.bus_size,
      cost: r.cost,
      sourceVillageId: r.source_village_id,
      sourceVillageName: r.village_name,
      attendeesBrought: r.attendees_brought,
    })),
  });
});

export { teamsRouter };

/** Obec bydliště trenéra: uložené id, u starších trenérů dohledané podle názvu. */
async function birthplaceVillageId(db: D1Database, row: Record<string, unknown>): Promise<string | null> {
  if (row.birthplace_village_id) return row.birthplace_village_id as string;
  if (!row.birthplace) return null;
  const v = await db.prepare("SELECT id FROM villages WHERE name = ? LIMIT 1").bind(row.birthplace as string).first<{ id: string }>()
    .catch((e) => { logger.warn({ module: "teams" }, "obec bydliště trenéra", e); return null; });
  return v?.id ?? null;
}
