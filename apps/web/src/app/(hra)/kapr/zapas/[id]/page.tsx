"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTeam } from "@/context/team-context";
import { trackEvent } from "@/lib/analytics";
import { apiFetch } from "@/lib/api";
import { ErrorBox, ListRow, PageLoading } from "@/components/ui";
import { CARP_COLOR, CARP_GOLD, STYLES, carpDay, carpTime, legsWord, matchTitle, type CarpClub, type CarpRecord, type CarpSide } from "@/lib/golden-carp";
import { ActionButton, CommentaryStrip, FoldedCard, KeyEvents, ReplayLineups, ReplayScoreboard, SpeedButtons, StatBar, TeamLabels, TransportButtons, type KeyEvent, type LineupTeam, type ReplaySpeed } from "@/components/match/replay-parts";
import { STRIP_LEAD } from "@/components/match/strip";
import { actionStarts, OPENING, replayBroadcast, waitingBroadcast } from "@/components/match/hall/broadcast";
import { lineOf, toneOf } from "@/components/match/hall/comment";
import { HallCourt, headAt, type Playhead, type Progress } from "@/components/match/hall/hall-court";
import { isGoal, MATCH_MINUTES, type HallEvent, type HallSquad } from "@/components/match/hall/scenes";
import { Crest } from "../../parts";
import { MatchDay } from "./match-day";
import { PlayerStats } from "./player-stats";

/** Co patří na osu pod pruhem s komentářem; ostatní je v celém komentáři. */
const KEY_EVENTS: Partial<Record<HallEvent["type"], Pick<KeyEvent, "icon" | "className">>> = {
  goal: { icon: "⚽", className: "text-green-700 font-bold" }, empty_net: { icon: "⚽", className: "text-green-700 font-bold" },
  suspension: { icon: "🟥", className: "text-red-600" }, injury: { icon: "🏥", className: "text-red-500" },
};
/** Zápas se odehrává ve frontě, od výkopu to může pár vteřin trvat. */
const RETRY_MS = 10_000;
/** S tímhle v adrese se záznam po načtení pustí od začátku, jako ligový na /zaznam. */
const WATCH_PARAM = "zaznam";

function statusLabel({ match, forfeit }: CarpRecord, progress: Progress | null): string {
  if (forfeit) return "Kontumace";
  if (match.status === "scheduled") return `${carpDay(match.day)} ${carpTime(match.kickoffAt)}`;
  if (!progress || progress.minute === 0) return "";
  const pens = `${progress.told.pens.home}:${progress.told.pens.away}`;
  switch (progress.kind) {
    case "minute": return `${progress.minute}'`;
    case "break": return "Poločas";
    case "shootout": return `Penalty ${pens}`;
    case "finale": return progress.told.kicks > 0 ? `Konec, penalty ${pens}` : "Konec";
  }
}

/** Stejná náhradní barva jako u znaku. */
const clubColor = (club: CarpClub) => club.crest.primary || "#5c6b52";

const NOTHING = { events: [], kicks: [] };
const OTHER = { home: "away", away: "home" } as const;
/** Statistika jen z toho, co už divák viděl. Zákrok patří brankáři, střela soupeři. */
function countStats(seen: HallEvent[]) {
  const by = (types: HallEvent["type"][], side: "home" | "away") => seen.filter((e) => e.side === side && types.includes(e.type)).length;
  const side = (s: "home" | "away") => ({ shots: by(["goal", "empty_net", "miss", "post"], s) + by(["save"], OTHER[s]), saves: by(["save"], s), suspensions: by(["suspension"], s) });
  return { home: side("home"), away: side("away") };
}

function lineupOf(club: CarpClub, squad: HallSquad, state: CarpSide): LineupTeam {
  const row = (p: { id: string; name: string }, legs?: number | null) => ({ key: p.id, name: p.name, extra: legs == null ? undefined : <span className="text-sm font-heading tabular-nums text-muted">nohy {legs}</span> });
  return {
    name: club.name, color: clubColor(club), note: STYLES[state.style].label, bench: squad.bench.map((p) => ({ name: p.name })),
    lines: [
      { label: "Brankář", tone: "amber", players: [row(squad.keeper)] },
      ...state.fours.map((four, i) => ({ label: `${i + 1}. čtveřice, ${legsWord(four.legs)}`, tone: (["blue", "emerald", "red"] as const)[i], players: four.players.map((p) => row(p, p.legs)) })),
    ],
  };
}

export default function CarpMatchPage() {
  const { id } = useParams<{ id: string }>();
  const { teamId } = useTeam();
  const router = useRouter();
  const [record, setRecord] = useState<CarpRecord | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [rate, setRate] = useState<1 | 2>(1);
  const [paused, setPaused] = useState(false);
  const head = useRef<Playhead>({ at: 0, stamp: 0, speed: 1 });

  const facts = useMemo(() => {
    if (!record?.show || !record.state) return null;
    const { match, show, events, state } = record;
    const winner = match.winnerTeamId === null ? null : match.winnerTeamId === match.home.teamId ? "home" as const : "away" as const;
    return { events, kicks: state.shootout?.kicks ?? [], cast: { matchId: id, home: show.home, away: show.away }, winner };
  }, [record, id]);
  const waiting = useMemo(() => waitingBroadcast(id, facts?.cast ?? null), [id, facts]);
  const broadcast = useMemo(() => (facts ? replayBroadcast(facts) : waiting), [facts, waiting]);
  const courtFacts = useMemo(() => facts ?? { events: [], kicks: [] }, [facts]);
  const actions = useMemo(() => (facts ? actionStarts(broadcast, facts) : []), [facts, broadcast]);

  useEffect(() => {
    if (!teamId) return;
    let gone = false;
    apiFetch<CarpRecord>(`/api/teams/${teamId}/golden-carp/matches/${id}`)
      .then((next) => { if (gone) return; setRecord(next); setChoosing(next.unseen); setFailed(false); })
      .catch((e) => { console.error("načtení halového zápasu:", e); if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [teamId, id, asked]);
  const due = record !== null && record.match.status === "scheduled" && record.match.kickoffAt <= record.now;
  useEffect(() => {
    if (!due) return;
    const timer = setTimeout(() => setAsked((n) => n + 1), RETRY_MS);
    return () => clearTimeout(timer);
  }, [due, record]);

  const play = (at: number, nextRate = rate, hold = false) => { head.current = { at, stamp: performance.now(), speed: hold ? 0 : nextRate }; setRate(nextRate); setPaused(hold); };
  // Viděný zápas se otevře na výsledku, záznam se pouští tlačítkem nebo adresou.
  useEffect(() => {
    if (!facts || choosing) return;
    const watch = new URLSearchParams(window.location.search).has(WATCH_PARAM);
    head.current = { at: watch ? 0 : broadcast.end + OPENING, stamp: performance.now(), speed: 1 };
  }, [facts, choosing, broadcast]);

  const watch = () => { window.history.replaceState(null, "", `?${WATCH_PARAM}`); play(0, 1); };
  /** Zhlédnutí platí na účet, ne na zařízení. */
  const decide = async (watching: boolean) => {
    setBusy(true);
    trackEvent("match_action", { action: watching ? "watch_replay" : "skip", matchId: id });
    await apiFetch(`/api/matches/${id}/mark-seen`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teamId }) })
      .catch((e) => console.error("označení halového zápasu za viděný:", e));
    if (watching) watch(); else window.history.replaceState(null, "", window.location.pathname);
    setChoosing(false);
    setBusy(false);
  };
  const skip = (step: 1 | -1) => {
    const at = headAt(head.current);
    play(step === 1 ? actions.find((s) => s > at + 0.5) ?? broadcast.end : actions.findLast((s) => s < at - 1.5) ?? 0);
  };
  const changeSpeed = (speed: ReplaySpeed) => (speed === "instant" ? play(broadcast.end) : play(headAt(head.current), speed === "fast" ? 2 : 1));

  if (!record) return failed ? <div className="page-container"><ErrorBox message="Zápas se nepodařilo načíst. Zkus stránku otevřít znovu." /></div> : <PageLoading />;

  const { match, state, show, side, forfeit } = record;
  const hall = { matchId: id, venue: match.venueKey, idleClock: carpTime(match.kickoffAt), head, mine: side };
  if (choosing) {
    return <MatchDay match={match} busy={busy} onWatch={() => decide(true)} onSkip={() => decide(false)}
      court={<HallCourt {...hall} kits={show?.kits ?? null} broadcast={waiting} facts={NOTHING} finale="" onProgress={setProgress} />} />;
  }
  // Skóre a zápis se ukážou, až k nim záznam dojde. Bez záznamu (kontumace) platí výsledek.
  const told = progress && facts ? progress.told : null;
  const score = told ? told.score : match.homeScore != null && forfeit ? { home: match.homeScore, away: match.awayScore ?? 0 } : null;
  const seen = record.events.slice(0, told?.events ?? 0);
  const last = seen.at(-1);
  const minute = progress?.minute ?? 0;
  const ended = progress?.kind === "finale";
  const winner = facts?.winner ?? null;
  const stats = countStats(seen);
  const shirts = { home: show?.kits.home.shirt ?? clubColor(match.home), away: show?.kits.away.shirt ?? clubColor(match.away) };
  const nameOf = (playerId: string | null) => (show ? [show.home, show.away].flatMap((s) => [s.keeper, ...s.fours.flat(), ...s.bench]).find((p) => p.id === playerId)?.name : null) ?? "Hráč";
  const color = (s: "home" | "away") => clubColor(match[s]);
  const team = (s: "home" | "away") => ({ name: match[s].name, color: color(s), kit: show?.kits[s] ?? null, crest: <Link href={`/tym/${match[s].teamId}`} aria-label={match[s].name}><Crest club={match[s]} size={36} /></Link> });

  const current = last && last.minute === minute && progress?.kind === "minute" ? last : null;
  const attack = progress?.attack ?? null;
  const kick = progress?.kind === "shootout" && told && told.kicks > 0 ? facts?.kicks[told.kicks - 1] ?? null : null;
  const crowd = show?.crowd[minute] ?? match.quirk;
  // Když se na palubovce nic neděje, mluví tribuna; pruh má pak zlatou barvu turnaje.
  const strip = (() => {
    if (!facts || minute === 0) return { tone: null, color: CARP_GOLD, key: "quirk", line: { minute: null, lead: null, text: match.quirk, weight: null } };
    if (attack) return { tone: "attacking" as const, color: color(attack), key: `attack-${told?.events}`, line: null };
    if (current) return { tone: toneOf(current), color: color(current.side), key: `event-${seen.length}`, line: { minute, ...lineOf(current) } };
    if (kick) return { tone: kick.goal ? "goal" as const : "chance" as const, color: color(kick.side), key: `kick-${told?.kicks}`, line: { minute: null, lead: kick.goal ? { text: "DAL!", className: STRIP_LEAD.goal } : { text: "NEPROMĚNIL!", className: STRIP_LEAD.failed }, text: `${nameOf(kick.playerId)}, ${match[kick.side].name}.`, weight: null } };
    if (progress?.kind === "shootout") return { tone: "penalty" as const, color: CARP_GOLD, key: "shootout", line: { minute: null, lead: { text: "PENALTY!", className: STRIP_LEAD.penalty }, text: "V hale by bylo slyšet spadnout jehličí.", weight: null } };
    if (ended) return { tone: null, color: winner ? color(winner) : CARP_GOLD, key: "end", line: { minute: null, lead: { text: "Konec!", className: STRIP_LEAD.neutral }, text: winner ? `Radují se ${match[winner].name}.` : "Bod si odváží oba týmy a kapr si oddechl.", weight: null } };
    return { tone: null, color: CARP_GOLD, key: `crowd-${minute}-${progress?.kind}`, line: { minute, lead: null, text: crowd, weight: null } };
  })();

  return (
    <div className="max-w-4xl mx-auto px-3 py-2 space-y-1.5">
      <ReplayScoreboard home={team("home")} away={team("away")} score={score} running={facts !== null && !ended && progress?.kind !== "break"} status={statusLabel(record, progress)}
        progress={facts && !ended ? (minute / MATCH_MINUTES) * 100 : null} info={<><span>{matchTitle(match)}</span><span>{match.venue}</span></>} />

      {!forfeit && (
        <div className="rounded-b-xl overflow-hidden" style={{ background: "#0B1B22" }}>
          <HallCourt {...hall} kits={show?.kits ?? null} broadcast={broadcast} facts={courtFacts}
            finale={winner ? `Slaví ${match[winner].name}` : "Remíza, plácli si"} trophy={match.bracket === "carp" && match.stage === "final"} onProgress={setProgress} />
          {facts && (
            <>
              <TeamLabels home={{ name: match.home.name, shirt: shirts.home }} away={{ name: match.away.name, shirt: shirts.away }} />
              <div className="px-4 pb-3 space-y-1">
                <StatBar wide label="Střely" home={stats.home.shots} away={stats.away.shots} hc={shirts.home} ac={shirts.away} />
                <StatBar wide label="Zákroky" home={stats.home.saves} away={stats.away.saves} hc={shirts.home} ac={shirts.away} />
                {stats.home.suspensions + stats.away.suspensions > 0 && <StatBar wide label="Tresty" home={stats.home.suspensions} away={stats.away.suspensions} hc={shirts.home} ac={shirts.away} />}
              </div>
            </>
          )}
        </div>
      )}

      {/* Na mobilu je pruh hned pod obrazem, jinak by ho schovala spodní lišta; na počítači pod ovládáním jako v lize. */}
      <div className="flex flex-col gap-1.5">
        {facts && (
          <div className="order-2 sm:order-1 flex flex-wrap justify-center items-center gap-3 py-2">
            {!ended && <TransportButtons paused={paused} pauseDisabled={false} nextDisabled={false} onPrevious={() => skip(-1)} onPause={() => play(headAt(head.current), rate, !paused)} onNext={() => skip(1)} />}
            <div className={`flex justify-center gap-3 ${ended ? "flex-wrap" : ""}`}>
              {ended ? <><ActionButton color={CARP_COLOR} onClick={watch}>Přehrát zápas {"\u25B6"}</ActionButton><ActionButton color={CARP_COLOR} onClick={() => router.push("/kapr")}>Zpět na turnaj</ActionButton></>
                : <SpeedButtons value={rate === 2 ? "fast" : "live"} color={CARP_COLOR} onChange={changeSpeed} />}
            </div>
          </div>
        )}

        {!forfeit && <div className="order-1 sm:order-2"><CommentaryStrip tone={strip.tone} color={strip.color} attacker={attack ? match[attack].name : null} line={strip.line} idle="Výkop..." lineKey={strip.key} /></div>}
      </div>

      <KeyEvents events={seen.flatMap((e) => { const look = KEY_EVENTS[e.type]; return look ? [{ home: e.side === "home", minute: e.minute, name: nameOf(e.playerId), ...look }] : []; })} />

      <div className="space-y-3 pt-1.5">
        {match.status === "scheduled" && (
          <div className="card px-4 py-3 text-sm text-ink/80">
            {due ? "Zápas se zrovna dohrává, záznam tu bude za chvíli."
              : side ? <>Zápas se odehraje sám, u hry být nemusíš. Sestavu a taktiku nastav předem na <Link href="/kapr" className="font-bold text-pitch-600 hover:underline">stránce turnaje</Link> a záznam si pusť, kdy budeš chtít.</>
                : "Záznam tu bude, jakmile se zápas odehraje."}
          </div>
        )}
        {forfeit && <ErrorBox variant="light" message={forfeit === "both" ? "Ani jeden tým nedal dohromady dost hráčů. Rozhodl los." : `${forfeit === "home" ? match.home.name : match.away.name}: málo hráčů, zápas je kontumovaný.`} />}
      </div>

      {ended && state && <PlayerStats teams={(["home", "away"] as const).map((s) => ({ club: match[s], players: state[s].players ?? [], mine: side === s }))} />}
      {state && show && <ReplayLineups teams={[lineupOf(match.home, show.home, state.home), lineupOf(match.away, show.away, state.away)]} />}
      {seen.length > 0 && (
        <FoldedCard title={`Komentář (${seen.length})`}>
          <div className="max-h-[500px] overflow-y-auto border-t border-line">
            {seen.map((e, i) => <ListRow key={i} dense leading={<span className="text-meta font-heading font-bold tabular-nums text-pitch-700">{e.minute}&apos;</span>} detail={isGoal(e) ? <b className="text-ink">{e.text}</b> : e.text} />)}
          </div>
        </FoldedCard>
      )}
      {!facts && <div className="text-center"><Link href="/kapr" className="btn btn-ghost btn-md inline-block">Zpět na turnaj</Link></div>}
    </div>
  );
}
