/**
 * AI player chat scénáře — pool situací, kdy hráč iniciuje konverzaci s trenérem.
 *
 * Každý scénář má:
 *  - triggerCondition: závislost na hráčově stavu (morale/condition/atributy/odehrané minuty)
 *  - personalityWeight: jak moc daná povaha tíhne k tomuto scénáři
 *  - description: text který Gemini dostane jako kontext "co chceš trenérovi napsat"
 *  - expectedTurns: kolik výměn trenér ↔ hráč proběhne (vždy 2 nebo 3)
 *  - category: pro analytiku a UI tag
 */

import type { RadekZnalosti } from "../incidents/znalosti";
import type { CommitmentMemory } from "./coach-commitments";
import type { TransferTalk } from "../transfers/unrest-reasons";
import type { InterestLevel } from "../transfers/player-interest";
import { CASUAL_TOPICS, type InviteKind } from "./casual-topics";

/** `casual` = zpráva „jen tak" (casual-topics.ts): bez stížnosti, neodpovězená nikoho neurazí. */
export type ScenarioCategory = "complaint" | "positive" | "personal" | "transfer" | "casual";

export interface PlayerSnapshot {
  /** Píše z hospody (ruční téma s fotkou stolu): časový kontext se přepne na pití v hospodě. */
  atPub?: boolean;
  /** Vlákno z hospody pokračuje další den (pub-night.ts): o opilé zprávě mluví scénář „ráno potom“. */
  pubMorningAfter?: boolean;
  id: string;
  firstName: string;
  lastName: string;
  age: number;
  position: "GK" | "DEF" | "MID" | "FWD";
  morale: number;
  condition: number;
  coachRelationship: number;
  // personality
  discipline: number;
  patriotism: number;
  alcohol: number;
  temper: number;
  leadership: number;
  workRate: number;
  aggression: number;
  // play time stats (last 5 matches)
  recentMinutes: number;     // 0-450
  recentRatingAvg: number;   // 1-10
  isCelebrity: boolean;
  /** 0-100 — aktivní transferový truc (vynechává AI transfer scénáře, řeší unrest-talk) */
  transferUnrest?: number;
  // ── kontext posledního odehraného zápasu týmu ────────────────────────────
  /** Jak zápas dopadl pro TÝM. null = tým ještě nehrál, nebo jen před příchodem současného trenéra. */
  lastMatchOutcome?: "win" | "loss" | "draw" | null;
  /** Nastoupil do něj tenhle hráč? Kdo nehrál, nemá co hodnotit svůj výkon. */
  playedLastMatch?: boolean;
  /**
   * Kde byl v posledním zápase: hrál, seděl na lavičce, nebyl v nominaci, nebo chyběl
   * (omluvenka, zranění, stopka, volno). `undefined` = nevíme (sestava u zápasu chybí nebo tým nehrál).
   */
  lastMatchSquad?: "played" | "bench" | "out" | "absent";
  /** Proč v posledním zápase chyběl (`matches.absences`), jen u `lastMatchSquad = "absent"`. */
  lastMatchAbsence?: { reason: string; text: string };
  /**
   * Omluvil se na dnešní nebo zítřejší zápas (stejně jako v sestavě). `reason` je skutečný
   * důvod z losu omluvenek („Kocovina“), `text` výmluva, kterou trenérovi napsal; prázdný
   * `reason` = důvod neznáme. `friendly`: jde o dnešní přátelák (omluvenky ukazuje sestava).
   */
  upcomingAbsence?: { reason: string; text: string; when: "dnes" | "zítra"; opponent: string | null; friendly?: boolean };
  /** Na dnešní nebo zítřejší zápas přijde, jen později: `text` napsal do kabiny zápasu (late-arrival.ts). */
  lateArrival?: { text: string; when: "dnes" | "zítra"; opponent: string | null };
  /** Na poslední zápas dorazil později (`life_context.lastLateArrival`, kabina se po zápase maže). */
  recentLateArrival?: { text: string; opponent: string | null };
  /** Hádka v kabině z posledního týdne, kterou asistent hlásil trenérovi (events/quarrel.ts). */
  recentQuarrel?: import("../events/quarrel").RecentQuarrel;
  /**
   * Nesmí hrát: `cards` = zbývající zápasy stopky za karty (`players.suspended_matches`),
   * `coach` = zbývající zápasy vyřazení za trest od trenéra (incident). Chybí = hrát smí.
   */
  suspension?: { cards: number; coach: number };
  /**
   * Zápas druhého druhu pár dní před posledním (pohár ve středu, liga v sobotu). Bez něj
   * Maun den po poháru, kde odehrál hodinu, odepsal „Jakej pohár zase?“ (2026-11-15).
   */
  previousMatch?: { kind: "league" | "cup"; played: boolean; minutes: number; goals: number };
  /** Co mu trenér v SMS slíbil a jak to dopadlo (messaging/coach-commitments.ts). */
  coachCommitments?: CommitmentMemory[];
  /** Co se doslechl o sobě i o ostatních (hearsay/prompt.ts, Kabina má uši). */
  hearsay?: import("../hearsay/prompt").HearsayMemoryLine[];
  /** V tomhle rozhovoru za posledních 24 h už napsal „ozvu se pak“: podruhé to neodkládá. */
  recentlyPostponed?: boolean;
  /** Rozhovor je o vážné věci (stížnost, truc, odmítnutý přestup): odpovídá hned. */
  seriousTopic?: boolean;
  /** Trenér ho právě pozval (na pivo, ať se staví): v odpovědi řekne, jestli přijde (`accepts_invite`). */
  pendingInvite?: { commitmentId: string; kind: "invite_pub" | "invite_talk" };
  lastMatchGoals?: number;
  lastMatchAssists?: number;
  lastMatchRedCard?: boolean;
  lastMatchYellow?: boolean;
  lastMatchRating?: number;
  /** Kolik zápasů po sobě tým vyhrál (kladné) nebo prohrál (záporné). 0 = smíšené. */
  teamStreak?: number;
  /** Kolik zápasů po sobě hráč nastoupil a nedal gól (jen útočníci/záložníci). */
  scorelessRun?: number;

  // optional context
  occupation?: string;
  /** Práci mu přes klub sehnal trenér (`life_context.sponsorJob`, sponsors/player-jobs.ts): název firmy. */
  sponsorJobFirm?: string;
  /** Národnost (`players.nationality`); cizinec píše lámaně, Slovák slovensky. Chybí = Čech. */
  nationality?: string | null;
  /** Mluví i romsky (`life_context.romani`): občas romské slovo, jinak česky. */
  romani?: boolean;
  /** Truc po zatrhnutém přestupu: proč chtěl odejít a co mu trenér už nabídl (unrest-reasons.ts). */
  transferTalk?: TransferTalk;
  /**
   * Právě běžící zranění nebo volno (tabulka injuries). `null` = hráč je fit,
   * `undefined` = volající ho nenačetl a prompt o zdraví mlčí. Bez toho model
   * přikyvoval trenérovi, že byl hráč zraněný, i když nebyl.
   */
  injury?: { description: string; daysLeft: number; volno: boolean; fake: boolean } | null;

  /**
   * Co hráč ví o incidentech v klubu (spec 10b). Načítá volající předem přes
   * `nactiZnalostiHrace`, `loadPlayerSnapshot` je synchronní. `undefined` = nenačteno,
   * prázdné pole = nic neví.
   */
  znalostiIncidentu?: RadekZnalosti[];

  /**
   * Běžící životní situace hráče (spec 4c). Načítá ji volající z `club_incidents`
   * (`status = 'probiha'`, `subject_player_id`), `undefined` = žádná.
   */
  zivotniSituace?: { kind: string; label: string };

  /**
   * Dnešní domluva o váze (postava, část 3): výsledek rozhodla hra předem
   * (`season/weight-talk.ts`), model jen odpoví podle něj. `undefined` = o váze řeč není.
   */
  weightTalk?: "pledge" | "refused";
  /** Co trenérovi v SMS řekl o tréninku a o zápase (attendance-pledge.ts, `life_context`). */
  trainingPledge?: import("./attendance-pledge").TrainingPledge;
  matchPledge?: import("./attendance-pledge").MatchPledge;
  /** Trenér ho přemlouval, ať přijde, a hra rozhodla (persuasion.ts). Jen čerstvé rozhodnutí. */
  persuasion?: import("./persuasion").PersuasionState;
  /** Trenér chtěl, ať to vrátí, zaplatí nebo opraví, a hra rozhodla (incidents/restitution.ts). Jen čerstvé. */
  amendsDecision?: import("../incidents/amends-decision").AmendsDecision;
  /** Pokyn trenéra, na který má hráč odpovědět, jestli ho splní (kolečka, omluva kabině; coach-rules.ts). */
  pendingRequest?: { commitmentId: string; kind: string };

  /**
   * Kdy hráč ve vlákně naposledy sám psal (ISO). Načítá volající přes
   * `loadLastOwnMessageAt`. Kdo před chvílí psal, toho trenérova SMS nevzbudila.
   */
  lastOwnMessageAt?: string;

  /**
   * Naposledy doléčené zranění (`life_context.lastInjury`, zapisuje denní tick). Bez něj
   * hráč na „doufám, že už je ti líp" odepsal „žádné zranění nemám, to si pleteš".
   */
  recentInjury?: { description: string; volno: boolean; fake: boolean };
  /** Trenérovi v posledních dnech volal a ten to nevzal (tabulka missed_calls). */
  missedCall?: { count: number };
  /** V téhle konverzaci nedávno poslal opilou hlasovku. Ať pak nezapírá, že pil. */
  drunkVoiceRecently?: boolean;
  /**
   * Nabídky jiných klubů, které na něj čekají na rozhodnutí trenéra, a jak moc ho lákají.
   * Bez nich hráč trenérovi slíbil „zůstávám, odmítněte to" a po odmítnutí se zlobil.
   */
  /** `joke`: směšná nabídka (transfers/player-interest.ts `isJokeOffer`), hráč ji nebere vážně. */
  pendingOffers?: Array<{ club: string; interest: InterestLevel; joke?: boolean }>;
  /**
   * Je na přestupové listině (na prodej nebo na hostování), `since` = `YYYY-MM-DD`. Trh je
   * veřejný, hráč o tom ví. Bez toho Študlar trenérovi, který ho dal na prodej, psal
   * „Zraněný jsem nebyl, tak proč mě neberete do hry?“ (Výškovice, 8. 10.).
   */
  marketListing?: { kind: "transfer" | "loan"; since: string };
  /**
   * Co mu trenér v SMS oznámil (vyhazov, prodej, policie, páska, plat, nestavění) a jestli se
   * to ve hře stalo (messaging/coach-claims.ts). Neprovedené bere jako výhrůžku.
   */
  coachClaims?: import("./coach-claims").CoachClaimMemory[];
  /** Kluk z U21 trenérovi nedávno napsal, že chce do áčka (multiplayer/wants-first-team.ts). */
  wantsFirstTeam?: boolean;
  /** Cizí skauti, kteří se na něj byli podívat a trenér o nich ví (scouting/scout-sightings.ts). */
  scoutVisits?: import("../scouting/scout-sightings").KnownVisit[];
  /** Pokuty do kasy kabiny za poslední dva týdny a jak dopadly (fines/memory.ts). */
  fines?: import("../fines/memory").FineMemory[];
  /**
   * Odpovídá se zpožděním: `busy` = slíbil, že se ozve po práci, `offline` = zprávu
   * nedostal hned (výpadek modelu). Jen pro odložené zprávy (follow-ups.ts).
   */
  lateReply?: "busy" | "offline";
  /**
   * Co hráč trenérovi v téhle konverzaci naposledy napsal (repetition.ts `loadOwnRecentLines`,
   * nejstarší první). Jde do promptu jako zakázané věty a hlídá se proti nim odpověď.
   * `sentAt`: kdy je poslal (stejné pořadí); starší než 48 h se hlídají jen u dlouhých vět.
   */
  ownRecentLines?: string[] & { sentAt?: string[] };
  /**
   * Jak trenérovi doposud psal: tykal, nebo vykal (address-form.ts `loadCoachAddress`, převažující
   * tvar v jeho SMS). Null nebo chybí = z historie se nepozná, rozhodne věk a id (`coachAddressForm`).
   */
  coachAddress?: "ty" | "vy" | null;
  /**
   * Co se hráči nedávno stalo a skončilo (porod, rodič z nemocnice), s fakty z hry
   * (incidents/life-news.ts `loadRecentLifeEvent`). `kind` je druh situace.
   */
  recentLifeEvent?: { kind: string; fact: string; babyName?: string };
}

export interface AiScenario {
  id: string;
  label: string;
  category: ScenarioCategory;
  expectedTurns: 2 | 3;
  description: string;
  /** Vrací 0 pokud scénář není relevantní, jinak waha (vyšší = vhodnější). */
  weight: (p: PlayerSnapshot) => number;
  /** Ruční rozeslání: v kolik (UTC) hráč píše. Bez něj odpoledne ve 14:00 UTC. */
  writtenAtUtcHour?: number;
  /** Hráč sedí v hospodě, ať text i čas sedí k fotce stolu s pivy. */
  atPub?: boolean;
  /** Hráč trenéra někam zve. Když pozvání přijme, něco se stane (casual-messages.ts). */
  invite?: InviteKind;
}

const w = (cond: boolean, value: number): number => (cond ? value : 0);

export const AI_PLAYER_SCENARIOS: AiScenario[] = [
  // Jen ruční rozeslání z adminu (večerní pozvánka s fotkou z hospody), náhodný spawn ho nevybere.
  {
    id: "pub_invite",
    label: "Pozvánka do hospody",
    category: "personal",
    expectedTurns: 3,
    description:
      "Sedíš večer s partou z týmu v hospodě, je veselo, na stole piva a panáky. Posíláš trenérovi fotku stolu "
      + "a zveš ho, ať se staví, klidně s vtipem nebo s narážkou, že platí rundu. Podle vztahu s trenérem: když je dobrý, "
      + "zveš ho srdečně; když je špatný, spíš ze slušnosti nebo trochu jízlivě. O žádném odehraném zápase, výsledku ani "
      + "tabulce nemluv.",
    weight: () => 0,
    writtenAtUtcHour: 19,
    atPub: true,
    invite: "pub",
  },
  // Jen ruční rozeslání z adminu (opilá hlasovka z hospody, `drunk=1`), náhodný spawn ho nevybere.
  {
    id: "pub_voice",
    label: "Opilá hlasovka z hospody",
    category: "personal",
    expectedTurns: 2,
    description:
      "Sedíš večer s partou z týmu v hospodě, máš v sobě dost piv a nahráváš trenérovi hlasovku. Mluvíš od srdce, jak to "
      + "na opilce chodí, a řekneš mu, jak to mezi vámi vidíš. Podle vztahu s trenérem: když je dobrý, vyznáš se mu, jak je "
      + "dobrej trenér a že za ním stojíš; když je špatný, vyklopíš, co tě na něm štve, klidně sprostě; když je kolem středu, "
      + "řekneš mu narovinu, co bys od něj chtěl. Klidně ho pozvi, ať přijde na pivo. O žádném konkrétním zápase, výsledku "
      + "ani tabulce nemluv.",
    weight: () => 0,
    writtenAtUtcHour: 19,
    atPub: true,
  },
  // Jen ruční rozeslání z adminu (ukázková hlasovka pro všechny), náhodný spawn ho nevybere.
  {
    id: "coach_relationship_voice",
    label: "Co mu chce říct",
    category: "personal",
    expectedTurns: 2,
    description:
      "Hráč se ozývá sám, protože chce trenérovi říct, jak to mezi nimi vidí. Řiď se vztahem s trenérem: když je vysoký, "
      + "ocení ho, poděkuje mu a řekne, že za ním stojí; když je nízký, vyčte mu, co ho na něm štve (že ho nestaví, jak s ním "
      + "jedná, že mu nevěří), klidně ostře; když je kolem středu, řekne mu narovinu, co by od něj chtěl. Konkrétně a osobně. "
      + "Sezóna ještě nezačala: o žádném odehraném zápase, výsledku ani tabulce nemluv. Smíš zmínit jen pondělní první zápas sezóny.",
    weight: () => 0,
  },
  // ───── COMPLAINT ─────
  {
    id: "bench_complaint",
    label: "Stížnost na lavičku",
    category: "complaint",
    expectedTurns: 2,
    description:
      "Hráč je naštvaný, že nedostává herní minuty. Cítí se zbytečný, ptá se proč ho trenér nestaví. Možná to vzdá pokud nedostane jasnou odpověď.",
    // Dokud tým pod současným trenérem nehrál, není mu co vyčítat (coach-tenure.ts).
    weight: (p) =>
      p.lastMatchOutcome === null ? 0 :
      w(p.recentMinutes < 90, 6) +
      w(p.morale < 50, 3) +
      w(p.temper > 60, 2) +
      w(p.workRate > 60, 2),
  },
  {
    id: "training_complaint",
    label: "Stížnost na trénink",
    category: "complaint",
    expectedTurns: 2,
    description:
      "Hráč si stěžuje, že trénink je moc tvrdý / monotónní / nudný. Chce vědět, jestli to dává smysl. Naštvaný, ironický.",
    weight: (p) =>
      w(p.temper > 65, 4) +
      w(p.workRate < 50, 2) +
      w(p.alcohol > 60, 2) +
      w(p.condition < 50, 2),
  },
  {
    id: "team_chemistry",
    label: "Konflikt se spoluhráčem",
    category: "complaint",
    expectedTurns: 3,
    description:
      "Hráč si stěžuje na konkrétního spoluhráče, že se s ním nedá hrát, je arogantní, nemaká, nebo žárlí. Chce, aby trenér něco udělal.",
    weight: (p) =>
      w(p.aggression > 60, 3) +
      w(p.temper > 60, 3) +
      w(p.leadership > 50, 2),
  },
  {
    id: "position_complaint",
    label: "Nesedí pozice",
    category: "complaint",
    expectedTurns: 2,
    description:
      "Hráč si myslí, že hraje na špatné pozici. Cítí, že by byl lepší jinde. Argumentuje svými přednostmi.",
    weight: (p) =>
      p.lastMatchOutcome === null ? 0 :
      w(p.recentRatingAvg < 6.4 && p.recentMinutes > 90, 4) +
      w(p.leadership > 50, 2),
  },

  // ───── POSITIVE ─────
  {
    id: "praise_after_win",
    label: "Poděkování po výhře",
    category: "positive",
    expectedTurns: 2,
    description:
      "Hráč je nadšený z poslední výhry, děkuje trenérovi za důvěru a taktiku. Pozitivní, energický.",
    // Jen po skutečné výhře — dřív se scénář spouštěl podle nálady a hráč pak
    // gratuloval k vítězství, které se nekonalo.
    weight: (p) =>
      p.lastMatchOutcome !== "win" ? 0 :
      w(p.morale > 65, 4) +
      w(p.recentRatingAvg > 6.8, 3) +
      w(p.leadership > 55, 2) +
      w(p.playedLastMatch !== false, 2) +
      w(p.coachRelationship > 60, 2),
  },
  {
    id: "form_excitement",
    label: "Nadšení z formy",
    category: "positive",
    expectedTurns: 2,
    description:
      "Hráč cítí, že je v životní formě. Chce, aby to trenér věděl, sdílí radost. Možná navrhuje, že zvládne i víc minut.",
    weight: (p) =>
      w(p.condition > 75 && p.morale > 60, 4) +
      w(p.recentRatingAvg > 7.0, 3),
  },
  {
    id: "thanks_for_chance",
    label: "Díky za první šanci",
    category: "positive",
    expectedTurns: 2,
    description:
      "Mladý/náhradní hráč dostal poprvé šanci a chce poděkovat. Přiznává, že byl nervózní, slibuje, že nezklame.",
    // Jen kdo v posledním zápase opravdu nastoupil. Minuty za 30 dní to nepoznají:
    // hráč pak děkoval „za šanci v posledním zápase, i když jsem nehrál" (2026-10-21).
    weight: (p) =>
      p.playedLastMatch !== true ? 0 :
      w(p.age <= 22 && p.recentMinutes > 30 && p.recentMinutes < 200, 5) +
      w(p.coachRelationship < 60, 2),
  },

  // ───── PERSONAL ─────
  {
    id: "family_problem",
    label: "Problém v rodině",
    category: "personal",
    expectedTurns: 3,
    description:
      "Hráč se svěřuje se starostí doma: hádka s partnerkou, rekonstrukce baráku, starosti s hospodářstvím. Žádá o pochopení, případně pauzu nebo volno na zápas. Když máš v bloku svých starostí uvedenou životní situaci, mluv o ní a nic jiného si nevymýšlej.",
    weight: (p) =>
      w(p.age >= 25, 3) +
      w(p.coachRelationship > 55, 2) +
      w(p.morale < 55, 2),
  },
  {
    id: "injury_concern",
    label: "Bolavé tělo",
    category: "personal",
    expectedTurns: 2,
    description:
      "Hráč má bolesti, natažený sval, otok kolena, narážený kotník. Není zraněný, ale ptá se, jestli má hrát zápas, nebo radši šetřit. Chce upřímnou radu.",
    weight: (p) =>
      w(p.condition < 60, 4) +
      w(p.age > 30, 3) +
      w(p.workRate > 60, 2),
  },
  {
    id: "personal_milestone",
    label: "Osobní událost",
    category: "personal",
    expectedTurns: 2,
    description:
      "Hráč má v životě milník: svatba, kulaté narozeniny, povýšení v práci, dostavěný barák. Sdílí radost, možná zve trenéra na oslavu, nebo žádá volno. Když máš v bloku svých starostí uvedenou životní situaci, mluv o ní a nic jiného si nevymýšlej.",
    weight: (p) =>
      w(p.age >= 24 && p.age <= 35, 3) +
      w(p.coachRelationship > 50, 2) +
      w(p.morale > 55, 2),
  },
  {
    id: "alcohol_struggle",
    label: "Boj s flaškou",
    category: "personal",
    expectedTurns: 3,
    description:
      "Hráč přiznává, že to s pivem přehnal. Buď se kaje a slibuje zlepšení, nebo naopak hájí hospodu jako součást vesnického fotbalu. Záleží na temperamentu.",
    weight: (p) =>
      w(p.alcohol > 70, 5) +
      w(p.condition < 55, 2) +
      w(p.discipline < 40, 2),
  },

  // ───── TRANSFER ─────
  {
    id: "transfer_rumor",
    label: "Ozval se jiný klub",
    category: "transfer",
    expectedTurns: 3,
    description:
      "Hráče oslovil jiný klub z okresu. Říká to trenérovi z respektu, ptá se, jestli má jít na schůzku. Záleží mu na trenérově názoru, hlavně pokud je vztah dobrý.",
    weight: (p) =>
      w(p.recentRatingAvg > 6.8 && p.age < 30, 4) +
      w(p.morale < 50, 3) +
      w(p.patriotism < 60, 2),
  },
  {
    id: "agent_call",
    label: "Tlak agenta",
    category: "transfer",
    expectedTurns: 3,
    description:
      "Hráče přemlouvá agent / kamarád z jiné vesnice, aby šel jinam. On sám si není jistý, hledá u trenéra ujištění. Buď chce slyšet 'jsi pro mě klíčový', nebo 'běž'.",
    weight: (p) =>
      w(p.age >= 22 && p.age <= 32, 3) +
      w(p.morale < 55, 3) +
      w(p.coachRelationship < 55, 2),
  },
  {
    id: "loyalty_pledge",
    label: "Přísaha věrnosti",
    category: "transfer",
    expectedTurns: 2,
    description:
      "Hráč chce trenérovi vyloženě říct, že nikam nejde. Slibuje, že tu zůstane a pomůže klubu. Vesnický patriot, hrdý na klub.",
    weight: (p) =>
      w(p.patriotism > 75, 5) +
      w(p.coachRelationship > 65, 3) +
      w(p.age >= 28, 2),
  },
  // ───── REAKCE NA KONKRÉTNÍ ZÁPAS ─────
  {
    id: "goal_pride",
    label: "Radost z gólu",
    category: "positive",
    expectedTurns: 2,
    description:
      "Hráč se v posledním zápase trefil a má z toho radost. Zmíní gól, poděkuje za šanci nebo za nahrávku. Sebevědomý, ale ne namyšlený, je to vesnický fotbal, ne liga mistrů.",
    weight: (p) =>
      (p.lastMatchGoals ?? 0) < 1 ? 0 :
      w(true, 6) + w((p.lastMatchGoals ?? 0) >= 2, 4) + w(p.morale > 50, 2),
  },
  {
    id: "red_card_apology",
    label: "Omluva za červenou",
    category: "personal",
    expectedTurns: 2,
    description:
      "Hráč dostal v posledním zápase červenou kartu a ví, že nechal tým v deseti. Omlouvá se, podle povahy buď upřímně a zkroušeně, nebo se vymlouvá na rozhodčího a soupeře.",
    weight: (p) =>
      !p.lastMatchRedCard ? 0 :
      w(true, 9) + w(p.discipline > 55, 2) + w(p.temper > 65, 2),
  },
  {
    id: "losing_streak_frustration",
    label: "Frustrace ze série proher",
    category: "complaint",
    expectedTurns: 3,
    description:
      "Tým prohrává zápas za zápasem a hráč to už nemůže vydýchat. Ptá se, co s tím trenér udělá, chce změnu tréninku, sestavy nebo taktiky. Frustrovaný, ale ne urážlivý.",
    weight: (p) =>
      (p.teamStreak ?? 0) > -2 ? 0 :
      w(true, 5) + w(Math.abs(p.teamStreak ?? 0) >= 3, 4) + w(p.leadership > 55, 3) + w(p.morale < 55, 2),
  },
  {
    id: "winning_streak_hype",
    label: "Jedeme šňůru",
    category: "positive",
    expectedTurns: 2,
    description:
      "Tým vyhrává zápas za zápasem a hráč je nabuzený. Věří, že se dá pomýšlet výš, chválí partu v kabině. Nadšený, ale nohama na zemi.",
    weight: (p) =>
      (p.teamStreak ?? 0) < 2 ? 0 :
      w(true, 5) + w((p.teamStreak ?? 0) >= 3, 4) + w(p.morale > 55, 2),
  },
  {
    id: "loss_self_blame",
    label: "Vyčítá si prohru",
    category: "personal",
    expectedTurns: 2,
    description:
      "Tým prohrál a hráč má pocit, že za to může on, špatný výkon, zkažená šance, chyba u gólu. Hledá u trenéra buď povzbuzení, nebo si chce sypat popel na hlavu.",
    weight: (p) =>
      p.lastMatchOutcome !== "loss" || p.playedLastMatch === false ? 0 :
      w(true, 4) + w((p.lastMatchRating ?? 7) < 6.0, 5) + w(p.workRate > 60, 2),
  },
  {
    id: "watched_from_bench",
    label: "Koukal na to z lavičky",
    category: "complaint",
    expectedTurns: 2,
    description:
      "Hráč zápas prosedel na lavičce a tým prohrál. Je přesvědčený, že kdyby dostal šanci, bylo by to jinak. Naléhá, ale drží se v mezích slušnosti.",
    weight: (p) =>
      // Jen kdo opravdu seděl na lavičce: omluvený nebo zraněný hráč by trenérovi vyčítal zápas, na který nemohl.
      p.lastMatchOutcome !== "loss" || p.playedLastMatch !== false
        || (p.lastMatchSquad !== undefined && p.lastMatchSquad !== "bench") ? 0 :
      w(true, 5) + w(p.recentMinutes < 90, 3) + w(p.temper > 55, 2),
  },
  {
    id: "assist_teamwork",
    label: "Pochvala spoluhráči",
    category: "positive",
    expectedTurns: 2,
    description:
      "Hráč v posledním zápase asistoval u gólu a chce vyzdvihnout spolupráci s konkrétním spoluhráčem. Jmenuj VÝHRADNĚ hráče ze seznamu spoluhráčů v kontextu.",
    weight: (p) =>
      (p.lastMatchAssists ?? 0) < 1 ? 0 :
      w(true, 5) + w(p.leadership > 50, 2),
  },

  {
    // Vlákno otevírá routes/messaging.ts, když trenér napíše hráči, který trucuje, že nejel
    // na zápas (multiplayer/left-out.ts). První zpráva vlákna je jeho naštvaná SMS.
    // weight 0 → nikdy se nevylosuje náhodně.
    id: "left_out",
    label: "Nejel na zápas",
    category: "complaint",
    expectedTurns: 3,
    description:
      "Trenér tě nedávno nevzal na zápas, nebyl jsi ani na lavičce, a ty jsi mu to naštvaně napsal (tvoje první zpráva). Na TEN zápas jsi byl zdravý, bez stopky a bez omluvenky (jestli jsi pak na nějakém dalším chyběl kvůli sobě, říkají fakta níž, a to si pamatuješ), takže když trenér tvrdí, že jsi hrát nemohl, nepřikyvuj mu a ohraď se. Trucuješ a na tréninky teď nechodíš. Chceš vědět, proč jsi nejel a jestli s tebou trenér ještě počítá. Když ti to rozumně vysvětlí, ocení tě nebo ti slíbí férovou šanci, postupně se uklidníš a řekneš, že na trénink zase přijdeš. Když tě odbyde, zesměšní nebo ti jen vyhrožuje, naštveš se víc a na trénink dál nepůjdeš. Nevymýšlej si jména spoluhráčů, která nejsou v první zprávě.",
    weight: () => 0,
  },
  {
    // Spouští se VÝHRADNĚ z offer-rejection-impact (odmítnutá nabídka, o kterou hráč stál).
    // weight 0 → nikdy se nevylosuje náhodně.
    id: "rejected_offer",
    label: "Zatrhnutý přestup",
    category: "transfer",
    expectedTurns: 2,
    description:
      "Trenér právě odmítl přestupovou nabídku od jiného klubu, o kterou hráč STÁL (klub je v první zprávě hráče). Částka nabídky je odstupné pro trenérův klub, hráč z ní nic nedostane. Hráč je naštvaný a chce vysvětlení. Podle trenérovy reakce se buď uklidní (vysvětlení, ocenění, slib), nebo se naštve ještě víc (odbytí, ignorace, arogance). Nechce slyšet výmluvy, chce respekt.",
    weight: () => 0,
  },
  {
    // Spouští se VÝHRADNĚ z incidents/krivda.ts den po obvinění, které hráč zapřel.
    // Píše vinný i nevinný, aby se podle vlákna nedal poznat nevinný. weight 0 → nikdy náhodně.
    id: "krivde_obvineny",
    label: "Křivé obvinění",
    category: "personal",
    expectedTurns: 2,
    description:
      "Trenér tě včera obvinil z průšvihu v klubu (co se stalo, je v tvé první zprávě) a ty tvrdíš, že jsi to nebyl. Jsi dotčený a chceš, aby to trenér uznal. Když se omluví nebo ti uvěří, uklidníš se. Když tě odbude nebo si dál stojí za svým, naštveš se. Nikoho jiného neobviňuj a nic nového o tom průšvihu si nevymýšlej.",
    weight: () => 0,
  },
  {
    // Spouští se VÝHRADNĚ z incidents/situace-db.ts při vzniku situace `dluhy`.
    // weight 0 → nikdy náhodně. O penězích rozhoduje trenér tlačítkem, ne model.
    id: "zadost_o_zalohu",
    label: "Prosba o zálohu",
    category: "personal",
    expectedTurns: 2,
    description:
      "Dostal ses do dluhů a požádal jsi trenéra o zálohu na mzdu (první zprávu už jsi poslal). Vysvětli, proč to potřebuješ, a drž se u peněz zkrátka. NEVYMÝŠLEJ si částku, termín ani sliby o splácení, o tom rozhoduje trenér v klubu. Když odmítne, přijmi to a nehádej se dlouho.",
    weight: () => 0,
  },
  {
    // Vlákno zakládá messaging/coach-initiated.ts, když trenér napíše hráči sám od sebe.
    // Další výměny obsluhuje handleAiPlayerReply a scénář hledá podle id: bez tohohle
    // záznamu se vlákno na druhou zprávu trenéra zavřelo bez odpovědi. weight 0 → nikdy náhodně.
    id: "coach_initiated",
    label: "Trenér napsal sám",
    category: "personal",
    expectedTurns: 2,
    description:
      "Trenér ti napsal sám od sebe, ty jsi o nic nežádal. Odpovídej na to, co ti píše, a drž se tématu, které nadhodil. NEVYMÝŠLEJ si vlastní stížnost ani žádost.",
    weight: () => 0,
  },
  // Kabina má uši (hearsay/messages.ts): hráč se doslechl, co o něm trenér řekl jinému.
  // Konkrétní větu, komu ji trenér napsal a kdo to hráči řekl, přidává k popisu doručení.
  // weight 0 → náhodný spawn je nevybere.
  {
    id: "heard_criticism",
    label: "Slyšel, co o něm trenér říkal",
    category: "complaint",
    expectedTurns: 3,
    description:
      "Od spoluhráče ses dozvěděl, co o tobě trenér napsal někomu jinému. Jsi dotčený, chceš to slyšet do očí. Řekni, od koho to víš.",
    weight: () => 0,
  },
  {
    id: "heard_decision",
    label: "Rozhodnutí na jeho úkor slyšel od jiných",
    category: "complaint",
    expectedTurns: 3,
    description:
      "Od spoluhráče ses dozvěděl rozhodnutí trenéra na tvůj úkor. Mrzí tě, že ti to neřekl sám. Řekni, od koho to víš.",
    weight: () => 0,
  },
  {
    id: "heard_praise",
    label: "Slyšel, že ho trenér chválil",
    category: "casual",
    expectedTurns: 2,
    description:
      "Kluci ti řekli, že tě trenér chválil. Potěšilo tě to, poděkuj po svém, klidně s vtipem.",
    weight: () => 0,
  },
  // Přestup kamaráda, bráchy, rivala nebo konkurenta na postu (hearsay/transfers.ts, spec 3b).
  {
    id: "transfer_reaction_bad",
    label: "Štve ho přestup",
    category: "complaint",
    expectedTurns: 3,
    description:
      "Klub prodal nebo koupil hráče a týká se to tebe (co přesně, máš v CO ZNÁŠ). Mrzí tě to nebo tě to štve. Napiš to trenérovi po svém.",
    weight: () => 0,
  },
  {
    id: "transfer_reaction_good",
    label: "Těší ho přestup",
    category: "casual",
    expectedTurns: 2,
    description:
      "Klub prodal nebo koupil hráče a tebe to těší (co přesně, máš v CO ZNÁŠ). Napiš to trenérovi po svém, klidně s vtipem.",
    weight: () => 0,
  },
];

/**
 * Vážený výběr scénáře pro daného hráče.
 * Vrací null pokud žádný scénář nemá kladnou váhu.
 */
export function pickScenarioForPlayer(
  player: PlayerSnapshot,
  rng: () => number,
): AiScenario | null {
  // Hráč s aktivním transferovým trucem řeší přestup přes unrest-talk flow —
  // AI transfer scénáře by se s ním dublovaly, proto je vynecháme.
  const hasTransferUnrest = ((player as PlayerSnapshot & { transferUnrest?: number }).transferUnrest ?? 0) >= 40;
  const candidates = AI_PLAYER_SCENARIOS.map((s) => ({
    scenario: s,
    weight: hasTransferUnrest && s.category === "transfer" ? 0 : Math.max(0, s.weight(player)),
  })).filter((c) => c.weight > 0);

  if (candidates.length === 0) return null;

  const total = candidates.reduce((sum, c) => sum + c.weight, 0);
  let pick = rng() * total;
  for (const c of candidates) {
    pick -= c.weight;
    if (pick <= 0) return c.scenario;
  }
  return candidates[candidates.length - 1].scenario;
}

export function getScenarioById(id: string): AiScenario | null {
  return AI_PLAYER_SCENARIOS.find((s) => s.id === id) ?? CASUAL_TOPICS.find((s) => s.id === id) ?? null;
}

/**
 * Proč hráč ví, že nejede (multiplayer/left-out.ts `NotCountedOn`): je na přestupové listině,
 * nabízí ho trenér na hostování, nebo mu trenér napsal, že s ním nepočítá.
 */
const LEFT_OUT_KNOWN_REASONS: Record<string, string> = {
  on_market: "Jsi na přestupové listině, trenér tě chce prodat, a proto tě na zápasy nebere. Víš to.",
  on_loan: "Trenér tě nabízí na hostování do jiného klubu, a proto tě na zápasy nebere. Víš to.",
  told_out: "Trenér ti sám napsal, že s tebou nepočítá, a proto tě na zápasy nebere. Víš to.",
};

/** Kluk z U21, který si myslí, že už má na áčko (multiplayer/wants-first-team.ts). Nominace se ho netýká. */
const WANTS_FIRST_TEAM = "Hraješ za dorost (U21) a myslíš si, že už máš na áčko. Nedávno jsi to trenérovi napsal (tvoje první zpráva), "
  + "trucuješ a na tréninky dorostu teď nechodíš. Chceš slyšet, kdy tě trenér vezme k áčku, nebo co ti k tomu ještě chybí. "
  + "Když ti to rozumně vysvětlí, ocení tě nebo ti slíbí místo v áčku či aspoň na jeho lavičce, postupně se uklidníš a řekneš, "
  + "že na trénink zase přijdeš. Když tě odbyde, zesměšní nebo ti jen vyhrožuje, naštveš se víc a na trénink dál nepůjdeš. "
  + "Nevymýšlej si zápasy áčka ani jména spoluhráčů, která nejsou v první zprávě.";

/**
 * Scénář trucového vlákna po nenominaci podle důvodu. Hráč na listině, na hostování nebo
 * kterému trenér řekl, že s ním nepočítá, ví, proč nejede: neptá se na to (lokální E2E 22. 11.:
 * Bílý po SMS „Na prodej se holt nehraje“ hned „Řekni rovnou, proč mě nebereš na zápasy“).
 * Bez známého důvodu původní popis.
 */
export function leftOutScenario(reason: string | null | undefined): AiScenario | null {
  const base = getScenarioById("left_out");
  if (base && reason === "wants_first_team") return { ...base, label: "Chce do áčka", description: WANTS_FIRST_TEAM };
  const known = reason ? LEFT_OUT_KNOWN_REASONS[reason] : undefined;
  if (!base || !known) return base;
  return {
    ...base,
    description: "Trenér tě nedávno nevzal na zápas, nebyl jsi ani na lavičce, a ty jsi mu to trucovitě napsal (tvoje první zpráva). "
      + `${known} NEPTEJ se ho, proč nejedeš, ani jestli s tebou počítá. Trucuješ a na tréninky teď nechodíš. `
      + "Mrzí tě, jak se s tebou zachází, a chceš vědět, co s tebou bude dál. Když s tebou trenér jedná slušně a na rovinu, "
      + "postupně se uklidníš a řekneš, že na trénink zase přijdeš. Když tě odbyde, zesměšní nebo ti jen vyhrožuje, naštveš se víc "
      + "a na trénink dál nepůjdeš. Nevymýšlej si jména spoluhráčů, která nejsou v první zprávě.",
  };
}
