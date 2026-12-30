/**
 * Generátor zaměstnanců (realizační tým) + údržba sdíleného poolu per okres.
 * Vzor: `apps/api/src/transfers/free-agent-pool.ts` (pool) + `villages/officials-generator.ts` (facesjs avatar, ženská jména).
 *
 * Kandidát má profesi (co umí nejlíp) — podle ní se generují atributy — ale lze ho najmout na libovolnou roli.
 * Ženy: obsluha ~70 %, ostatní role ~15 %.
 */

import { logger } from "../lib/logger";
import { ROLE_DEFS, type StaffRole } from "@okresni-masina/shared";
import type { Rng } from "../generators/rng";
import { getDistrictDataFromDB } from "../data/districts";
import { WAITING_TEAMS_SQL } from "../league/waiting-league";

const ROLES: StaffRole[] = [
  "asistent", "trener_mladeze", "trener_brankaru", "kondicni_trener",
  "maser", "lekar", "psycholog", "spravce_hriste",
  "skaut", "obsluha", "sef_fanklubu", "ekonom",
  // Nové role jen na konec: pořadí řadí i vyrovnání AI klubů (ai-clubs/leveling.ts).
  "team_manager",
  "u21_coach",
];

// Váhy generování profesí v poolu — časté běžné role, vzácnější specialisté.
const PROFESSION_WEIGHTS: Record<StaffRole, number> = {
  asistent: 12,
  trener_mladeze: 8,
  trener_brankaru: 6,
  kondicni_trener: 7,
  maser: 10,
  lekar: 6,
  psycholog: 5,
  spravce_hriste: 10,
  skaut: 6,
  obsluha: 12,
  sef_fanklubu: 7,
  ekonom: 5,
  team_manager: 7,
  u21_coach: 5,
};

const MALE_FIRST_NAMES = [
  "Jan", "Petr", "Martin", "Tomáš", "Josef", "Miroslav", "Karel", "Pavel", "Jiří",
  "Zdeněk", "Jaroslav", "Milan", "Vladimír", "František", "Václav", "Aleš", "Roman",
  "David", "Marek", "Michal", "Radek", "Lukáš", "Ondřej", "Ladislav", "Robert",
  "Filip", "Adam", "Jakub", "Vojtěch", "Matěj", "Daniel", "Richard", "Štěpán",
  "Libor", "Patrik", "Viktor", "Vilém", "Zbyněk", "Dušan", "Ivan", "Luboš",
];

const FEMALE_FIRST_NAMES = [
  "Marie", "Jana", "Eva", "Hana", "Anna", "Lenka", "Kateřina", "Lucie", "Věra",
  "Alena", "Helena", "Daniela", "Petra", "Martina", "Markéta", "Veronika", "Tereza",
  "Barbora", "Klára", "Adéla", "Karolína", "Natálie", "Šárka", "Simona", "Zuzana",
  "Dana", "Michaela", "Nikola", "Kristýna", "Denisa", "Pavla", "Iveta", "Monika",
];

/** Přechýlení příjmení do ženského tvaru (spolehlivá pravidla; okrajové -ec ap. řeší prosté +ová). */
export function feminizeSurname(surname: string): string {
  if (surname.endsWith("á") || surname.endsWith("ová")) return surname; // už ženské
  if (surname.endsWith("ý")) return surname.slice(0, -1) + "á";          // Veselý → Veselá
  if (surname.endsWith("a")) return surname.slice(0, -1) + "ová";        // Vávra → Vávrová, Svoboda → Svobodová
  if (surname.endsWith("ek")) return surname.slice(0, -2) + "ková";      // Marek → Marková, Pešek → Pešková
  return surname + "ová";                                                 // Novák → Nováková, Švec → Švecová
}

// ── Flavor popisy (vesnický humor) ──

const DESC_BY_PROFESSION: Record<StaffRole, string[]> = {
  asistent: [
    "hvízdá na píšťalku i ve spánku", "nosí termosku s kafem na každý trénink", "věčně počítá kužely",
    "má v kapse vždycky náhradní tkaničky",
    "kreslí taktiku i na ubrousky",
    "přijde první a zhasíná poslední",
  ],
  trener_mladeze: [
    "zná každého kluka v obci jménem", "trénuje žáky už dvacet let", "má v garáži víc míčů než auto",
    "umí zavázat dvacet párů kopaček za pět minut",
    "na každého kluka má jinou přezdívku",
    "rodiče ho poslouchají víc než děti",
  ],
  trener_brankaru: [
    "bývalý gólman okresního přeboru", "na bráně i se zlomeným prstem", "sbírá staré rukavice",
    "kope na bránu, dokud je vidět",
    "tvrdí, že penalty se chytají očima",
    "má ruce samou jizvu a na každou historku",
  ],
  kondicni_trener: [
    "fanatik do běhání, ráno deset kilometrů", "má doma činky místo nábytku", "nikdy se nezadýchá",
    "stopky nosí i do obchodu",
    "schody bere po třech, dolů i nahoru",
    "na slovo pauza neslyší",
  ],
  maser: [
    "ruce jako lopaty, ale jemné", "bývalý řezník, teď léčí svaly", "vypráví historky u masážního stolu",
    "pozná natažený sval podle chůze",
    "mast si míchá podle vlastního receptu",
    "uspí na stole i největšího nerváka",
  ],
  lekar: [
    "obvodní doktor na penzi", "sešije koleno rychleji než sudí zapíská", "u sebe má vždy lékárničku",
    "na všechno předepíše klid, čaj a led",
    "pozná simulanta už ve dveřích",
    "píše tak, že to přečte jen lékárna",
  ],
  psycholog: [
    "vystudoval dálkově, ale rozumí lidem", "poslouchá víc, než mluví", "uklidní i rozzuřeného útočníka",
    "v kabině stačí, když si sedne",
    "před penaltou poradí jedním slovem",
    "na stole má kapesníky a šachy",
  ],
  spravce_hriste: [
    "seká trávu, jako by šlo o zlato", "zná každý flek na hřišti", "spí v kabině vedle sekačky",
    "na trávník nepustí ani psa předsedy",
    "lajnuje podle provázku po dědovi",
    "krtky zná jménem a nemá je rád",
  ],
  skaut: [
    "objede tři zápasy za sobotu", "má oko na talenty", "zapisuje si poznámky do sešitu",
    "jezdí starou felicií a tankuje na dluh",
    "na zápase stojí vždycky za rohovým praporkem",
    "na dobrou levačku má čich",
  ],
  obsluha: [
    "úsměv od ucha k uchu, pivo teče proudem", "napočítá kasu poslepu", "zná, kdo si dá klobásu i bez ptaní",
    "u okýnka se nikdy nehádá",
    "ví, kdo pije jedenáctku a kdo limonádu",
    "frontu odbaví dřív, než skončí poločas",
  ],
  sef_fanklubu: [
    "hlas jako trumpeta, buben nikdy nepustí", "vede kotel od nepaměti", "vyrábí choreo v garáži",
    "zná texty všech chorálů i ty zakázané",
    "šálu nesundá ani v srpnu",
    "na výjezdy počítá lidi po hlavách",
  ],
  ekonom: [
    "účetní, co ušetří na každé faktuře", "tabulky má radši než fotbal", "vyjedná slevu i u sponzora",
    "účtenky řadí podle barvy",
    "u kávy počítá, kolik stála",
    "najde v rozpočtu i korunu z loňska",
  ],
  team_manager: [
    "zná zpaměti telefon na každou manželku v kádru",
    "v neděli ráno zvoní u dveří, dokud někdo nevstane",
    "do zápisu píše čitelně jako jediný v okrese",
    "na výmluvy má sešit a ten je skoro plný",
    "ví, kdo komu dluží za pivo a od kdy",
    "bez něj by půlka mančaftu jela na jiné hřiště",
  ],
  u21_coach: [
    "mobily vybírá do kýble před kabinou",
    "zná rozvrh učiliště líp než kluci",
    "v sobotu večer ví, kdo je na diskotéce",
    "na tréninku křičí míň než rodiče za plotem",
    "veze kluky na zápas a cestou řeší taktiku",
    "každému klukovi píše známky do sešitu",
    "v kufru vozí síť míčů místo rezervy",
    "na přihrávku trpělivost má, na výmluvy ne",
    "pamatuje si góly, na které kluci zapomněli",
    "po zápase kupuje limonádu, po prohře taky",
    "rozcvičku běhá s kluky",
    "naučí kluky i pozdravit",
  ],
};

/** Generuje facesjs faceConfig (kompat. s <FaceAvatar>). Ženy dostanou ženské hlavy/oči/obočí/vlasy. */
export function generateStaffFace(rng: Rng, isFemale: boolean, age: number): Record<string, unknown> {
  const pick = <T,>(arr: T[]): T => arr[rng.int(0, arr.length - 1)];
  const r01 = () => rng.int(0, 100) / 100;

  const skinColors = ["#f2d6cb", "#ddb7a0", "#e8c4a0", "#f5d5c0", "#d4a882"];
  const young = age < 45;
  const hairColors = young
    ? ["#3b2214", "#5b3a1a", "#8b6e3e", "#2a1a0e", "#6b4a2a"]
    : ["#8e8e8e", "#b0b0b0", "#5b3a1a", "#9c9c9c", "#c8c8c8"];

  const noseIds = ["nose1", "nose2", "nose6", "nose9", "nose13"];
  const mouthIds = ["mouth", "mouth2", "mouth3", "smile3", "straight"];
  const earIds = ["ear1", "ear2", "ear3"];

  // Ženské vs mužské části (dle facesjs gender palety)
  const headIds = isFemale ? ["female1", "female2", "female3"] : ["head1", "head3", "head6", "head8", "head9", "head11", "head13"];
  const eyeIds = isFemale
    ? ["female1", "female2", "female5", "female6", "female8", "female9", "female11", "female12"]
    : ["eye1", "eye3", "eye6", "eye9", "eye11"];
  const eyebrowIds = isFemale
    ? ["female1", "female2", "female3", "female5", "female7", "female8"]
    : ["eyebrow2", "eyebrow3", "eyebrow7", "eyebrow10", "eyebrow14"];
  const femaleHair = ["female1", "female2", "female3", "female4", "female6", "female7", "female8", "female10", "female12", "longHair", "curly", "curly2", "shaggy1"];
  const maleHair = young
    ? ["short-fade", "crop-fade2", "spike4", "short3", "messy-short"]
    : ["short-fade", "crop-fade2", "short-bald", "short3"];

  const skinColor = pick(skinColors);
  const maleBald = !isFemale && !young && r01() < 0.35;

  return {
    fatness: isFemale ? 0.25 + r01() * 0.3 : 0.3 + r01() * 0.4,
    teamColors: ["#555555", "#FFFFFF", "#333333"],
    hairBg: { id: "none" },
    body: { id: isFemale ? pick(["body2", "body4"]) : pick(["body", "body2", "body3"]), color: skinColor, size: (isFemale ? 0.85 : 0.95) + r01() * 0.1 },
    jersey: { id: "jersey" },
    ear: { id: pick(earIds), size: 0.6 + r01() * 0.4 },
    head: { id: pick(headIds), shave: "rgba(0,0,0,0)", fatness: 0.3 + r01() * 0.35 },
    eyeLine: { id: "none" },
    smileLine: { id: pick(["line1", "line2"]), size: 0.9 + r01() * 0.3 },
    miscLine: { id: "none" },
    facialHair: { id: !isFemale && r01() < 0.4 ? pick(["goatee3", "goatee4", "fullgoatee2", "mustache"]) : "none" },
    eye: { id: pick(eyeIds), angle: -3 + r01() * 6 },
    eyebrow: { id: pick(eyebrowIds), angle: -3 + r01() * 6 },
    hair: { id: isFemale ? pick(femaleHair) : (maleBald ? "short-bald" : pick(maleHair)), color: pick(hairColors), flip: r01() < 0.5 },
    mouth: { id: pick(mouthIds), flip: r01() < 0.5 },
    nose: { id: pick(noseIds), flip: r01() < 0.5, size: 0.7 + r01() * 0.4 },
    glasses: { id: r01() < 0.15 ? "glasses1" : "none" },
    accessories: { id: "none" },
  };
}

export interface GeneratedStaff {
  profession: StaffRole;
  firstName: string;
  lastName: string;
  gender: "m" | "f";
  age: number;
  coaching: number;
  medicine: number;
  maintenance: number;
  judgement: number;
  communication: number;
  work_rate: number;
  charm: number;
  weeklyWage: number;
  signingFee: number;
  avatar: Record<string, unknown>;
  description: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Vygeneruje jednoho kandidáta. `surnames` = weighted mapa příjmení z okresu.
 * Pokud `profession` není zadané, vybere se váženě náhodně.
 */
export function generateStaffCandidate(
  rng: Rng,
  surnames: Record<string, number>,
  profession?: StaffRole,
): GeneratedStaff {
  const prof = profession ?? (rng.weighted(PROFESSION_WEIGHTS as unknown as Record<string, number>) as StaffRole);

  // Gender: obsluha 70 % žena, ostatní 15 %.
  const femaleChance = prof === "obsluha" ? 70 : 15;
  const isFemale = rng.int(0, 100) < femaleChance;
  const gender: "m" | "f" = isFemale ? "f" : "m";

  const firstName = isFemale ? rng.pick(FEMALE_FIRST_NAMES) : rng.pick(MALE_FIRST_NAMES);
  const rawSurname = Object.keys(surnames).length > 0 ? rng.weighted(surnames) : "Novák";
  const lastName = isFemale ? feminizeSurname(rawSurname) : rawSurname;

  // Věk: obsluha spíš mladší, ostatní široké pásmo.
  const age = prof === "obsluha" ? rng.int(19, 40)
    : prof === "sef_fanklubu" ? rng.int(24, 58)
    : rng.int(24, 63);

  // Atributy: okresní úroveň — většina průměrných, špička vzácně.
  // Baseline (ostatní atributy) nízké.
  const attrs: Record<string, number> = {
    coaching: rng.int(2, 9),
    medicine: rng.int(2, 9),
    maintenance: rng.int(2, 9),
    judgement: rng.int(2, 9),
    communication: rng.int(2, 9),
    work_rate: rng.int(3, 10),
    charm: rng.int(2, 10),
  };
  const def = ROLE_DEFS[prof];

  // Kvalita v profesi — tier roll (většina slabší, málokdo špička).
  const q = rng.int(0, 100);
  const [pLo, pHi] = q < 50 ? [6, 10]   // 50 % průměrní
    : q < 80 ? [9, 13]                    // 30 % slušní
    : q < 95 ? [12, 15]                   // 15 % dobří
    : [15, 19];                           // 5 % špička
  attrs[def.primary] = rng.int(pLo, pHi);
  // Sekundární o kus níž než primární (realistické), ale ne pod baseline.
  attrs[def.secondary] = clamp(
    Math.max(attrs[def.secondary], attrs[def.primary] - rng.int(2, 6)),
    2, 20,
  );

  // Efektivita v profesi (best-role) pro nacenění mzdy.
  const bestEff = (2 * attrs[def.primary] + attrs[def.secondary]) / 3;
  const avgAttr =
    (attrs.coaching + attrs.medicine + attrs.maintenance + attrs.judgement +
      attrs.communication + attrs.work_rate + attrs.charm) / 7;

  // Škála srovnatelná s hráčskými mzdami (10 + rating/100*400 ≈ 170–410 Kč/týd).
  const weeklyWage = Math.round(30 + bestEff * 14 + avgAttr * 6);
  const signingFee = weeklyWage * 4;

  const descPool = DESC_BY_PROFESSION[prof];
  const description = descPool[rng.int(0, descPool.length - 1)];

  return {
    profession: prof,
    firstName,
    lastName,
    gender,
    age,
    coaching: attrs.coaching,
    medicine: attrs.medicine,
    maintenance: attrs.maintenance,
    judgement: attrs.judgement,
    communication: attrs.communication,
    work_rate: attrs.work_rate,
    charm: attrs.charm,
    weeklyWage,
    signingFee,
    avatar: generateStaffFace(rng, isFemale, age),
    description,
  };
}

// Cíl volných kandidátů škáluje s počtem klubů v okrese (sdílený trh — víc týmů = víc lidí).
// Počítají se lidské i AI kluby: AI klub najímá ze stejného poolu za stejných podmínek.
const POOL_PER_TEAM = 8;   // kandidátů na klub v okrese
const POOL_MIN = 30;       // minimum i pro malý okres
const POOL_MAX = 200;      // strop
/** Tolik volných vedoucích mužstva a trenérů U21 je na trhu i v okrese s pár trenéry. */
const MIN_FREE_PER_COACH = 6;
/** Za jak dlouho kandidát z poolu zmizí. */
export const STAFF_LISTED_WEEKS = 4;

export function poolTargetFor(clubs: number): number {
  return Math.max(POOL_MIN, Math.min(POOL_MAX, clubs * POOL_PER_TEAM));
}

/**
 * Údržba poolu zaměstnanců: expirace starých, doplnění nových — per okres s klubem.
 * Volá ji ranní běh zaměstnanců (staff-tick.ts) každý den. Vrací počet nově vygenerovaných.
 *
 * Garantuje minimální kvótu skautů (1,5 skauta na klub), aby si každý klub
 * mohl najmout až dva skauty bez vyčerpání trhu, a vedoucích mužstva a trenérů U21 (jeden na trenéra).
 */
export async function maintainStaffPool(db: D1Database, rng: Rng, gameDate: Date): Promise<number> {
  // 1. Expirace volných kandidátů (najatí nemají listed_until). Propuštěný zaměstnanec si do poolu
  //    nese úkoly z bývalého klubu a staff_tasks.staff_id má cizí klíč bez kaskády: úkoly musí pryč
  //    s ním, jinak jeden takový kandidát shodí celé mazání a z trhu nezmizí nikdo.
  //    Klub ukončené úkoly ukazuje jen 10 dní, kandidát vyprší až 14 dní po propuštění.
  const expired = "SELECT id FROM staff_members WHERE team_id IS NULL AND listed_until IS NOT NULL AND listed_until < ?";
  const cutoff = gameDate.toISOString();
  await db.batch([
    db.prepare(`DELETE FROM staff_tasks WHERE staff_id IN (${expired})`).bind(cutoff),
    db.prepare(`DELETE FROM staff_members WHERE id IN (${expired})`).bind(cutoff),
  ]).catch((e) => logger.warn({ module: "staff-pool" }, "expire", e));

  // 2. Okresy s klubem + počet klubů (áček, lidských i AI) v ligách
  const districts = await db.prepare(
    `SELECT v.district, COUNT(DISTINCT t.id) as teams, SUM(CASE WHEN t.user_id <> 'ai' THEN 1 ELSE 0 END) as coaches FROM teams t JOIN villages v ON t.village_id = v.id
      WHERE t.parent_team_id IS NULL AND (t.user_id <> 'ai' OR t.league_id IS NOT NULL) AND t.id NOT IN (${WAITING_TEAMS_SQL}) GROUP BY v.district`
  ).all<{ district: string; teams: number; coaches: number }>()
    .catch((e) => { logger.warn({ module: "staff-pool" }, "districts", e); return { results: [] as { district: string; teams: number; coaches: number }[] }; });

  const listedUntil = new Date(gameDate.getTime() + STAFF_LISTED_WEEKS * 7 * 24 * 3600 * 1000).toISOString();
  let generated = 0;

  for (const row of districts.results) {
    const district = row.district;
    const clubs = row.teams ?? 1;
    const target = poolTargetFor(clubs);

    const free = await db.prepare(
      "SELECT profession, COUNT(*) AS cnt FROM staff_members WHERE district = ? AND team_id IS NULL GROUP BY profession"
    ).bind(district).all<{ profession: string; cnt: number }>()
      .catch((e) => { logger.warn({ module: "staff-pool", district }, "počty volných", e); return null; });
    if (!free) continue;
    const missing = (profession: StaffRole, quota: number) =>
      Array<StaffRole>(Math.max(0, quota - (free.results.find((r) => r.profession === profession)?.cnt ?? 0))).fill(profession);

    // Kvóta vedoucích mužstva a trenérů U21: jeden volný na každého trenéra, aspoň šest.
    // Doplní se naráz: polovina kandidátů je průměrná a každý trenér má mít z čeho vybírat hned.
    const perCoach = Math.max(MIN_FREE_PER_COACH, row.coaches ?? 0);
    const forced: StaffRole[] = [
      // Kvóta skautů: aspoň 1.5 volného skauta na klub (min 5), za jeden běh nejvýš deset.
      ...missing("skaut", Math.max(5, Math.round(clubs * 1.5))).slice(0, 10),
      ...missing("team_manager", perCoach),
      ...missing("u21_coach", perCoach),
    ];
    const poolMissing = Math.max(0, target - free.results.reduce((sum, r) => sum + r.cnt, 0));

    // Pokud chybí celkový pool nebo kvóta, doplňujeme
    if (poolMissing <= 0 && forced.length === 0) continue;

    const count = Math.max(
      poolMissing > 0 ? Math.min(poolMissing, rng.int(4, 10)) : 0,
      forced.length,
    );
    if (count <= 0) continue;

    const districtData = await getDistrictDataFromDB(db, district);

    for (let i = 0; i < count; i++) {
      const c = generateStaffCandidate(rng, districtData.surnames, forced[i]);
      await db.prepare(
        `INSERT INTO staff_members
          (id, district, team_id, role, profession, first_name, last_name, gender, age,
           coaching, medicine, maintenance, judgement, communication, work_rate, charm,
           weekly_wage, signing_fee, avatar, description, listed_until)
         VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(), district, c.profession, c.firstName, c.lastName, c.gender, c.age,
        c.coaching, c.medicine, c.maintenance, c.judgement, c.communication, c.work_rate, c.charm,
        c.weeklyWage, c.signingFee, JSON.stringify(c.avatar), c.description, listedUntil,
      ).run().catch((e) => logger.warn({ module: "staff-pool" }, "insert candidate", e));
      generated++;
    }
  }

  return generated;
}

export { ROLES as STAFF_ROLES };
