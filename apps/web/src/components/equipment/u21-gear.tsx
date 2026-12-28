"use client";

/**
 * Vybavení U21 na stránce Vybavení: osm věcí do zápasu. Ceny, zámky i účinky počítá server
 * (api services/u21-equipment.ts), karty vypadají stejně jako u áčka.
 */

import { useState } from "react";
import { GearCondition } from "@/components/equipment/gear-condition";
import { LockDetail, UpgradeAction, UpgradeCard, UpgradeGrid, upgradeButtonClass, useConfirm, type LockDetailData } from "@/components/ui";
import { EQUIPMENT_ICONS } from "@/app/(hra)/vybaveni/types";
import { apiAction, apiFetch } from "@/lib/api";
import { formatKc } from "@/lib/format";

export interface U21GearItem {
  category: string;
  label: string;
  level: number;
  condition: number;
  description: string;
  /** Co dělá v zápase, `null` = U21 věc nemá. */
  effect: string | null;
  upgrade: {
    level: number; cost: number; description: string; effect: string;
    locked: boolean; lockReason: string | null; lockDetail: LockDetailData | null; lockHint: string | null;
  } | null;
  /** `null` = opravovat není co. */
  repairCost: number | null;
}

/** `onChanged` načte stránku znovu, platí se z peněz klubu. */
export function U21Gear({ teamId, gear, budget, onChanged }: {
  teamId: string;
  gear: U21GearItem[];
  budget: number;
  onChanged: () => Promise<void>;
}) {
  const [acting, setActing] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm({ sheet: true });

  const send = async (action: "upgrade" | "repair", item: { category: string; level?: number }, failure: string) => {
    setActing(`${action}-${item.category}`);
    await apiAction(apiFetch(`/api/teams/${teamId}/u21/equipment/${action}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item),
    }), failure);
    // I po chybě: nákup mohl projít a cestou se ztratila jen odpověď, stará nabídka by lhala.
    await onChanged().catch((e) => console.error("vybavení U21 po akci:", e));
    setActing(null);
  };

  const buy = async ({ category, label, upgrade }: U21GearItem) => {
    if (!upgrade || acting) return;
    const ok = await confirm({
      title: `Koupit U21: ${label}, úroveň ${upgrade.level}?`,
      description: upgrade.description,
      details: [
        { label: "Bonus", value: upgrade.effect, color: "text-pitch-500" },
        { label: "Cena", value: `−${formatKc(upgrade.cost)}`, color: "text-card-red" },
      ],
      confirmLabel: `Koupit za ${formatKc(upgrade.cost)}`,
    });
    if (ok) await send("upgrade", { category, level: upgrade.level }, "Nákup pro U21 se nezdařil");
  };

  const repair = async ({ category, label, condition, repairCost }: U21GearItem) => {
    if (repairCost === null || acting) return;
    const ok = await confirm({
      title: `Opravit U21: ${label}?`,
      description: `Stav ${condition} % se obnoví na 100 %.`,
      details: [{ label: "Cena", value: `−${formatKc(repairCost)}`, color: "text-card-red" }],
      confirmLabel: `Opravit za ${formatKc(repairCost)}`,
    });
    if (ok) await send("repair", { category }, "Oprava pro U21 se nezdařila");
  };

  return (
    <>
      {dialog}
      <p className="text-sm text-muted">
        Tyhle věci pomáhají U21 v zápasech, trénuje se na vybavení klubu. Když koupíš áčku lepší kus, starý dostane U21 zdarma. Rovnou
        pro U21 je všechno za polovinu. Čísla platí v plném stavu, s opotřebením slábnou.
      </p>
      <UpgradeGrid>
        {gear.map((item) => {
          const { category, label, description, level, condition, effect, upgrade, repairCost } = item;
          return (
            <UpgradeCard key={category} icon={EQUIPMENT_ICONS[category] ?? "📦"} title={label} description={description} level={level}>
              {level > 0 && <GearCondition value={condition} />}
              {effect && <div className="text-sm text-pitch-600 leading-snug">{effect}</div>}

              {upgrade && !upgrade.locked && (
                <UpgradeAction action={
                  <button onClick={() => buy(item)} disabled={budget < upgrade.cost || !!acting} className={upgradeButtonClass()}>
                    {acting === `upgrade-${category}` ? "…" : "Koupit"}
                  </button>
                }>
                  <div>
                    <span className="font-heading font-bold">Úroveň {upgrade.level}</span>{" "}
                    <span className="text-muted">·</span>{" "}
                    <span className="font-heading font-bold tabular-nums">{formatKc(upgrade.cost)}</span>
                  </div>
                  <div className="text-pitch-600 leading-snug">{upgrade.effect}</div>
                </UpgradeAction>
              )}
              {upgrade?.locked && <LockDetail detail={upgrade.lockDetail ?? undefined} hint={upgrade.lockHint ?? undefined} fallback={upgrade.lockReason ?? undefined} />}
              {!upgrade && <div className="text-sm text-pitch-600 font-heading font-bold">Maximální úroveň</div>}

              {repairCost !== null && (
                <UpgradeAction action={
                  <button onClick={() => repair(item)} disabled={budget < repairCost || !!acting} className={upgradeButtonClass("secondary")}>
                    {acting === `repair-${category}` ? "…" : "Opravit"}
                  </button>
                }>
                  <span className="text-muted">Oprava na 100 %: <span className="font-heading font-bold text-ink tabular-nums whitespace-nowrap">{formatKc(repairCost)}</span></span>
                </UpgradeAction>
              )}
            </UpgradeCard>
          );
        })}
      </UpgradeGrid>
    </>
  );
}
