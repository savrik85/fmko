"use client";

/**
 * Grémium soutěže — samospráva ligy.
 *
 * Čtyři hlavní záložky: Zasedání (program po odborech), Pokladna, Vedení, Zápisy.
 * Program se dělí po odborech, protože každý má svou agendu i svého předsedu —
 * návrh na pokutu nemá co dělat v hospodářské komisi.
 *
 * Stavěno na mobil: nic se nescrolluje do strany, akce jsou přes celou šířku,
 * dlouhá jména se lámou a portréty drží poměr i v úzkém sloupci.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTeam } from "@/context/team-context";
import { overlapNote, sameRuleOpen } from "@/lib/proposal-overlap";
import { apiAction, apiFetch } from "@/lib/api";
import { Button, EntityLink, ListCard, ListRow, Modal, Tabs, useTabParam, PageLoading } from "@/components/ui";
import { LICENCE_LEVELS, licenceLabel } from "@okresni-masina/shared";
import {
  Empty, FIRST_VOTE, GOLD, OpenProposalNote, PersonLine, Portrait, Row, StatusPill, czk, lowerFirst, plural, signed,
} from "./ui";
import { GrantsPanel, OdborInbox, PokladnaPanel, SponsorPanel, VedeniPanel, ZapisyPanel } from "./panels";
import { GremiumVyveska } from "@/components/dashboard/gremium-vyveska";
import { triggerMenuBadgesRefresh } from "@/hooks/use-menu-badges";
import { DisciplinePanel } from "./discipline";
import { RefereesPanel } from "./referees-panel";
import { IntegrityPanel } from "./integrity-panel";
import { CasesPanel } from "./cases-panel";
import type {
  BoardData, CasesData, DisciplineData, Election, LedgerEntry, Meeting, Proposal, ProposalKind,
  GrantsData, RefereeData, SponsorData, State,
} from "./types";

const TAB_KEYS = ["zasedani", "pokladna", "vedeni", "zapisy"] as const;

/** Pořadí určuje pořadí podzáložek. „zadna" je koš pro návrhy mimo gesce. */
const GESCE_ORDER = ["soutez", "hospodarska", "disciplinarni", "rozhodcich", "integrita", "u21", "zadna"] as const;
/** `auto` = v adrese žádný odbor není: otevře se ten, který klub vede, jinak sekretář. */
const DEPARTMENT_KEYS = ["auto", ...GESCE_ORDER] as const;

/**
 * Záložky nesou jméno funkce, která odbor vede — zkrácené, aby se jich na mobil
 * vešlo co nejvíc vedle sebe. Plný titul i s agendou je v hlavičce odboru pod nimi.
 */
const GESCE_LABEL: Record<string, string> = {
  soutez: "Prezident", hospodarska: "Sekretář",
  disciplinarni: "Disciplinárka", rozhodcich: "Rozhodčí",
  integrita: "Integrita", u21: "U21", zadna: "Ostatní",
};

const GESCE_PLNY: Record<string, string> = {
  soutez: "Prezident soutěže", hospodarska: "Generální sekretář",
  disciplinarni: "Předseda disciplinární rady", rozhodcich: "Komisař rozhodčích",
  integrita: "Komisař pro integritu soutěže", u21: "Ředitel U21", zadna: "Ostatní",
};

const GESCE_POPIS: Record<string, string> = {
  soutez: "Pravidla soutěže, přijetí sponzora a personální věci.",
  hospodarska: "Odměny za zápasy i za umístění, startovné, odvody z tržeb a dotace klubům.",
  disciplinarni: "Pokuty klubům, sazebník trestů a odvolání proti nim.",
  rozhodcich: "Listina rozhodčích, jejich školení a licence, obsazení kol a odměna za odpískaný zápas.",
  integrita: "Sázková kancelář a přestupový trh, limity sázek, odvod z obratu a dohled nad tím, co vypadá na domluvu.",
  u21: "Odměny U21, prémie za minuty mladých a výjimky pro kluby, které nedají dohromady jedenáct.",
  zadna: "Návrhy, které nespadají pod žádný odbor.",
};

/** Komu se návrh podává — třetí pád, ať věta drží pohromadě. */
const GESCE_KOMU: Record<string, string> = {
  soutez: "prezidentovi soutěže", hospodarska: "generálnímu sekretáři",
  disciplinarni: "předsedovi disciplinární rady", rozhodcich: "komisaři rozhodčích",
  integrita: "komisaři pro integritu soutěže", u21: "řediteli U21", zadna: "mimo odbory",
};

const ROLE_OF_GESCE: Record<string, string> = {
  soutez: "predseda", hospodarska: "hospodarska",
  disciplinarni: "disciplinarni", rozhodcich: "rozhodcich", integrita: "integrita", u21: "u21",
};

const ANSWER_LABEL: Record<string, string> = { pro: "Pro", proti: "Proti", zdrzel: "Zdržel se" };
// U odvolání proti pokutě šlo „Proti" číst jako „proti pokutě", tlačítka proto říkají, co hlas udělá.
const APPEAL_ANSWER_LABEL: Record<string, string> = { pro: "Zrušit pokutu", proti: "Pokutu ponechat", zdrzel: "Zdržel se" };
function answerLabel(kind: string, answer: string): string {
  return (kind === "appeal" ? APPEAL_ANSWER_LABEL : ANSWER_LABEL)[answer] ?? answer;
}

/**
 * Hodnota návrhu v řeči, kterou hráč čte. Zrcadlí formatRuleValue na serveru —
 * řídí se jednotkou, ne názvem typu, jinak by se vypínač zase ptal číslem.
 */
function fmtValue(spec: ProposalKind | undefined, v: number): string {
  switch (spec?.unit) {
    case "switch": return v ? "zavést" : "zrušit";
    case "pct": return `${v} %`;
    case "ratio": return v.toFixed(2);
    case "licence": return v === 0 ? "nehlídá se" : licenceLabel(v);
    case "count": {
      if (v === 0) return "bez omezení";
      const [one, few, many] = spec.counted ?? ["", "", ""];
      const slovo = v === 1 ? one : v <= 4 ? few : many;
      return slovo ? `${v} ${slovo}` : String(v);
    }
    default: return czk(v);
  }
}

/**
 * Zrcadlí actsFor() na serveru (competition/officials.ts): pravomoc má činný funkcionář, a když je
 * křeslo prázdné, zastupuje ho prezident soutěže. Pozastavenému pravomoc nepatří, proto se hlídá i status.
 */
function actsFor(state: State | null, teamId: string | null, role: string): boolean {
  if (!state || !teamId) return false;
  const holder = state.officials.find((o) => o.role === role && (o.status === "active" || o.status === "suspended"));
  return holder ? holder.teamId === teamId && holder.status === "active" : state.presidentTeamId === teamId;
}

/** Hodnota čísly a s jednotkou, bez sémantických náhrad za nulu. */
function fmtMez(spec: ProposalKind, v: number): string {
  if (spec.unit === "licence") return licenceLabel(v);
  const cislo = spec.unit === "ratio" ? v.toFixed(2) : v.toLocaleString("cs");
  const jednotka = spec.unit === "pct" ? " %"
    : spec.unit === "czk" ? " Kč"
    : spec.unit === "count" ? ` ${spec.counted?.[2] ?? ""}`.trimEnd()
    : "";
  return `${cislo}${jednotka}`;
}

/** Rozsah pole tak, jak ho hráč čte nad vstupem. */
function fmtRozsah(spec: ProposalKind): string {
  return `${spec.unit === "ratio" ? (spec.min ?? 0).toFixed(2) : (spec.min ?? 0).toLocaleString("cs")}–${fmtMez(spec, spec.max ?? 0)}`;
}

export default function SoutezPage() {
  const { teamId, gameDate } = useTeam();
  const [tab, setTab] = useTabParam(TAB_KEYS);
  const [state, setState] = useState<State | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [elections, setElections] = useState<Election[]>([]);
  const [ledger, setLedger] = useState<{ entries: LedgerEntry[]; summary: Array<{ type: string; total: number }> } | null>(null);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [discipline, setDiscipline] = useState<DisciplineData | null>(null);
  const [referees, setReferees] = useState<RefereeData | null>(null);
  const [board, setBoard] = useState<BoardData | null>(null);
  const [sponsor, setSponsor] = useState<SponsorData | null>(null);
  const [grants, setGrants] = useState<GrantsData | null>(null);
  /** Případy zatím zakládá jen U21. */
  const [cases, setCases] = useState<CasesData | null>(null);
  const [casesFailed, setCasesFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  // Otevřený formulář návrhu; `kind` je předvybraný typ, když ho hráč otevřel od konkrétní věci.
  const [form, setForm] = useState<{ kind?: string } | null>(null);
  const [department, setDepartment] = useTabParam(DEPARTMENT_KEYS, "odbor");

  // Grémium je okresní (přebor + III. třída) a sedí u řídící soutěže. Návrhy,
  // volby, sankce, rozhodčí i zápisy jdou přes její id, pokladna přes id vlastní
  // soutěže klubu.
  const leagueId = state?.league.id ?? null;
  const treasuryLeagueId = state?.ownLeague?.id ?? leagueId;

  /**
   * Odbory se ukazují VŽDY, i když v malé soutěži nemají voleného předsedu —
   * agenda existuje tak jako tak a rozhoduje o ní hlasování. Kdyby se záložka
   * objevila až s prvním návrhem, nešel by ten první návrh nikde podat.
   * „Ostatní" je jediná výjimka: bez obsahu je prázdná záložka jen na obtíž.
   */
  const gesceList = useMemo(() => {
    const withProposals = new Set(proposals.map((p) => p.gesce));
    return GESCE_ORDER.filter((g) => g !== "zadna" || withProposals.has(g));
  }, [proposals]);

  /**
   * Kdo odbor vede, spadne do něj rovnou po příchodu — je to jeho agenda a jinak
   * by ji hledal mezi záložkami. Pozastavený vedoucí taky: pravomoc nemá, ale vidět
   * na svůj odbor potřebuje o to víc. Záložka vybraná v adrese má přednost.
   */
  const ownDepartment = useMemo(() => {
    const held = state?.officials.find(
      (o) => o.teamId === teamId && (o.status === "active" || o.status === "suspended"));
    return held && GESCE_ORDER.find((g) => ROLE_OF_GESCE[g] === held.role);
  }, [state, teamId]);
  const gesce = department !== "auto" && gesceList.includes(department) ? department : ownDepartment ?? "hospodarska";

  const loadState = useCallback(() => {
    if (!teamId) return;
    apiFetch<State>(`/api/teams/${teamId}/competition`)
      .then((d) => { setState(d); setLoading(false); })
      .catch((e) => { console.error("načtení soutěže:", e); setLoading(false); });
  }, [teamId]);

  const loadProposals = useCallback(() => {
    if (!leagueId) return;
    apiFetch<{ proposals: Proposal[] }>(`/api/competition/${leagueId}/proposals`)
      .then((d) => setProposals(d.proposals ?? []))
      .catch((e) => console.error("načtení návrhů:", e));
  }, [leagueId]);

  const loadElections = useCallback(() => {
    if (!leagueId) return;
    apiFetch<{ elections: Election[] }>(`/api/competition/${leagueId}/elections`)
      .then((d) => setElections(d.elections ?? []))
      .catch((e) => console.error("načtení voleb:", e));
  }, [leagueId]);

  const loadDiscipline = useCallback(() => {
    if (!leagueId) return;
    apiFetch<DisciplineData>(`/api/competition/${leagueId}/discipline`)
      .then(setDiscipline).catch((e) => console.error("načtení disciplinárky:", e));
  }, [leagueId]);

  const loadGrants = useCallback(() => {
    if (!teamId) return;
    apiFetch<GrantsData>(`/api/teams/${teamId}/competition/grants`)
      .then(setGrants).catch((e) => console.error("načtení dotací:", e));
  }, [teamId]);

  const loadSponsor = useCallback(() => {
    if (!leagueId) return;
    apiFetch<SponsorData>(`/api/competition/${leagueId}/sponsor`)
      .then(setSponsor).catch((e) => console.error("načtení sponzora:", e));
  }, [leagueId]);

  /** Kabinet vidí jen ten, kdo má funkci — server u ostatních vrátí seat: null. */
  const loadBoard = useCallback(() => {
    if (!teamId) return;
    apiFetch<BoardData>(`/api/teams/${teamId}/competition/board`)
      .then(setBoard).catch((e) => console.error("načtení kabinetu:", e));
  }, [teamId]);

  const postToBoard = useCallback(async (
    text: string, scope: "kabinet" | "verejne" | "odbor", targetRole?: string,
  ) => {
    if (!teamId) return;
    const ok = await apiAction(
      apiFetch(`/api/teams/${teamId}/competition/board`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, scope, targetRole }),
      }),
      "Zprávu se nepodařilo odeslat",
    );
    if (ok) loadBoard();
  }, [teamId, loadBoard]);

  const loadReferees = useCallback(() => {
    if (!leagueId) return;
    apiFetch<RefereeData>(`/api/competition/${leagueId}/referees${teamId ? `?teamId=${teamId}` : ""}`)
      .then(setReferees).catch((e) => console.error("načtení listiny rozhodčích:", e));
  }, [leagueId, teamId]);

  const loadCases = useCallback(() => {
    if (!leagueId || !teamId) return;
    apiFetch<CasesData>(`/api/competition/${leagueId}/cases?department=u21&teamId=${teamId}`)
      .then((d) => { setCases(d); setCasesFailed(false); })
      .catch((e) => { console.error("načtení případů U21:", e); setCasesFailed(true); });
  }, [leagueId, teamId]);

  useEffect(loadState, [loadState]);
  useEffect(loadProposals, [loadProposals]);
  useEffect(loadElections, [loadElections]);
  // Disciplinárka nese avatary všech trenérů, takže se hodí i pro volby a vedení.
  useEffect(loadDiscipline, [loadDiscipline]);
  useEffect(loadBoard, [loadBoard]);
  // Dotace a sponzor se dřív načetly až po první akci na stránce, takže panel
  // „Dotace klubům" při otevření grémia nikdo neviděl (od 2026-08-21).
  useEffect(loadGrants, [loadGrants]);
  useEffect(loadSponsor, [loadSponsor]);
  useEffect(loadCases, [loadCases]);

  // Odklepnutí zasedání po zobrazení stránky soutěže — odznak grémia se hned smaže.
  useEffect(() => {
    if (!teamId) return;
    apiFetch(`/api/teams/${teamId}/competition/decisions/seen`, { method: "POST" })
      .then(() => triggerMenuBadgesRefresh())
      .catch((e) => console.error("odklepnutí rozhodnutí soutěže:", e));
  }, [teamId]);

  useEffect(() => {
    if (!leagueId) return;
    if (tab === "pokladna" && !ledger && treasuryLeagueId) {
      apiFetch<{ entries: LedgerEntry[]; summary: Array<{ type: string; total: number }> }>(`/api/competition/${treasuryLeagueId}/ledger`)
        .then(setLedger).catch((e) => console.error("načtení pokladny:", e));
    }
    if (tab === "zapisy" && meetings.length === 0) {
      apiFetch<{ meetings: Meeting[] }>(`/api/competition/${leagueId}/meetings`)
        .then((d) => setMeetings(d.meetings ?? [])).catch((e) => console.error("načtení zápisů:", e));
    }
    if (tab === "zasedani" && gesce === "rozhodcich" && !referees) loadReferees();
  }, [tab, gesce, leagueId, treasuryLeagueId, ledger, meetings.length, referees, loadReferees]);

  /** Portréty trenérů podle klubu — sdílené napříč volbami, vedením i disciplinárkou. */
  const avatars = useMemo(() => {
    const out: Record<string, Record<string, unknown> | null> = {};
    for (const t of discipline?.targets ?? []) out[t.teamId] = t.managerAvatar;
    return out;
  }, [discipline]);

  const open = useMemo(
    () => proposals.filter((p) => p.status === "open" && p.gesce === gesce), [proposals, gesce]);
  const closed = useMemo(
    () => proposals.filter((p) => p.status !== "open" && p.gesce === gesce), [proposals, gesce]);
  const openAll = useMemo(() => proposals.filter((p) => p.status === "open"), [proposals]);
  // Odznaky na záložkách = co čeká na můj hlas, stejně jako odznak v menu (`toVote`
  // v routes/competition.ts). Dřív počítaly všechny otevřené body a svítily do středy,
  // i když trenér už dávno hlasoval.
  const awaitingMyVote = useMemo(
    () => state?.enabled
      ? openAll.filter((p) => p.myAnswer == null && p.targetTeamId !== teamId)
      : [],
    [openAll, state, teamId]);
  /** Případy, o kterých rozhoduje tenhle klub. */
  const casesOnMyDesk = cases?.open.filter((c) => c.canDecide).length ?? 0;

  // Člen grémia (činná funkce) limit nemá, zrcadlí holdsActiveOffice() na serveru.
  const holdsOffice = useMemo(
    () => !!state?.officials.find((o) => o.teamId === teamId && o.status === "active"),
    [state, teamId]);

  // Limit je per odbor: v každém můžeš mít jeden rozjednaný návrh. Tlačítko
  // proto mizí jen v tom odboru, kde už návrh visí — jinde zůstává.
  // Odvolání předsedy se nepočítá, klub si ho nevybral (zakládá ho pozastavení
  // pravomoci a je vedené na prezidenta).
  const myOpenByGesce = useMemo(() => {
    const m: Record<string, { title: string }> = {};
    if (holdsOffice) return m;
    for (const p of openAll) {
      if (p.proposedByTeamId !== teamId || p.kind === "recall") continue;
      if (!m[p.gesce]) m[p.gesce] = { title: p.title };
    }
    return m;
  }, [openAll, teamId, holdsOffice]);

  const isChair = useMemo(
    () => !!state?.officials.find((o) => o.role === "disciplinarni" && o.teamId === teamId && o.status === "active"),
    [state, teamId]);

  const jeKomisarRozhodcich = actsFor(state, teamId, "rozhodcich");

  const refreshAll = useCallback(() => {
    loadState(); loadProposals(); loadElections(); loadDiscipline(); loadBoard(); loadSponsor(); loadGrants(); loadCases();
    if (referees) loadReferees();
    triggerMenuBadgesRefresh();
  }, [loadState, loadProposals, loadElections, loadDiscipline, loadBoard, loadSponsor, loadGrants, loadCases, loadReferees, referees]);

  const vote = async (proposalId: string, answer: string) => {
    if (!teamId) return;
    const ok = await apiAction(
      apiFetch(`/api/teams/${teamId}/competition/proposals/${proposalId}/ballot`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answer }),
      }),
      "Hlasování se nezdařilo",
    );
    if (ok) {
      loadProposals();
      triggerMenuBadgesRefresh();
    }
  };

  const withdraw = async (proposalId: string) => {
    if (!teamId) return;
    const ok = await apiAction(
      apiFetch(`/api/teams/${teamId}/competition/proposals/${proposalId}`, { method: "DELETE" }),
      "Stažení návrhu se nezdařilo",
    );
    if (ok) {
      refreshAll();
      triggerMenuBadgesRefresh();
    }
  };

  const defend = async (proposalId: string, text: string) => {
    if (!teamId) return;
    const ok = await apiAction(
      apiFetch(`/api/teams/${teamId}/competition/proposals/${proposalId}/defence`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      }),
      "Obhajobu se nepodařilo uložit",
    );
    if (ok) {
      loadProposals();
      triggerMenuBadgesRefresh();
    }
  };

  if (loading) {
    return <PageLoading />;
  }
  if (!state) {
    return <div className="page-container"><Empty>Soutěž se nepodařilo načíst.</Empty></div>;
  }

  const displayName = state.league.sponsoredName ?? state.league.name;
  // Grémium vede všechny seniorské soutěže okresu. Bez téhle věty by hráč
  // z III. třídy nepoznal, proč u něj visí jméno přeboru.
  const districtLeagueNames = (state.districtLeagues ?? []).map((l) => l.name).filter(Boolean);
  const sharedNote = districtLeagueNames.length > 1
    ? `Grémium okresu ${state.league.district}: ${districtLeagueNames.slice(0, -1).join(", ")} a ${districtLeagueNames[districtLeagueNames.length - 1]}.`
    : null;
  const ownLeagueName = state.ownLeague && state.ownLeague.id !== state.league.id ? state.ownLeague.name : null;

  return (
    // Grémium se čte jako dokument, ne jako tabulka. Bez stropu šířky se na širokém
    // okně roztáhnou tlačítka i řádky kandidátů přes 1 280 px a stránka vypadá prázdně.
    <div className="page-container space-y-4 pb-10" style={{ maxWidth: 820 }}>
      {/* Hlavička — slavnostní, ale mobilně krotká */}
      <div className="card overflow-hidden">
        <div className="h-1" style={{ background: `linear-gradient(90deg, ${GOLD}, #866D1E)` }} />
        <div className="p-5">
          <div className="section-label mb-1">Grémium soutěže</div>
          <div className="text-2xl font-heading leading-tight break-words">{displayName}</div>
          <div className="text-sm text-muted mt-1">
            okres {state.league.district} · {state.league.seasonNumber}. sezóna ·{" "}
            {state.humanClubs} z {state.districtTotalClubs ?? state.totalClubs} klubů má trenéra
          </div>
          {sharedNote && (
            <div className="text-sm mt-1">
              {sharedNote}
              {ownLeagueName && ` Pokladnu má každá soutěž svoji. Tady vidíš tu svoji: ${ownLeagueName}.`}
            </div>
          )}

          {state.enabled ? (
            <div className="mt-4 grid grid-cols-3 gap-3">
              <Stat label="Pokladna" value={czk(state.balance)} />
              <Stat label="Hlasujících" value={String(state.voters)} />
              <Stat label="Kvórum" value={`${state.quorumNeeded} ${plural(state.quorumNeeded, "hlas", "hlasy", "hlasů")}`} />
            </div>
          ) : (
            <div className="mt-4 text-sm">
              {/* Dva různé důvody, proč samospráva neběží — a hráč musí poznat který.
                  Splněný práh a přesto vypnuto znamená, že se čeká na přelom sezóny;
                  psát tam „sežeňte víc klubů" by byl nesmysl, když jich má dost. */}
              {state.humanClubs >= state.threshold ? (
                <>
                  <div className="font-semibold text-base">Samospráva se spustí od příští sezóny.</div>
                  <p className="mt-1 text-muted">
                    Podmínku máte splněnou: {state.humanClubs} klubů s trenérem, potřeba je{" "}
                    {state.threshold}. Na přelomu sezóny dostane soutěž vlastní pokladnu, vypíšou se
                    volby do vedení a kluby začnou rozhodovat o odměnách, pokutách i pravidlech.
                    Do té doby běží všechno postaru.
                  </p>
                </>
              ) : (
                <>
                  <div className="font-semibold text-base">Soutěž je ve správě svazu.</div>
                  <p className="mt-1 text-muted">
                    Hlasovací právo dostane soutěž, až v ní bude aspoň {state.threshold} klubů
                    s trenérem. Teď je jich {state.humanClubs}.
                  </p>
                  <a href="/pozvat" className="entity-link mt-2 inline-block">
                    Pozvi kamaráda do soutěže →
                  </a>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <Tabs
        items={[
          { key: "zasedani", label: "Zasedání", count: awaitingMyVote.length + casesOnMyDesk || null },
          { key: "pokladna", label: "Pokladna" },
          { key: "vedeni", label: "Vedení", count: elections.filter((e) => e.status === "open" && !e.myVote && e.candidates.length > 0).length || null },
          { key: "zapisy", label: "Zápisy" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "zasedani" && (
        <div className="space-y-4">
          {/* Volby jsou v záložce Vedení a nikdo je tam nehledal (2026-10-20). */}
          {elections.some((e) => e.status === "open") && (
            <div className="card p-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0 text-sm">
                <span className="font-heading font-bold text-base">🗳️ Probíhají volby do grémia.</span>{" "}
                Kandidovat i volit můžeš do středečního zasedání.
              </div>
              <button type="button" className="btn btn-md btn-primary self-start sm:shrink-0" onClick={() => setTab("vedeni")}>
                K volbám
              </button>
            </div>
          )}
          {/* Odbory hned pod hlavní záložky. Mezi těmi dvěma lištami dřív visela
              vývěska a hráč se k agendě odboru proscrolloval přes šest cizích
              rozhodnutí, dvě navigace oddělené dlouhým seznamem. Co grémium
              rozhodlo, je pod agendou; kdo si to chce přečíst, ten doscrolluje. */}
          <Tabs
            items={gesceList.map((g) => ({
              key: g, label: GESCE_LABEL[g],
              count: awaitingMyVote.filter((p) => p.gesce === g).length + (g === "u21" ? casesOnMyDesk : 0) || null,
            }))}
            value={gesce}
            onChange={setDepartment}
          />

          <GesceHeader gesce={gesce} state={state} avatars={avatars} />

          {gesce === "u21" && state.enabled && (
            <CasesPanel data={cases} failed={casesFailed} roleLabel={lowerFirst(GESCE_PLNY.u21)} leads={actsFor(state, teamId, "u21")}
              teamId={teamId} gameDate={gameDate} onChanged={refreshAll} />
          )}

          {gesce === "disciplinarni" && (
            <DisciplinePanel
              data={discipline} state={state} teamId={teamId}
              isChair={isChair} myOpen={myOpenByGesce.disciplinarni ?? null} onChanged={refreshAll}
            />
          )}

          {gesce === "integrita" && state.enabled && teamId && (
            <IntegrityPanel
              state={state} teamId={teamId}
              jsemKomisar={state.roles.some((r) => r.role === "integrita" && r.holder?.teamId === teamId)}
              onChanged={refreshAll}
            />
          )}

          {gesce === "rozhodcich" && (
            <RefereesPanel data={referees} state={state} teamId={teamId}
              myOpen={myOpenByGesce.rozhodcich ?? null} jeKomisar={jeKomisarRozhodcich}
              onChanged={refreshAll}
              onProposeBudget={() => setForm({ kind: "referee_training_budget" })} />
          )}

          {open.length === 0 ? (
            <Empty>V tomhle odboru není na programu žádný bod.</Empty>
          ) : (
            <ListCard>
              {open.map((p) => (
                <ProposalRow key={p.id} p={p} all={proposals} myTeamId={teamId} avatars={avatars}
                  onVote={vote} onWithdraw={withdraw} onDefend={defend} canVote={state.enabled} />
              ))}
            </ListCard>
          )}

          {state.enabled && gesce !== "zadna" && gesce !== "disciplinarni" && (
            myOpenByGesce[gesce] ? (
              // U rozhodčích už ji ukazuje panel nad listinou.
              gesce !== "rozhodcich" && <OpenProposalNote p={myOpenByGesce[gesce]} />
            ) : (
              <>
                <Button size="lg" className="w-full" onClick={() => setForm({})}>
                  Podat návrh {GESCE_KOMU[gesce]}
                </Button>
                <p className="text-sm text-muted">
                  Za podání se skládá kauce {czk(state.deposit)}. Vrátí se, když návrh projde.
                </p>
              </>
            )
          )}

          {gesce === "hospodarska" && grants && state.enabled && teamId && (
            <GrantsPanel data={grants} teamId={teamId}
              myOpen={myOpenByGesce.hospodarska ?? null} onChanged={refreshAll} />
          )}

          {gesce === "soutez" && sponsor && (
            <SponsorPanel
              data={sponsor} teamId={teamId}
              onChanged={refreshAll}
            />
          )}

          {board && ROLE_OF_GESCE[gesce] && (
            <OdborInbox
              roleKey={ROLE_OF_GESCE[gesce]}
              roleLabel={state.roles?.find((r) => r.role === ROLE_OF_GESCE[gesce])?.label ?? ""}
              roleAkuzativ={state.roles?.find((r) => r.role === ROLE_OF_GESCE[gesce])?.labelAkuzativ ?? ""}
              messages={board.inbox?.[ROLE_OF_GESCE[gesce]] ?? []}
              maxLength={board.maxLength}
              canPost={board.canPost}
              teamId={teamId}
              avatars={avatars}
              onPost={(t) => postToBoard(t, "odbor", ROLE_OF_GESCE[gesce])}
            />
          )}

          {closed.length > 0 && (
            <ListCard title="Projednané body">
              {closed.map((p) => (
                <ProposalRow key={p.id} p={p} all={proposals} myTeamId={teamId} avatars={avatars}
                  onVote={vote} onWithdraw={withdraw} onDefend={defend} canVote={false} />
              ))}
            </ListCard>
          )}

          {/* Rozhodnutí celého grémia, ne jen tohohle odboru — proto až za agendou.
              Zápisy jsou o dvě záložky vedle a sem se hráč dostane spíš. */}
          <GremiumVyveska onShowMinutes={() => setTab("zapisy")} />

          <div className="card p-5 text-sm">
            <div className="font-semibold text-base">Grémium zasedá každou středu.</div>
            <p className="mt-1 text-muted">
              Návrhy i hlasy můžeš podávat kdykoli až do jeho zahájení. Během zasedání vidíš jen
              kolik klubů už hlasovalo. Kdo jak hlasoval, se odkryje až v zápisu. Změny odměn
              a sazeb platí vždy až od příští sezóny, nikdy na rozehranou. Rozpočet na školení
              rozhodčích platí hned.
            </p>
          </div>
        </div>
      )}

      {tab === "pokladna" && <PokladnaPanel state={state} ledger={ledger} />}

      {tab === "vedeni" && (
        <VedeniPanel state={state} elections={elections} avatars={avatars}
          board={board} teamId={teamId} onChanged={refreshAll} onPost={postToBoard} />
      )}

      {tab === "zapisy" && <ZapisyPanel meetings={meetings} />}

      {form && teamId && (
        <ProposalForm
          teamId={teamId} state={state} proposals={proposals} gesce={gesce} initialKind={form.kind}
          onClose={() => setForm(null)}
          onSaved={() => { setForm(null); refreshAll(); }}
        />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg p-2.5 text-center" style={{ background: "var(--color-paper)" }}>
      <div className="text-xs text-muted uppercase tracking-wide">{label}</div>
      <div className="text-base font-semibold tabular-nums mt-0.5 break-words">{value}</div>
    </div>
  );
}

function GesceHeader({ gesce, state, avatars }: {
  gesce: string; state: State; avatars: Record<string, Record<string, unknown> | null>;
}) {
  const slot = state.roles?.find((r) => r.role === ROLE_OF_GESCE[gesce]);
  return (
    <div className="card p-5">
      <div className="text-lg font-heading">{GESCE_PLNY[gesce]}</div>
      <p className="text-sm text-muted mt-0.5">{GESCE_POPIS[gesce]}</p>
      {slot && (
        <div className="mt-3 flex items-center gap-3">
          <Portrait avatar={slot.holder ? avatars[slot.holder.teamId] : null} name={slot.holder?.managerName} size={44}
            ring={slot.holder ? GOLD : "var(--color-muted-light)"} />
          {slot.holder ? (
            <PersonLine managerName={slot.holder.managerName} coachIsAi={slot.holder.coachIsAi}
              teamId={slot.holder.teamId} teamName={slot.holder.teamName}
              note={
                slot.holder.status === "suspended"
                  ? <span className="text-danger">pravomoc pozastavena, o odvolání rozhodne nejbližší zasedání</span>
                  : lowerFirst(slot.label)
              } />
          ) : gesce === "u21" && state.enabled ? (
            <div className="text-sm text-muted">
              {slot.firstVote
                ? `${FIRST_VOTE[slot.firstVote]}. Do té doby rozhoduje prezident soutěže.`
                : "Ředitel U21 není zvolený, o výjimkách rozhoduje prezident soutěže."}
            </div>
          ) : (
            <div className="text-sm text-muted">
              Odbor nemá zvoleného vedoucího ({lowerFirst(slot.label)}), rozhoduje o něm
              hlasování klubů.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Řádek návrhu ────────────────────────────────────────────────────────────
/**
 * Jeden bod programu. Řádek nemá vlevo portrét: tlačítka hlasování jsou tři vedle
 * sebe a na telefonu by jim sloupec s portrétem ubral šířku. Navrhovatel má malý
 * portrét přímo u svého jména, jako dřív na kartě.
 */
function ProposalRow({ p, all, myTeamId, avatars, onVote, onWithdraw, onDefend, canVote }: {
  p: Proposal; myTeamId: string | null;
  /** Celý program, ať návrh pozná jiný na totéž. */
  all: Proposal[];
  avatars: Record<string, Record<string, unknown> | null>;
  onVote: (id: string, answer: string) => void;
  onWithdraw: (id: string) => void;
  onDefend: (id: string, text: string) => void;
  canVote: boolean;
}) {
  const mine = p.proposedByTeamId === myTeamId;
  const jsemDotceny = !!p.targetTeamId && p.targetTeamId === myTeamId;
  const overlap = overlapNote(p, all);
  const [defence, setDefence] = useState("");

  return (
    <ListRow
      title={p.title}
      detail={<>
        {/* Štítek pod názvem, ne vpravo: široký „Neusnášeníschopné" by usekl název bodu. */}
        {p.status !== "open" && (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
            <StatusPill status={p.status} />
          </span>
        )}

        <span className="flex items-center gap-2 mt-1.5 text-muted">
          <Portrait avatar={avatars[p.proposedByTeamId]} name={p.proposerName} size={28} ring="var(--color-muted-light)" />
          <span className="min-w-0 break-words">
            Navrhuje {p.proposerName
              ? <EntityLink type="team" id={p.proposedByTeamId}>{p.proposerName}</EntityLink>
              : "neznámý klub"}
            {p.majority > 0.5 && " · dvoutřetinová většina"}
            {p.effectiveFromSeason && ` · platí od ${p.effectiveFromSeason}. sezóny`}
          </span>
        </span>

        {p.body && <span className="block mt-2 break-words">{p.body}</span>}
        {p.evidence && (
          <span className="block rounded-lg p-2.5 mt-2 break-words" style={{ background: "var(--color-paper)" }}>
            <span className="font-semibold">Doloženo: </span>{p.evidence}
          </span>
        )}
        {p.payload?.budgetNote && <span className="block mt-2 text-muted">{p.payload.budgetNote}</span>}
        {overlap && <span className="block mt-2">{overlap}</span>}

        {p.defence && (
          <span className="block rounded-lg p-2.5 mt-2 break-words" style={{ background: "#FBF6E6" }}>
            <span className="font-semibold">Obhajoba dotčeného klubu: </span>„{p.defence}“
          </span>
        )}

        {p.status === "open" ? (
          <>
            <span className="block mt-2 text-muted">
              Hlasovalo {p.castCount} {plural(p.castCount, "klub", "kluby", "klubů")}.
            </span>

            {jsemDotceny ? (
              <span className="block mt-2">
                <span className="block">
                  O návrhu, který se týká tvého klubu, nehlasuješ.{" "}
                  {p.defence
                    ? "Obhajobu máš odeslanou, vidí ji všechny kluby."
                    : "Můžeš ale napsat obhajobu, uvidí ji všichni před hlasováním."}
                </span>
                {!p.defence && (
                  <>
                    <textarea className="input w-full mt-2" rows={2} maxLength={150}
                      value={defence} onChange={(e) => setDefence(e.target.value)}
                      placeholder="Co na svou obranu…" />
                    <button className="btn btn-lg btn-secondary w-full mt-2"
                      disabled={!defence.trim()} onClick={() => onDefend(p.id, defence)}>
                      Odeslat obhajobu
                    </button>
                  </>
                )}
              </span>
            ) : canVote ? (
              <span className="grid grid-cols-3 gap-2 mt-2">
                {(["pro", "proti", "zdrzel"] as const).map((a) => (
                  <button key={a} onClick={() => onVote(p.id, a)}
                    className={`btn btn-md ${p.myAnswer === a ? "btn-primary" : "btn-secondary"}`}>
                    {answerLabel(p.kind, a)}
                  </button>
                ))}
              </span>
            ) : null}

            {p.myAnswer && (
              <span className="block mt-2 text-muted">
                Tvůj hlas: {answerLabel(p.kind, p.myAnswer)}. Do zahájení zasedání ho můžeš změnit.
              </span>
            )}
            {mine && (
              <span className="flex flex-wrap gap-2 mt-2">
                <button className="btn btn-md btn-ghost w-full" onClick={() => onWithdraw(p.id)}>
                  Stáhnout návrh
                </button>
              </span>
            )}
          </>
        ) : (
          <>
            {p.resultNote && <span className="block mt-2 text-ink">{p.resultNote}</span>}
            {p.voters && p.voters.length > 0 && (
              <span className="block mt-1.5 space-y-1">
                {(["pro", "proti", "zdrzel"] as const).map((a) => {
                  const list = p.voters!.filter((v) => v.answer === a);
                  if (list.length === 0) return null;
                  return (
                    <span key={a} className="block break-words">
                      <span className="text-muted">{answerLabel(p.kind, a)}: </span>
                      {list.map((v, i) => (
                        <span key={v.teamId}>
                          {i > 0 && ", "}
                          <EntityLink type="team" id={v.teamId}>{v.teamName}</EntityLink>
                        </span>
                      ))}
                    </span>
                  );
                })}
              </span>
            )}
          </>
        )}
      </>} />
  );
}

// ── Formulář rozpočtového návrhu ────────────────────────────────────────────
interface Impact {
  expectedPos: number; expectedWins: number; expectedDraws: number; played: number;
  /** Kolik zápasů odehrála U21. */
  u21Played: number;
  delta: { matchBonus: number; placeReward: number; u21Reward: number; entryFee: number; net: number };
}

/** Co se klubu změní a z čeho odhad vychází. Řádky, se kterými návrh nehne, se nevypisují. */
function ImpactBox({ impact }: { impact: Impact }) {
  const { delta } = impact;
  const rows = [
    { label: "Prémie za zápasy", value: delta.matchBonus },
    { label: "Odměna za umístění", value: delta.placeReward },
    { label: "Odměny U21", value: delta.u21Reward },
    { label: "Startovné", value: -delta.entryFee },
  ].filter((row) => row.value !== 0);
  // Návrh mimo rozpočet (stav hřiště, soupiska, sázky) nemá na klubovou kasu vliv.
  if (rows.length === 0) return null;

  const onlyU21 = rows.length === 1 && delta.u21Reward !== 0;
  const started = (onlyU21 ? impact.u21Played : impact.played) > 0;
  return (
    <div className="rounded-lg p-3 text-sm space-y-1" style={{ background: "var(--color-paper)" }}>
      <div className="font-semibold">Dopad na tvůj klub při současné formě</div>
      <div className="text-muted">
        {!started
          ? "Sezóna ještě nezačala, počítá se s průměrným klubem"
          : onlyU21
            ? "Odhad podle toho, jak si tvoje U21 zatím vede"
            : `Odhad ${impact.expectedPos}. místo, ${impact.expectedWins} ${plural(impact.expectedWins, "výhra", "výhry", "výher")} a ${impact.expectedDraws} ${plural(impact.expectedDraws, "remíza", "remízy", "remíz")}`}
      </div>
      {rows.map((row) => <Row key={row.label} label={row.label} value={signed(row.value)} />)}
      <div className="border-t border-line pt-1 mt-1">
        <Row label="Netto za sezónu" value={signed(delta.net)} strong />
      </div>
    </div>
  );
}

function ProposalForm({ teamId, state, proposals, gesce, initialKind, onClose, onSaved }: {
  teamId: string; state: State; proposals: Proposal[]; gesce: string; initialKind?: string; onClose: () => void; onSaved: () => void;
}) {
  // Formulář nabízí jen typy spadající pod otevřený odbor.
  const kinds = useMemo(
    () => state.proposalKinds.filter((k) => k.gesce === gesce), [state.proposalKinds, gesce]);
  const [kind, setKind] = useState(initialKind ?? kinds[0]?.kind ?? "");
  const spec = kinds.find((k) => k.kind === kind);
  const [value, setValue] = useState<string>(String(spec?.current ?? 0));
  // Formulář se otevírá s platnou hodnotou, takže dokud s ní nikdo nehne, byla by
  // kalkulačka samá nula — a to vypadá jako rozbitá stránka, ne jako informace.
  const zmeneno = Number(value) !== (spec?.current ?? 0);
  const rival = sameRuleOpen(kind, proposals);
  const [body, setBody] = useState("");
  const [impact, setImpact] = useState<Impact | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const s = kinds.find((k) => k.kind === kind);
    setValue(String(s?.current ?? 0));
    setImpact(null);
  }, [kind, kinds]);

  useEffect(() => {
    const v = Number(value);
    if (!kind || !Number.isFinite(v)) { setImpact(null); return; }
    const t = setTimeout(() => {
      apiFetch<Impact>(`/api/teams/${teamId}/competition/impact?kind=${kind}&value=${v}`)
        .then(setImpact)
        .catch((e) => { console.warn("kalkulačka dopadu:", e); setImpact(null); });
    }, 350);
    return () => clearTimeout(t);
  }, [kind, value, teamId]);

  // Prohlížeč `max` na number inputu při psaní nevynutí, takže bez téhle kontroly
  // se hráč o překročeném rozsahu dozví až od serveru, po kliknutí na Podat návrh.
  const mimoRozsah = (() => {
    if (!spec) return null;
    const v = Number(value);
    if (!Number.isFinite(v)) return "Zadej číslo.";
    if (spec.min !== null && v < spec.min) return `Nejmíň ${fmtMez(spec, spec.min)}.`;
    if (spec.max !== null && v > spec.max) return `Nejvíc ${fmtMez(spec, spec.max)}.`;
    return null;
  })();

  const submit = async () => {
    if (mimoRozsah) return;
    setSaving(true);
    const ok = await apiAction(
      apiFetch(`/api/teams/${teamId}/competition/proposals`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, value: Number(value), body }),
      }),
      "Návrh se nepodařilo podat",
    );
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <Modal isOpen onClose={onClose} title="Nový návrh" closeOnBackdrop={false}>
      <div className="p-5 space-y-4">
        <div className="text-lg font-heading">Nový návrh {GESCE_KOMU[gesce]}</div>

        <div>
          <label className="text-sm text-muted">Čeho se návrh týká</label>
          <select className="select w-full mt-1" value={kind} onChange={(e) => setKind(e.target.value)}>
            {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
        </div>

        {spec && (
          <div>
            {spec.note && <p className="text-sm text-muted mb-2">{spec.note}</p>}

            {spec.unit === "licence" ? (
              <>
                <label className="text-sm text-muted">Nejnižší licence, kterou musí trenér mít</label>
                <select className="select w-full mt-1" value={value} onChange={(e) => setValue(e.target.value)}>
                  {LICENCE_LEVELS.map((l) => (
                    <option key={l.level} value={String(l.level)}>
                      {l.level === 0 ? "Nehlídat" : l.label}
                    </option>
                  ))}
                </select>
              </>
            ) : spec.unit === "switch" ? (
              <>
                <label className="text-sm text-muted">Co se má stát</label>
                <div className="grid grid-cols-2 gap-2 mt-1">
                  {[
                    { v: "1", label: "Zavést pravidlo" },
                    { v: "0", label: "Zrušit pravidlo" },
                  ].map((o) => (
                    <button key={o.v} type="button"
                      className={`btn btn-lg ${value === o.v ? "btn-primary" : "btn-secondary"}`}
                      onClick={() => setValue(o.v)}>
                      {o.label}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <label className="text-sm text-muted">
                  Nová hodnota
                  {/* Rozsah se píše čísly. fmtValue umí nulu přeložit na „bez omezení",
                      což z „0 – 60 bodů" udělá „bez omezení. 60 bodů", a to se čte
                      jako by pole žádný strop nemělo. Co znamená nula, říká poznámka. */}
                  {spec.min !== null && spec.max !== null && ` (${fmtRozsah(spec)})`}
                </label>
                <input className="input w-full mt-1 tabular-nums" type="number"
                  step={spec.unit === "ratio" ? "0.01" : "1"}
                  min={spec.min ?? undefined} max={spec.max ?? undefined}
                  value={value} onChange={(e) => setValue(e.target.value)} />
                {mimoRozsah && <p className="text-sm text-red-700 mt-1">{mimoRozsah}</p>}
              </>
            )}

            <div className="text-sm text-muted mt-2">
              Teď platí {fmtValue(spec, spec.current ?? 0)}
              {spec.nextSeason
                ? " · změna se projeví až od příští sezóny"
                : " · změna platí hned po zasedání"}
              {spec.majority > 0.5 && " · potřeba dvoutřetinová většina"}
            </div>
            {rival && (
              <p className="text-sm mt-2">
                Na programu už je „{rival.title}“. Když projdou oba, bude platit tvůj, protože je podaný později.
              </p>
            )}
          </div>
        )}

        {impact && zmeneno && <ImpactBox impact={impact} />}

        <div>
          <label className="text-sm text-muted">Odůvodnění (nepovinné)</label>
          <textarea className="input w-full mt-1" rows={3} maxLength={500}
            value={body} onChange={(e) => setBody(e.target.value)}
            placeholder="Proč by to kluby měly podpořit?" />
        </div>

        <p className="text-sm text-muted">
          Za podání se skládá kauce {czk(state.deposit)}. Vrátí se, až návrh projde.
        </p>

        <div className="flex gap-2">
          <button className="btn btn-lg btn-secondary flex-1" onClick={onClose}>Zrušit</button>
          <button className="btn btn-lg btn-primary flex-1" onClick={submit} disabled={saving || !kind || !zmeneno || !!mimoRozsah}>
            {saving
              ? "Podávám…"
              : mimoRozsah
                ? "Mimo rozsah"
                : zmeneno
                  ? "Podat návrh"
                  : spec?.unit === "switch" ? "Tohle už platí" : "Změň hodnotu"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
