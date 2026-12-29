/** Typy odpovědí API grémia soutěže. Sdílené mezi stránkou a jejími panely. */

import type { OlderPlayer, OlderPlayerRef } from "@/lib/u21-older-players";

export interface Rules {
  win_bonus: number; draw_bonus: number; place_top: number; place_decay: number;
  place_floor: number; entry_fee: number; referee_fee: number; fine_mult: number;
  interleague_fee_pct: number; ban_own_owner_transfers: number;
  levy_concession_pct: number; levy_gate_pct: number;
  levy_transfer_pct: number; levy_cup_pct: number;
  fine_referee_abuse: number; fine_admin: number; fine_rule: number;
  min_pitch_condition: number; squad_min: number; squad_max: number;
  min_coach_licence: number;
  ban_betting: number; levy_bet_pct: number;
  bet_max_stake: number; bet_max_payout: number;
  /** Žádost o dotaci pro vlastní klub jen jednou za sezónu (1 = platí). */
  grant_once_per_season: number;
  /** Kolik smí komisař za sezónu utratit za školení rozhodčích. */
  referee_training_budget: number;
  /** Kolik procent dospělé odměny za stejné místo bere U21. */
  u21_reward_pct: number;
  /** Prémie, o kterou se kluby dělí podle minut hráčů do 18 let v U21. */
  u21_minutes_pot: number;
}

export type ProposalUnit = "czk" | "pct" | "switch" | "ratio" | "count" | "licence";

export interface ProposalKind {
  kind: string; label: string; gesce: string; majority: number;
  min: number | null; max: number | null; nextSeason: boolean; current: number | null;
  unit: ProposalUnit;
  note: string | null;
  counted: [string, string, string] | null;
}

export interface Official {
  role: string; roleLabel: string; teamId: string; teamName: string;
  managerName: string | null; coachIsAi?: boolean; status: string;
}

export interface RoleSlot {
  role: string; label: string;
  /** 4. pád — „napiš generálnímu sekretáři", ne „na generální sekretář". */
  labelAkuzativ: string;
  agenda: string; powers: string[];
  /** Na funkci se letos ještě nevolilo: kdy se bude. */
  firstVote: "meeting" | "season" | null;
  holder: { teamId: string; teamName: string; managerName: string | null; coachIsAi?: boolean; status: string } | null;
}

export interface State {
  league: {
    id: string; name: string; district: string; level: string;
    seasonNumber: number; sponsoredName: string | null;
  };
  /**
   * Soutěž, jejíž pokladnu stav ukazuje (balance, freeBalance, subsidy, …).
   * Grémium (`league`) je okresní, pokladna je ale per soutěž, ledger se čte přes tohle id.
   */
  ownLeague?: { id: string; name: string; level: string; treasuryOpen: boolean };
  /** Soutěže, které grémium vede, řídící první (přebor, III. třída). */
  districtLeagues?: Array<{ id: string; name: string; level: string }>;
  enabled: boolean;
  threshold: number;
  /** Lidské kluby celého okresu (všech soutěží grémia). */
  humanClubs: number;
  /** Kluby soutěže, jejíž pokladnu stav ukazuje. */
  totalClubs: number;
  /** Kluby všech soutěží grémia. */
  districtTotalClubs?: number;
  balance: number;
  freeBalance: number;
  outstanding: { placement: number; u21Placement: number; u21Minutes: number; bonus: number; referees: number; total: number };
  playedMatches: number;
  subsidy: number;
  rules: Rules;
  /** Vyplácejí se odměny U21 už letos? Když ne, začnou příští sezónu. */
  u21Stakes: boolean;
  /** Co bude platit příští sezónu, až se přijaté návrhy promítnou. */
  nextRules: Rules;
  projection: {
    cost: { placement: number; u21Placement: number; u21Minutes: number; bonus: number; referees: number; training?: number; total: number };
    income: number; projected: number; ok: boolean;
  };
  voters: number;
  activeVoters: number;
  quorumNeeded: number;
  officials: Official[];
  roles: RoleSlot[];
  presidentTeamId: string | null;
  presidentUsedSuspend: number;
  proposalKinds: ProposalKind[];
  deposit: number;
}

export interface Proposal {
  id: string; kind: string; title: string; body: string; gesce: string;
  status: string; majority: number;
  payload: { value?: number; from?: number; budgetNote?: string | null; amount?: number };
  proposedByTeamId: string; proposerName: string | null;
  targetTeamId?: string | null;
  evidence?: string | null;
  defence?: string | null;
  createdAt: string; openedGameDate: string; closedGameDate: string | null;
  effectiveFromSeason: number | null;
  resultNote: string | null;
  myAnswer: string | null;
  castCount: number;
  tally: { pro: number; proti: number; zdrzel: number } | null;
  voters: Array<{ teamId: string; teamName: string; answer: string }> | null;
}

export interface Election {
  id: string; role: string; roleLabel: string; status: string;
  winnerTeamId: string | null; winnerName: string | null; winnerManager: string | null;
  votesCast: number; resultNote: string | null;
  candidates: Array<{ teamId: string; teamName: string; managerName: string | null }>;
  myVote: string | null;
}

export interface LedgerEntry {
  id: string; type: string; amount: number; balance_after: number | null;
  description: string; team_id: string | null; team_name: string | null; game_date: string;
}

export interface Meeting {
  id: string; gameDate: string; seasonNumber: number; closed: number; passed: number;
  balanceAfter: number | null;
  attendance: { voters?: number; active?: number; quorum?: number };
  items: Array<{
    kind?: string; title: string; status: string;
    pro?: number; proti?: number; zdrzel?: number;
    resultNote?: string | null;
  }>;
}

export interface EvidenceItem { kind: string; label: string; detail: string }

export interface DisciplineTarget {
  teamId: string; teamName: string;
  managerName: string | null;
  /** Trenér AI klubu: k jménu patří odznak s robotem. */
  coachIsAi?: boolean;
  managerAvatar: Record<string, unknown> | null;
  evidence: EvidenceItem[];
}

export interface Sanction {
  id: string; teamId: string; teamName: string; managerName: string | null; coachIsAi?: boolean;
  kind: string; amount: number; reason: string; evidence: string | null;
  issuedBy: string; status: string; gameDate: string;
}

/** Stav hřišť soutěže; limit 0 znamená, že se hřiště nehlídají. */
export interface PitchData { limit: number; teams: PitchRow[] }

export interface PitchRow {
  teamId: string; teamName: string;
  pitch: number | null; capacity: number | null;
  /** Je pod hranicí, kterou si soutěž odhlasovala. */
  breaches: boolean;
}

export interface DisciplineData {
  offences: Array<{ kind: string; label: string; evidenceLabel: string; majority: number; freeText: boolean }>;
  limits: { min: number; max: number; chairLimit: number };
  targets: DisciplineTarget[];
  sanctions: Sanction[];
}

export interface RefereeRow {
  refereeId: string; name: string; archetype: string;
  matches: number; avgGrade: number | null; banned: boolean; flagged: boolean;
  /** Má stopku, která zasahuje do nejbližšího kola. */
  paused: boolean;
  /** Poslední kolo stopky, i té, která teprve začne. */
  pausedUntil: number | null;
  /** Důvod stopky. */
  pausedFor: string | null;
  /** Důvod vyškrtnutí; `voted` = rozhodlo hlasování, ne komisař sám. */
  ban: { reason: string; voted: boolean } | null;
  /** Přeřazený na U21: `played` a `average` jsou poslední zápasy, které rozhodují o návratu. */
  u21: { untilWeek: number; reason: string; played: number; average: number | null } | null;
  experience: number;
  /** null v okrese, který ještě neměl komisaře rozhodčích. */
  licence: string | null;
  /** Vyšší licence, na kterou má a komisař mu ji ještě nedal. */
  nextLicence: string | null;
  /** Letošní kurz, ať běží, nebo už skončil. */
  course: { kind: CourseKind; label: string; status: string; change: number; endsAt: string } | null;
  /** Důvěru a přínos kurzů posílá server jen komisaři. */
  trust?: { value: number; reason: string; refuses: boolean };
  gains?: Record<CourseKind, number>;
}

export type CourseKind = "rules" | "fitness" | "emotions";

export interface RefereeTraining {
  /** Platí v okrese licence? */
  licensed: boolean;
  budget: number; spent: number; price: number; days: number;
  maxRunning: number; running: number;
  /** `gain` je základ bez vlivu důvěry, ten má každý sudí v `gains`. */
  kinds: Array<{ kind: CourseKind; label: string; gain: number }>;
}

/** Nejbližší kolo, které je obsazené a ještě se nehrálo. */
export interface RefereeRound {
  calendarId: string; gameWeek: number; matches: number; scheduledAt: string;
}

/** Jeden zápas kola i s tím, kdo ho dostal. */
export interface DelegatedMatch {
  matchId: string;
  homeTeamId: string; homeTeamName: string;
  awayTeamId: string; awayTeamName: string;
  refereeId: string | null; refereeName: string | null;
  archetype: string | null; avgGrade: number | null;
  /** Los určil někoho jiného a komisař ho vyměnil. */
  swapped: boolean;
  swapReason: string | null;
}

/** Sudí, který v ten den nikde nepíská — použitelný jako náhrada. */
export interface FreeReferee {
  refereeId: string; name: string; archetype: string; avgGrade: number | null; licence: string | null;
}

export interface RefereeData {
  minList: number; canBan: boolean; banReason: string | null; usable: number;
  referees: RefereeRow[];
  training: RefereeTraining;
  round: RefereeRound | null;
  delegation: DelegatedMatch[];
  freeReferees: FreeReferee[];
  swapsUsed: number; maxSwaps: number;
  pauseWeeks: number; maxPauses: number; minForRound: number;
  canPause: boolean; pauseReason: string | null;
  /** Den, od kdy stopka půjde dát, když teď čeká na los. */
  pauseFrom: string | null;
  /** Přeřazení na U21: proč teď nejde, která kola by zabralo a kdy se sudí vrátí dřív. */
  u21: {
    blocked: string | null; remaining: number; matches: number; grade: number;
    window: { fromWeek: number; untilWeek: number; untilAt: string; rounds: number } | null;
  };
}

export interface BoardMessage {
  id: string; teamId: string; senderName: string; senderRole: string;
  body: string; sentAt: string; targetRole?: string | null;
}

export interface BoardData {
  seat: { role: string; roleLabel: string; status: string } | null;
  messages: BoardMessage[];
  /** Veřejná nástěnka — vidí ji každý klub, i ten bez funkce. */
  publicMessages: BoardMessage[];
  /** Smí tenhle klub na nástěnku psát? (jen kluby s hlasovacím právem) */
  canPost: boolean;
  /** Soukromé vzkazy odborům, už ořezané na to, co smíš vidět. */
  inbox: Record<string, BoardMessage[]>;
  unread: number;
  maxLength: number;
}

export interface SponsorOffer {
  id: string; name: string; amount: number; seasons: number;
  tier: "mistni" | "okresni" | "regionalni";
  conditions: string[]; status: string;
}

export interface SponsorData {
  gatekeeperTeamId: string | null;
  current: {
    name: string; amount: number; satisfaction: number;
    untilSeason: number | null; originalName: string | null;
  } | null;
  offers: SponsorOffer[];
}

export interface GrantsData {
  freeBalance: number;
  min: number; max: number; surplusMaxPct: number;
  /** Žádost o dotaci pro vlastní klub: strop, nejkratší odůvodnění a druhy. Starší API je neposílá. */
  ownMax?: number; ownNoteMin?: number; ownKinds?: string[];
  /** Grémium odsouhlasilo „žádost jen jednou za sezónu“ a klub už letos žádal: důvod, proč to nejde. */
  ownBlocked?: string | null;
  pitchThreshold: number;
  kinds: Array<{ kind: string; label: string; targeted: boolean; seasonEnd: boolean }>;
  teams: Array<{
    teamId: string; teamName: string; managerName: string | null; coachIsAi?: boolean;
    vMinusu: boolean; hristePodHranici: boolean;
  }>;
}

interface CaseBase {
  id: string; kind: "u21_older_players";
  /** Klub, kterého se případ týká. */
  team: { id: string; name: string };
}

/** Případ, o kterém se rozhoduje. Vidí ho jen ten, kdo rozhoduje, a klub, který žádá. */
export interface OpenCase extends CaseBase {
  /** Poslední den, kdy jde rozhodnout (YYYY-MM-DD). */
  decideBy: string;
  clubComment: string | null;
  canDecide: boolean;
  details: { available: number; youngInFirstTeam: number; players: OlderPlayer[] };
}

export interface DecidedCase extends CaseBase {
  /** `closed` = nebylo už co povolit, proč, říká `reason`. */
  status: "granted" | "rejected" | "closed";
  decidedGameDate: string;
  /** null = nikdo se do lhůty nevyjádřil. */
  decidedBy: { teamId: string; teamName: string; managerName: string | null } | null;
  asPresident: boolean;
  reason: string | null;
  details: { players: OlderPlayerRef[]; untilWeek: number | null };
}

export interface CasesData { open: OpenCase[]; decided: DecidedCase[] }
