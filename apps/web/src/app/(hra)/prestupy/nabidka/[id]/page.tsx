"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useTeam } from "@/context/team-context";
import { apiFetch, apiAction } from "@/lib/api";
import { PageLoading, StatusChip } from "@/components/ui";
import { TeamSide, type TeamSummary, type ManagerSummary } from "./components/TeamSide";
import { PlayerHero, type PlayerSummary } from "./components/PlayerHero";
import { OfferTimeline, type OfferEvent } from "./components/OfferTimeline";
import { ActionBar } from "./components/ActionBar";
import { MessageDialog } from "./components/MessageDialog";
import { type PlayerInterest } from "./components/InterestBadge";
import { markOffersSeen } from "@/lib/seen-offers";
import { coachDisplayName } from "@/lib/coach-name";
import { triggerMenuBadgesRefresh } from "@/hooks/use-menu-badges";
import { ARRIVAL_AFTER_SEASON, arrivalLabel, sellOnShare, type ArrivalWindow, type TransferTerms } from "@okresni-masina/shared";
import type { TermsValue } from "@/components/transfers/transfer-terms";

interface OfferDetail {
  offer: {
    id: string;
    player_id: string;
    from_team_id: string;
    to_team_id: string;
    offer_type: "transfer" | "loan";
    loan_duration: number | null;
    loan_playing_time?: string | null;
    offer_amount: number;
    counter_amount: number | null;
    message: string | null;
    reject_message: string | null;
    status: "pending" | "countered" | "accepted" | "rejected" | "withdrawn" | "expired";
    last_action_by: string | null;
    expires_at: string;
    created_at: string;
    resolved_at: string | null;
    is_virtual?: boolean;
    player_interest?: number | null;
    upfront_pct?: number | null;
    installments?: number | null;
    sell_on_pct?: number | null;
  };
  role: "buyer" | "seller";
  on_turn: boolean;
  player: PlayerSummary | null;
  /** Hráči, které kupující nabízí na výměnu (nejvýš dva). Starší API vracelo jednoho v `offeredPlayer`. */
  offeredPlayers?: PlayerSummary[];
  fromTeam: TeamSummary | null;
  toTeam: TeamSummary | null;
  fromManager: ManagerSummary | null;
  toManager: ManagerSummary | null;
  events: OfferEvent[];
  currentAmount: number;
  crossLeague: boolean;
  adminFee: number;
  playerInterest?: PlayerInterest | null;
  /** Trenér hráči slíbil prodej: odmítnutím slib poruší. */
  promiseWarning?: string | null;
  /** Podmínky posledního návrhu (záloha, splátky, procenta). Starší API je nevrací. */
  terms?: TransferTerms;
  /** Kolik kupující zaplatí při přijetí hned (záloha + administrační poplatek). */
  payNow?: number;
  /** Kdy jde v protinabídce domluvit pozdější příchod; null = jen hned. */
  arrivalWindow?: ArrivalWindow | null;
  /** Přijatá dohoda, podle které hráč teprve přijde. */
  delayedDeal?: { until: string; afterSeason: boolean } | null;
}

const statusLabel: Record<OfferDetail["offer"]["status"], string> = {
  pending: "Čeká na odpověď",
  countered: "Protinabídka",
  accepted: "Přijato",
  rejected: "Zamítnuto",
  withdrawn: "Staženo",
  expired: "Vypršelo",
};

export default function OfferDetailPage() {
  const params = useParams<{ id: string }>();
  // Ze seznamu nabídek: „Protinabídka" u přestupu otevře rovnou dialog tady (umí i splátky a procenta).
  // Adresa se čte až v prohlížeči, stejně jako u useTabParam (stránka se staticky exportuje).
  const [openCounter, setOpenCounter] = useState(false);
  // Prodávající hráče sám splácí nebo slíbil procenta: z ceny se mu hned strhne zbytek dluhu a procenta.
  const [owed, setOwed] = useState<{ remaining: number; to: string; pct: number; pctTo: string } | null>(null);
  useEffect(() => {
    setOpenCounter(new URLSearchParams(window.location.search).get("akce") === "protinabidka");
  }, []);
  const { teamId } = useTeam();
  const [data, setData] = useState<OfferDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [withdrawDialog, setWithdrawDialog] = useState(false);

  const refresh = useCallback(async () => {
    if (!teamId || !params.id) return;
    try {
      const res = await apiFetch<OfferDetail>(`/api/teams/${teamId}/offers/${params.id}`);
      setData(res);
      setError(null);
      if (res?.offer) {
        markOffersSeen({ incoming: [{ ...res.offer, on_turn: res.on_turn }] })
          .catch((e) => console.error("Uložení viděné nabídky:", e));
        triggerMenuBadgesRefresh();
      }
    } catch (e) {
      console.error("Failed to load offer detail:", e);
      setError(e instanceof Error ? e.message : "Nepodařilo se načíst nabídku");
    } finally {
      setLoading(false);
    }
  }, [teamId, params.id]);

  useEffect(() => {
    setLoading(true);
    refresh();
  }, [refresh]);

  const sellerPlayerId = data?.role === "seller" && data.offer.offer_type === "transfer" ? data.offer.player_id : null;
  useEffect(() => {
    if (!teamId || !sellerPlayerId) return;
    apiFetch<{ paying: { remaining: number; otherTeamName: string } | null; sellOnOwed: { pct: number; otherTeamName: string } | null }>(
      `/api/teams/${teamId}/players/${sellerPlayerId}/obligations`,
    ).then((r) => setOwed(r.paying || r.sellOnOwed ? {
      remaining: r.paying?.remaining ?? 0, to: r.paying?.otherTeamName ?? "",
      pct: r.sellOnOwed?.pct ?? 0, pctTo: r.sellOnOwed?.otherTeamName ?? "",
    } : null))
      .catch((e) => console.error("load player obligations for sale:", e));
  }, [teamId, sellerPlayerId]);

  if (loading && !data) {
    return <PageLoading />;
  }
  if (error || !data) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <Link href="/prestupy" className="inline-flex items-center gap-1 text-sm font-heading font-bold text-muted hover:text-pitch-500 transition-colors mb-4">
          ← Zpět na přestupy
        </Link>
        <div className="card p-6 text-center">
          <div className="text-red-600 font-heading font-bold">{error ?? "Nabídka nenalezena"}</div>
        </div>
      </div>
    );
  }

  const { offer, role, on_turn, player, offeredPlayers = [], fromTeam, toTeam, fromManager, toManager, events, currentAmount, crossLeague, adminFee, playerInterest } = data;
  const terms: TransferTerms = data.terms ?? { amount: currentAmount, upfrontPct: 100, installments: 0, sellOnPct: 0 };
  const payNow = data.payNow ?? currentAmount + adminFee;
  // Splátky a procenta se vyjednávají jen u trvalého přestupu mezi lidmi.
  const termsNegotiable = offer.offer_type === "transfer" && !offer.is_virtual;
  // Slib přebíjí obecné varování: odmítnutím by se porušil (hráč se rozzuří naplno).
  const rejectWarning = data.promiseWarning
    ? `🤞 ${data.promiseWarning}`
    : role === "seller" && (playerInterest?.level ?? 0) >= 2
      ? `⚠️ ${player?.first_name ?? "Hráč"} o přestup stojí, odmítnutí mu srazí náladu.`
      : null;
  const isActive = offer.status === "pending" || offer.status === "countered";
  const playerWantsOut = role === "seller" && (playerInterest?.level ?? 0) >= 2;
  // Lhůta na odpověď běží od posledního tahu, pak nabídka propadne (u prodávajícího jako odmítnutí).
  const replyDeadline = new Date(offer.expires_at).toLocaleString("cs-CZ", {
    weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const myTeam = role === "buyer" ? fromTeam : toTeam;
  const myBudget = myTeam?.budget ?? null;
  // Na splátky stačí mít na zálohu, zbytek se strhává každé pondělí.
  const canAfford = role === "buyer"
    ? myBudget != null && myBudget >= payNow
    : true;

  const playerName = player ? `${player.first_name} ${player.last_name}` : "hráče";

  const accept = async (message: string) => {
    await apiAction(apiFetch(`/api/teams/${teamId}/offers/${offer.id}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: message || undefined }),
    }), "Přijetí nabídky se nezdařilo");
    // I po chybě znovu načíst: nabídku mohla mezitím vyřídit druhá strana nebo jiné okno
    // a stránka by dál ukazovala tlačítka ke stavu, který už neplatí.
    await refresh();
  };

  const counter = async (amount: number, message: string, counterTerms: TermsValue | null, swapIds: string[] | null) => {
    await apiAction(apiFetch(`/api/teams/${teamId}/offers/${offer.id}/counter`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount, message: message || undefined, ...(counterTerms ?? {}), ...(swapIds ? { swapPlayerIds: swapIds } : {}) }),
    }), "Protinabídka se nezdařila");
    // I po chybě znovu načíst: nabídku mohla mezitím vyřídit druhá strana nebo jiné okno
    // a stránka by dál ukazovala tlačítka ke stavu, který už neplatí.
    await refresh();
  };

  const reject = async (message: string) => {
    await apiAction(apiFetch(`/api/teams/${teamId}/offers/${offer.id}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: message || undefined }),
    }), "Odmítnutí se nezdařilo");
    // I po chybě znovu načíst: nabídku mohla mezitím vyřídit druhá strana nebo jiné okno
    // a stránka by dál ukazovala tlačítka ke stavu, který už neplatí.
    await refresh();
  };

  const withdraw = async (message: string) => {
    await apiAction(apiFetch(`/api/teams/${teamId}/offers/${offer.id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: message || undefined }),
    }), "Stažení se nezdařilo");
    // I po chybě znovu načíst: nabídku mohla mezitím vyřídit druhá strana nebo jiné okno
    // a stránka by dál ukazovala tlačítka ke stavu, který už neplatí.
    await refresh();
  };

  const defaultCounterAmount = role === "seller"
    ? Math.max(1, Math.round(currentAmount * 1.25))
    : Math.max(1, Math.round(currentAmount * 0.85));

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-4">
      <Link href="/prestupy" className="inline-flex items-center gap-1 text-sm font-heading font-bold text-muted hover:text-pitch-500 transition-colors">
        ← Zpět na přestupy
      </Link>

      <div className="card p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h1 className="font-heading font-[900] text-2xl sm:text-3xl">Jednání o přestupu</h1>
          <StatusChip tone="neutral">
            {statusLabel[offer.status]}
          </StatusChip>
        </div>

        {/* Mobile: hráč nahoře přes celou šířku, trenéři pod ním v gridu 2 sloupce */}
        <div className="sm:hidden space-y-4">
          {player && (
            <div className="flex justify-center">
              <PlayerHero
                player={player}
                offeredPlayers={offeredPlayers}
                currentAmount={currentAmount}
                offerType={offer.offer_type}
                loanDuration={offer.loan_duration}
                loanPlayingTime={offer.loan_playing_time ?? null}
                crossLeague={crossLeague}
                adminFee={adminFee}
                terms={terms}
                sellerName={toTeam?.name}
                message={offer.message}
                playerInterest={playerInterest}
              />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 border-t border-gray-100 pt-4">
            {fromTeam && (
              <TeamSide
                team={fromTeam}
                manager={fromManager}
                label={role === "buyer" ? "Já (kupec)" : "Soupeř (kupec)"}
                alignment="left"
              />
            )}
            {toTeam && (
              <TeamSide
                team={toTeam}
                manager={toManager}
                label={role === "seller" ? "Já (prodávající)" : "Soupeř (prodávající)"}
                alignment="right"
              />
            )}
          </div>
        </div>

        {/* Desktop: face-off horizontální */}
        <div className="hidden sm:flex sm:items-start sm:justify-between sm:gap-6">
          {fromTeam && (
            <TeamSide
              team={fromTeam}
              manager={fromManager}
              label={role === "buyer" ? "Já (kupec)" : "Soupeř (kupec)"}
              alignment="left"
            />
          )}
          {player && (
            <PlayerHero
              player={player}
              offeredPlayers={offeredPlayers}
              currentAmount={currentAmount}
              offerType={offer.offer_type}
              loanDuration={offer.loan_duration}
                loanPlayingTime={offer.loan_playing_time ?? null}
              crossLeague={crossLeague}
              adminFee={adminFee}
              terms={terms}
              sellerName={toTeam?.name}
              message={offer.message}
              playerInterest={playerInterest}
            />
          )}
          {toTeam && (
            <TeamSide
              team={toTeam}
              manager={toManager}
              label={role === "seller" ? "Já (prodávající)" : "Soupeř (prodávající)"}
              alignment="right"
            />
          )}
        </div>
      </div>

      <div className="card p-4 sm:p-6">
        <h2 className="font-heading font-bold text-sm uppercase tracking-wider text-muted mb-3">Historie vyjednávání</h2>
        <OfferTimeline
          events={events}
          myTeamId={teamId ?? ""}
          fromTeamId={offer.from_team_id}
          toTeamId={offer.to_team_id}
          fromManager={fromManager ? { avatar: fromManager.avatar, name: coachDisplayName(fromManager.name, fromManager.coachIsAi === true) } : null}
          toManager={toManager ? { avatar: toManager.avatar, name: coachDisplayName(toManager.name, toManager.coachIsAi === true) } : null}
          hasSwap={offeredPlayers.length > 0}
        />
      </div>

      <div className="card p-4 sm:p-6">
        {offer.status === "accepted" && (
          <div className="text-center py-2 font-heading font-bold text-pitch-500">
            ✅ Nabídka přijata
            {data.delayedDeal && (
              <div className="text-sm text-ink font-normal mt-1">
                {role === "buyer" ? "Hráč je tvůj a přijde" : "Hráč u tebe dohrává a odejde"} {arrivalLabel(data.delayedDeal.afterSeason ? ARRIVAL_AFTER_SEASON : data.delayedDeal.until)}.
              </div>
            )}
          </div>
        )}
        {offer.status === "rejected" && (
          <div className="text-center py-2 font-heading font-bold text-red-600">
            ❌ Nabídka odmítnuta
            {offer.reject_message && <div className="text-sm italic text-muted font-normal mt-1">&ldquo;{offer.reject_message}&rdquo;</div>}
          </div>
        )}
        {offer.status === "withdrawn" && (
          <div className="text-center py-2 font-heading font-bold text-muted">↩️ Nabídka stažena</div>
        )}
        {offer.status === "expired" && (
          <div className="text-center py-2 font-heading font-bold text-muted">⌛ Nabídka vypršela</div>
        )}
        {isActive && (
          <ActionBar
            role={role}
            waiting={!on_turn}
            currentAmount={currentAmount}
            defaultCounter={defaultCounterAmount}
            terms={terms}
            termsNegotiable={termsNegotiable}
            arrivalWindow={data.arrivalWindow ?? null}
            adminFee={adminFee}
            payNow={payNow}
            canAfford={canAfford}
            initialDialog={openCounter && !offer.is_virtual ? "counter" : null}
            saleDeductions={role === "seller" && owed ? {
              settle: owed.remaining, settleTo: owed.to,
              sellOnPct: owed.pct, sellOnTo: owed.pctTo, sellOn: sellOnShare(currentAmount, owed.pct),
              withSwap: offeredPlayers.length > 0,
            } : null}
            hideCounter={!!offer.is_virtual}
            hasSwap={offeredPlayers.length > 0}
            swap={offer.offer_type === "transfer" && !offer.is_virtual
              ? { buyerTeamId: offer.from_team_id, currentIds: offeredPlayers.map((p) => p.id), targetPlayerId: offer.player_id }
              : null}
            rejectWarning={rejectWarning}
            onAccept={accept}
            onCounter={counter}
            onReject={reject}
          />
        )}
        {isActive && (
          <p className="mt-3 text-center text-sm text-muted">
            {on_turn
              ? <>Odpověz do <span className="font-heading font-bold text-ink">{replyDeadline}</span>, jinak nabídka propadne{playerWantsOut ? ` a ${player?.first_name ?? "hráč"} to vezme jako odmítnutí` : ""}.</>
              : <>Soupeř má na odpověď čas do <span className="font-heading font-bold text-ink">{replyDeadline}</span>, pak nabídka propadne.</>}
          </p>
        )}
        {isActive && (
          <div className="mt-4 text-center">
            <button onClick={() => setWithdrawDialog(true)} className="text-xs text-muted hover:text-red-600 underline transition-colors">
              {role === "buyer" ? "Stáhnout svou nabídku" : "Ukončit jednání"}
            </button>
          </div>
        )}
      </div>

      {withdrawDialog && (
        <MessageDialog
          title={role === "buyer" ? "Stáhnout nabídku?" : "Ukončit jednání?"}
          description={role === "buyer"
            ? "Nabídka bude zrušena. Novou můžeš poslat kdykoli."
            : playerWantsOut
              ? `Jednání bude ukončeno. ${player?.first_name ?? "Hráč"} o přestup stojí, vezme to jako odmítnutí a spadne mu nálada.`
              : "Jednání bude ukončeno."}
          confirmLabel={role === "buyer" ? "Stáhnout" : "Ukončit"}
          confirmColor="red"
          onCancel={() => setWithdrawDialog(false)}
          onConfirm={async (msg) => { await withdraw(msg); setWithdrawDialog(false); }}
        />
      )}
    </div>
  );
}
