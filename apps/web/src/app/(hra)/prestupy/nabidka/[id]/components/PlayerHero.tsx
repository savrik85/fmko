"use client";

import { LOAN_PLAYING_TIME_LABEL, type LoanPlayingTime } from "@/lib/loans";
import Link from "next/link";
import { FaceAvatar } from "@/components/players/face-avatar";
import { PositionBadge } from "@/components/ui";
import { InterestBadge, type PlayerInterest } from "./InterestBadge";
import type { TransferTerms } from "@okresni-masina/shared";
import { TermsBreakdown } from "@/components/transfers/transfer-terms";
import { formatKc } from "@/lib/format";

export interface PlayerSummary {
  id: string;
  first_name: string;
  last_name: string;
  age: number;
  position: string;
  overall_rating: number;
  avatar: Record<string, unknown>;
  skills: Record<string, number>;
  isOwn: boolean;
}

function skillColor(v: number): string {
  if (v >= 80) return "text-pitch-500";
  if (v >= 65) return "text-pitch-600";
  if (v >= 50) return "text-ink";
  return "text-muted";
}

function positionSkills(pos: string, skills: Record<string, number>): Array<[string, number]> {
  const pick = (keys: string[]) => keys.map<[string, number]>((k) => [k, skills[k] ?? 0]);
  const map: Record<string, Array<[string, string]>> = {
    GK: [["Brank.", "goalkeeping"]],
    DEF: [["Obrana", "defense"], ["Hlava", "heading"], ["Rychl.", "speed"]],
    MID: [["Přihr.", "passing"], ["Tech.", "technique"], ["Kreat.", "creativity"]],
    FWD: [["Střela", "shooting"], ["Rychl.", "speed"], ["Tech.", "technique"]],
  };
  const picks = map[pos] ?? map.MID;
  return picks.map<[string, number]>(([label, key]) => [label, skills[key] ?? 0]);
}

export function PlayerHero({
  player, offeredPlayers, currentAmount, offerType, loanDuration, loanPlayingTime,
  crossLeague, adminFee, terms, sellerName, message, playerInterest,
}: {
  player: PlayerSummary;
  offeredPlayers: PlayerSummary[];
  currentAmount: number;
  offerType: "transfer" | "loan";
  loanDuration: number | null;
  /** Podmínka hraní u hostování z inzerátu ('starter' | 'regular' | 'none'). */
  loanPlayingTime?: string | null;
  crossLeague: boolean;
  adminFee: number;
  terms: TransferTerms;
  sellerName?: string;
  message: string | null;
  playerInterest?: PlayerInterest | null;
}) {
  const hasAvatar = player.avatar && Object.keys(player.avatar).length > 0;
  // Dva hráči na výměnu se musí vejít vedle hlavního i na mobilu.
  const swapAvatarSize = offeredPlayers.length > 1 ? 60 : 72;
  const blurPrefix = player.isOwn ? "" : "~";
  const posSkills = positionSkills(player.position, player.skills);

  return (
    <div className="flex flex-col items-center gap-3 flex-shrink-0">
      <div className="flex items-center gap-2">
        {hasAvatar ? (
          <FaceAvatar faceConfig={player.avatar} size={140} />
        ) : (
          <div className="w-[140px] h-[168px] bg-gray-100 rounded-soft" />
        )}
        {offeredPlayers.length > 0 && (
          <>
            <div className="text-2xl text-muted shrink-0">⇄</div>
            {offeredPlayers.map((op) => (
              <Link key={op.id} href={`/hrac/${op.id}`} className="flex flex-col items-center gap-1 group">
                {op.avatar && Object.keys(op.avatar).length > 0 ? (
                  <FaceAvatar faceConfig={op.avatar} size={swapAvatarSize} />
                ) : (
                  <div className="bg-gray-100 rounded-soft" style={{ width: swapAvatarSize, height: Math.round(swapAvatarSize * 1.2) }} />
                )}
                <span className="text-micro font-heading font-bold text-muted uppercase tracking-wider">Na výměnu</span>
                <span className="font-heading font-bold text-xs group-hover:text-pitch-500 transition-colors text-center max-w-[80px] truncate">
                  {op.first_name} {op.last_name}
                </span>
              </Link>
            ))}
          </>
        )}
      </div>

      <div className="flex items-center gap-2">
        <Link href={`/hrac/${player.id}`} className="font-heading font-bold text-xl hover:text-pitch-500 underline decoration-pitch-500/20 transition-colors">
          {player.first_name} {player.last_name}
        </Link>
        <PositionBadge position={player.position as "GK" | "DEF" | "MID" | "FWD"} />
      </div>
      <div className="flex items-center gap-2 text-sm text-muted tabular-nums">
        <span>{player.age} let</span>
        <span>•</span>
        <span>{blurPrefix}{player.overall_rating} OVR</span>
      </div>
      {playerInterest && <InterestBadge interest={playerInterest} />}
      <div className="flex gap-3 text-xs">
        {posSkills.map(([label, value]) => (
          <div key={label} className="flex flex-col items-center tabular-nums">
            <span className="text-micro text-muted font-heading uppercase">{label}</span>
            <span className={`font-heading font-bold ${skillColor(value)}`}>{blurPrefix}{value}</span>
          </div>
        ))}
      </div>
      {!player.isOwn && (
        <div className="text-micro italic text-muted">Hodnoty ze scoutingu, zaokrouhleno na 5</div>
      )}

      <div className="mt-2 text-center">
        <div className="text-micro font-heading font-bold text-muted uppercase tracking-wider">
          {offerType === "loan"
            ? `Hostování${loanDuration ? ` na ${loanDuration} dní` : ""}`
            : offeredPlayers.length > 0 ? "Nabídka + výměna" : "Aktuální nabídka"}
        </div>
        <div className="font-heading font-[900] text-3xl tabular-nums text-pitch-500 mt-1">
          {currentAmount > 0 ? `${formatKc(currentAmount)}` : offeredPlayers.length > 0 ? "Bez doplatku" : "Zdarma"}
        </div>
        {offerType === "loan" && loanPlayingTime && loanPlayingTime !== "none" && (
          <div className="mt-1 text-sm">
            Podmínka: <span className="font-heading font-bold">{LOAN_PLAYING_TIME_LABEL[loanPlayingTime as LoanPlayingTime]?.toLowerCase()}</span>
          </div>
        )}
        {offerType === "transfer" && (terms.installments > 0 || terms.sellOnPct > 0 || terms.arrival) ? (
          <div className="mt-2 w-[280px] max-w-full text-left">
            <TermsBreakdown terms={terms} adminFee={crossLeague ? adminFee : 0} sellOnFor={sellerName} />
          </div>
        ) : crossLeague && adminFee > 0 && (
          <div className="text-sm text-muted mt-1 tabular-nums">
            + administrační poplatek {formatKc(adminFee)}
          </div>
        )}
        {message && (
          <div className="text-xs text-muted italic mt-2 max-w-[280px]">&ldquo;{message}&rdquo;</div>
        )}
      </div>
    </div>
  );
}
