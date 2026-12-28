"use client";

import { useState, useEffect, useCallback, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTeam } from "@/context/team-context";
import { useGuideVisit } from "@/components/team/first-week-guide";
import { apiAction, apiFetch, type Team } from "@/lib/api";
import { SectionLabel, useConfirm, LockDetail, Tabs, PageLoading, UpgradeCard, UpgradeGrid, UpgradeAction, upgradeButtonClass } from "@/components/ui";
import { amenityDetail, withAmenityNote } from "@/lib/amenity-outlook";
import { AmenityGainChip } from "@/components/equipment/amenity-gain-chip";
import { GearCondition } from "@/components/equipment/gear-condition";
import { U21Gear, type U21GearItem } from "@/components/equipment/u21-gear";
import { SellDialog } from "./SellDialog";
import { BazarTab } from "./BazarTab";
import { EQUIPMENT_ICONS, condColor, daysLeft, type BazarData, type BazarListing, type EquipmentData, type MyListing, type RepairOption, type SellOption, type UpgradeOption } from "./types";
import { formatKc } from "@/lib/format";

type Tab = "mine" | "u21" | "bazar";

/** Áčko koupilo lepší kus a ten starý byl lepší než to, co měla U21. */
function HandedDownNote() {
  return <p role="status" className="text-sm text-pitch-600">Starý kus dostala <Link href="/vybaveni?tab=u21" className="underline">U21</Link>.</p>;
}

// useSearchParams (deep-link ?tab=bazar) musí být pod Suspense, jinak build padá
// na prerenderu — stejný vzor jako liga/page.tsx:90.
export default function EquipmentPageWrapper() {
  return (
    <Suspense fallback={<PageLoading />}>
      <EquipmentPage />
    </Suspense>
  );
}

function EquipmentPage() {
  const { teamId } = useTeam();
  useGuideVisit("equipment");
  const router = useRouter();
  const searchParams = useSearchParams();

  const [data, setData] = useState<EquipmentData | null>(null);
  const [bazar, setBazar] = useState<BazarData | null>(null);
  /** `null` = klub U21 nemá, nebo se její vybavení nenačetlo. */
  const [u21Gear, setU21Gear] = useState<U21GearItem[] | null>(null);
  const [handedDown, setHandedDown] = useState<string | null>(null);
  const [team, setTeam] = useState<Team | null>(null);
  const [loading, setLoading] = useState(true);
  const [bazarLoading, setBazarLoading] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [selling, setSelling] = useState<SellOption | null>(null);
  const [bonusesOpen, setBonusesOpen] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirm({ sheet: true });

  // Deep-link z SMS a notifikací míří rovnou na bazar.
  const requested = searchParams.get("tab");
  const tab: Tab = requested === "bazar" ? "bazar" : requested === "u21" && u21Gear ? "u21" : "mine";
  const setTab = (next: Tab) => {
    setHandedDown(null);
    router.replace(next === "mine" ? "/vybaveni" : `/vybaveni?tab=${next}`, { scroll: false });
  };

  const refresh = useCallback(async () => {
    if (!teamId) return;
    const [eq, t, youth] = await Promise.all([
      apiFetch<EquipmentData>(`/api/teams/${teamId}/equipment`),
      apiFetch<Team>(`/api/teams/${teamId}`),
      apiFetch<{ gear: U21GearItem[] }>(`/api/teams/${teamId}/u21/equipment`).catch((e: Error & { status?: number }) => {
        if (e.status !== 404) console.error("vybavení U21:", e);
        return null;
      }),
    ]);
    setData(eq); setTeam(t); setU21Gear(youth?.gear ?? null);
  }, [teamId]);

  const refreshBazar = useCallback(async () => {
    if (!teamId) return;
    setBazarLoading(true);
    try {
      setBazar(await apiFetch<BazarData>(`/api/teams/${teamId}/equipment-market`));
    } catch (e) {
      console.error("bazar load failed:", e);
    } finally {
      setBazarLoading(false);
    }
  }, [teamId]);

  useEffect(() => {
    if (!teamId) return;
    refresh().then(() => setLoading(false)).catch((e) => { console.error("equipment load failed:", e); setLoading(false); });
  }, [teamId, refresh]);

  useEffect(() => {
    if (tab === "bazar" && teamId && !bazar) refreshBazar();
  }, [tab, teamId, bazar, refreshBazar]);

  const refreshAll = async () => {
    await refresh();
    await refreshBazar();
  };

  /** Nákup v obchodě i v bazaru. Když starý kus převzala U21, stránka to po něm řekne. */
  const buy = async (category: string, purchase: Promise<{ handedDown?: boolean }>, failure: string) => {
    if (!(await apiAction(purchase, failure))) return;
    setHandedDown((await purchase).handedDown ? category : null);
    await refreshAll();
  };

  const handleUpgrade = async (u: UpgradeOption) => {
    if (!teamId || acting) return;
    const ok = await confirm({
      title: `Vylepšit ${u.label} na úroveň ${u.nextLevel}?`,
      // Ozvučení má společný strop zázemí: co klubu opravdu přidá, musí být vidět před platbou.
      description: withAmenityNote(u.description, u.amenity),
      details: [
        { label: "Bonus", value: u.effect, color: "text-pitch-500" },
        ...(u.amenity ? [amenityDetail(u.amenity)] : []),
        { label: "Cena", value: `−${formatKc(u.cost)}`, color: "text-card-red" },
      ],
      confirmLabel: `Koupit za ${formatKc(u.cost)}`,
    });
    if (!ok) return;
    setActing(u.category);
    await buy(u.category, apiFetch(`/api/teams/${teamId}/equipment/upgrade`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: u.category }),
    }), "Vylepšení se nezdařilo");
    setActing(null);
  };

  /** Samotné provedení opravy. Bez potvrzení — to si řeší volající. */
  const repairNow = async (category: string) => {
    if (!teamId || acting) return;
    setActing("r-" + category);
    if (await apiAction(apiFetch(`/api/teams/${teamId}/equipment/repair`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category }),
    }), "Oprava se nezdařila")) await refreshAll();
    setActing(null);
    setSelling(null);
  };

  const handleRepair = async (category: string, label: string, condition: number, cost: number) => {
    if (!teamId || acting) return;
    const ok = await confirm({
      title: `Opravit ${label}?`,
      description: `Stav ${condition} % se obnoví na 100 %.`,
      details: [{ label: "Cena", value: `−${formatKc(cost)}`, color: "text-card-red" }],
      confirmLabel: `Opravit za ${formatKc(cost)}`,
    });
    if (!ok) return;
    await repairNow(category);
  };

  const handleList = async (category: string, price: number) => {
    if (!teamId || acting) return;
    setActing("sell-" + category);
    if (await apiAction(apiFetch(`/api/teams/${teamId}/equipment-market/list`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, price }),
    }), "Vystavení se nezdařilo")) {
      setSelling(null);
      await refreshAll();
    }
    setActing(null);
  };

  // Bez useConfirm — dialog prodeje je otevřený a druhý modal nad ním by se schoval
  // za něj. Potvrzení řeší SellDialog dvoukrokovým tlačítkem.
  const handlePawn = async (category: string) => {
    if (!teamId || acting || !selling) return;
    setActing("pawn-" + category);
    if (await apiAction(apiFetch(`/api/teams/${teamId}/equipment/pawn`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category }),
    }), "Zastavení se nezdařilo")) {
      setSelling(null);
      await refreshAll();
    }
    setActing(null);
  };

  const handleWithdraw = async (listing: MyListing) => {
    if (!teamId || acting) return;
    setActing("w-" + listing.id);
    if (await apiAction(apiFetch(`/api/teams/${teamId}/equipment-market/${listing.id}`, { method: "DELETE" }),
      "Stažení se nezdařilo")) await refreshAll();
    setActing(null);
  };

  const handleBuy = async (l: BazarListing) => {
    if (!teamId || acting) return;
    // Level × stav — po koupi může efektivní úroveň i klesnout, ať to hráč vidí předem.
    const myEffective = data?.categories.find((c) => c.key === l.category)?.effectiveLevel ?? 0;
    const newEffective = Math.round(l.level * (l.condition / 100) * 10) / 10;

    const details = [
      { label: "Úroveň", value: `${l.myLevel} → ${l.level}`, color: "text-pitch-500" },
      { label: "Stav", value: `${l.condition} %`, color: condColor(l.condition) },
      { label: "Efektivní úroveň", value: `${myEffective} → ${newEffective}`, color: newEffective >= myEffective ? "text-pitch-500" : "text-card-red" },
      ...(l.amenity ? [amenityDetail(l.amenity)] : []),
      { label: "Cena", value: `−${formatKc(l.price)}`, color: "text-card-red" },
    ];
    if (l.repairCostAfterBuy > 0) {
      details.push({ label: "Oprava na 100 %", value: formatKc(l.repairCostAfterBuy), color: "text-muted" });
    }

    const ok = await confirm({
      title: `Koupit ${l.categoryLabel} od ${l.teamName}?`,
      description: withAmenityNote(newEffective < myEffective
        ? "Pozor: vybavení je sice vyšší úrovně, ale v horším stavu, efektivní úroveň ti klesne. Po opravě bude vyšší."
        : l.levelDescription, l.amenity),
      details,
      confirmLabel: `Koupit za ${formatKc(l.price)}`,
    });
    if (!ok) return;
    setActing("b-" + l.id);
    await buy(l.category, apiFetch(`/api/teams/${teamId}/equipment-market/${l.id}/buy`, { method: "POST" }), "Nákup se nezdařil");
    setActing(null);
  };

  const handleReport = async (l: BazarListing) => {
    if (!teamId || acting) return;
    const ok = await confirm({
      title: "Nahlásit inzerát policii?",
      description: "Inzerát hned zmizí z bazaru a policie ho přidá k vyšetřování krádeže. Když pachatele najde, cizí zloděj věci vrátí a hráč z kádru se odhalí. Policie řeší jednu krádež jen jednou.",
      details: [{ label: "Vybavení", value: `${l.categoryLabel}, úroveň ${l.level}`, color: "text-muted" }],
      confirmLabel: "Nahlásit policii",
    });
    if (!ok) return;
    setActing("n-" + l.id);
    if (await apiAction(apiFetch(`/api/teams/${teamId}/equipment-market/${l.id}/nahlasit`, { method: "POST" }),
      "Nahlášení se nezdařilo")) await refreshAll();
    setActing(null);
  };

  if (loading) return <PageLoading />;
  if (!data || !team) return <div className="page-container">Data nenalezena.</div>;

  const fx = data.effects;
  const activeEffects = [
    fx.trainingMultiplier > 1.01 && { label: "Trénink", value: `+${Math.round((fx.trainingMultiplier - 1) * 100)}%`, icon: "🏋" },
    fx.tacticsTrainingBonus > 0.01 && { label: "Taktický trénink", value: `+${Math.round(fx.tacticsTrainingBonus * 100)}%`, icon: "📋" },
    fx.matchTechniqueMod > 0 && { label: "Technika", value: `+${fx.matchTechniqueMod}`, icon: "⚡" },
    fx.moraleMod > 0 && { label: "Morálka", value: `+${fx.moraleMod}`, icon: "💪" },
    fx.injurySeverityMod > 0.01 && { label: "Ochrana", value: `-${Math.round(fx.injurySeverityMod * 100)}%`, icon: "🛡" },
    fx.conditionDrainMod > 0.01 && { label: "Výdrž", value: `-${Math.round(fx.conditionDrainMod * 100)}%`, icon: "🔋" },
    fx.gkBonus > 0 && { label: "Brankář", value: `+${fx.gkBonus}`, icon: "🧤" },
    fx.teamChemistryMod > 0 && { label: "Chemie", value: `+${fx.teamChemistryMod}`, icon: "🤝" },
    (fx.injuryDaysReduction ?? 0) > 0 && { label: "Ošetření", value: `zranění o ${fx.injuryDaysReduction} ${fx.injuryDaysReduction === 1 ? "den" : "dny"} kratší`, icon: "🩺" },
    (fx.attendanceBonus ?? 0) > 0.001 && { label: "Docházka", value: `+${Math.round((fx.attendanceBonus ?? 0) * 100)} p.b.`, icon: "🚐" },
    (fx.commuteAbsenceMod ?? 0) > 0.01 && { label: "Dojíždění", value: `-${Math.round((fx.commuteAbsenceMod ?? 0) * 100)}% absencí`, icon: "🛣" },
    (fx.conditionRegenBonus ?? 0) > 0 && { label: "Regenerace", value: `+${fx.conditionRegenBonus} denně`, icon: "💪" },
    (fx.setPiecesMod ?? 0) > 0 && { label: "Standardky", value: `+${fx.setPiecesMod}`, icon: "🧱" },
    (fx.moraleTargetBonus ?? 0) > 0 && { label: "Nálada kabiny", value: `+${fx.moraleTargetBonus}`, icon: "🍖" },
    (fx.crowdMod ?? 0) > 0.01 && { label: "Návštěva", value: `+${Math.round((fx.crowdMod ?? 0) * 100)}%`, icon: "📣" },
    (fx.weatherResistMod ?? 0) > 0.01 && { label: "Počasí", value: `-${Math.round((fx.weatherResistMod ?? 0) * 100)}% postih`, icon: "🧥" },
    (fx.youthTrainingMod ?? 0) > 0.01 && { label: "Mladíci", value: `+${Math.round((fx.youthTrainingMod ?? 0) * 100)}%`, icon: "📹" },
    (fx.equipCareMod ?? 0) > 0.01 && { label: "Údržba vybavení", value: `-${Math.round((fx.equipCareMod ?? 0) * 100)}% chátrání`, icon: "🧺" },
    (fx.pitchCareMod ?? 0) > 0.01 && { label: "Trávník", value: `${Math.round((fx.pitchCareMod ?? 0) * 100)}% dní bez opotřebení`, icon: "🚜" },
    (fx.hangoverMod ?? 0) > 0.01 && { label: "Kocovina", value: `-${Math.round((fx.hangoverMod ?? 0) * 100)}%`, icon: "☕" },
    (fx.lateFatigueMod ?? 0) > 0.01 && { label: "Únava v závěru", value: `-${Math.round((fx.lateFatigueMod ?? 0) * 100)}%`, icon: "🥤" },
    (fx.raffleIncomePerFan ?? 0) > 0 && { label: "Tombola", value: `+${fx.raffleIncomePerFan} Kč z diváka`, icon: "🎟" },
    (fx.fanSatisfactionMod ?? 0) > 0 && { label: "Atmosféra", value: `+${fx.fanSatisfactionMod} spokojenost`, icon: "🎙" },
    (fx.loyaltyMod ?? 0) > 0.01 && { label: "Věrnost", value: `truc -${Math.round((fx.loyaltyMod ?? 0) * 100)}%`, icon: "🏆" },
    (fx.theftRiskMul ?? 1) < 0.99 && { label: "Zabezpečení", value: `vloupání zvenku -${Math.round((1 - (fx.theftRiskMul ?? 1)) * 100)}%`, icon: "🔒" },
    (fx.cameraCoverage ?? 0) > 0 && { label: "Kamery", value: fx.cameraCoverage === 2 ? "celý areál" : "kabiny a sklad", icon: "📹" },
  ].filter(Boolean) as { label: string; value: string; icon: string }[];

  const sellByCategory = new Map((data.sellOptions ?? []).map((s) => [s.category, s]));
  const bazarCount = bazar?.listings.length ?? 0;

  return (
    <div className="page-container space-y-5">
      {confirmDialog}
      <SellDialog
        option={selling}
        busy={!!acting}
        onClose={() => setSelling(null)}
        onList={handleList}
        onPawn={handlePawn}
        onRepair={repairNow}
      />

      {/* Tab bar */}
      <Tabs
        value={tab}
        onChange={setTab}
        ariaLabel="Vybavení"
        items={[
          { key: "mine", label: u21Gear ? "Áčko" : "Moje vybavení" },
          ...(u21Gear ? [{ key: "u21" as const, label: "U21" }] : []),
          { key: "bazar", label: "Bazar", count: bazarCount || null },
        ]}
      />

      {tab === "u21" && u21Gear && teamId ? (
        <U21Gear teamId={teamId} gear={u21Gear} budget={team.budget} onChanged={refresh} />
      ) : tab === "bazar" ? (
        <>
          {handedDown && <HandedDownNote />}
          <BazarTab
            data={bazar}
            loading={bazarLoading}
            budget={team.budget}
            busy={acting}
            onBuy={handleBuy}
            onWithdraw={handleWithdraw}
            onReport={handleReport}
          />
        </>
      ) : (
        <>
          {/* ═══ Active effects ═══ */}
          {/* Na mobilu se sbaluje — s 19 kategoriemi vytlačí seznam bonusů karty
              vybavení pod okraj obrazovky. Na širokém displeji je pořád rozbalené. */}
          {activeEffects.length > 0 && (
            <div className="card p-4 sm:p-5">
              <button
                type="button"
                onClick={() => setBonusesOpen((v) => !v)}
                aria-expanded={bonusesOpen}
                className="w-full flex items-center justify-between gap-2 sm:pointer-events-none"
              >
                <SectionLabel>Aktivní bonusy ({activeEffects.length})</SectionLabel>
                <span className={`sm:hidden text-muted text-sm transition-transform ${bonusesOpen ? "rotate-180" : ""}`}>▾</span>
              </button>

              <div className={bonusesOpen ? "block" : "hidden sm:block"}>
                <div className="flex gap-3 flex-wrap">
                  {activeEffects.map((e) => (
                    <div key={e.label} className="flex items-center gap-1.5 bg-pitch-50 text-pitch-700 px-3 py-1.5 rounded-soft">
                      <span className="text-sm">{e.icon}</span>
                      <span className="text-sm font-heading font-bold">{e.value}</span>
                      <span className="text-xs text-pitch-600">{e.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Jednou pro celou stránku, ne dovětkem u každé karty. Mimo sbalovací panel,
              aby to bylo vidět i na mobilu. */}
          <p className="text-sm text-muted">
            Bonusy platí na tréninky i zápasy. Čísla u vylepšení platí v plném stavu, s opotřebením slábnou.
          </p>

          {/* ═══ Vybavení: karta na kategorii, stejná jako zázemí stadionu ═══ */}
          <UpgradeGrid>
            {data.categories.map((cat) => {
              const upgrade = data.upgrades.find((u) => u.category === cat.key);
              const repair = data.repairs.find((r: RepairOption) => r.category === cat.key);
              const sell = sellByCategory.get(cat.key);
              const canUpgrade = upgrade && !upgrade.locked && team.budget >= upgrade.cost;
              const canRepair = repair && team.budget >= repair.cost;

              return (
                <UpgradeCard key={cat.key}
                  icon={EQUIPMENT_ICONS[cat.key] ?? "📦"}
                  title={cat.label}
                  description={cat.description}
                  level={cat.level}>
                  {cat.level > 0 && <GearCondition value={cat.condition} />}
                  {handedDown === cat.key && <HandedDownNote />}

                  {/* Vylepšení */}
                  {upgrade && !upgrade.locked && (
                    <UpgradeAction action={
                      <button onClick={() => handleUpgrade(upgrade)} disabled={!canUpgrade || !!acting} className={upgradeButtonClass()}>
                        {acting === cat.key ? "…" : "Koupit"}
                      </button>
                    }>
                      <div>
                        <span className="font-heading font-bold">Úroveň {upgrade.nextLevel}</span>{" "}
                        <span className="text-muted">·</span>{" "}
                        <span className="font-heading font-bold tabular-nums">{formatKc(upgrade.cost)}</span>
                      </div>
                      <div className="text-pitch-600 leading-snug">{upgrade.effect}</div>
                      {upgrade.effectNote && <div className="text-muted leading-snug mt-0.5">{upgrade.effectNote}</div>}
                    </UpgradeAction>
                  )}
                  {upgrade && !upgrade.locked && upgrade.amenity && <AmenityGainChip amenity={upgrade.amenity} />}
                  {upgrade?.locked && (
                    <LockDetail detail={upgrade.lockDetail} hint={upgrade.lockHint} fallback={upgrade.lockReason} />
                  )}
                  {!upgrade && cat.level === 3 && (
                    <div className="text-sm text-pitch-600 font-heading font-bold">Maximální úroveň</div>
                  )}

                  {/* Oprava */}
                  {repair && (
                    <UpgradeAction action={
                      <button onClick={() => handleRepair(repair.category, repair.label, repair.condition, repair.cost)} disabled={!canRepair || !!acting}
                        className={upgradeButtonClass("secondary")}>
                        {acting === "r-" + cat.key ? "…" : "Opravit"}
                      </button>
                    }>
                      <span className="text-muted">Oprava na 100 %: <span className="font-heading font-bold text-ink tabular-nums whitespace-nowrap">{formatKc(repair.cost)}</span></span>
                    </UpgradeAction>
                  )}

                  {/* Prodej: vystavené v bazaru vypadá jinak než dostupné k prodeji */}
                  {sell && (sell.listingId ? (
                    <UpgradeAction action={
                      <button
                        onClick={() => handleWithdraw({ id: sell.listingId as string, category: sell.category, categoryLabel: sell.label, level: sell.level, price: sell.listedPrice ?? 0, condition: sell.condition, conditionAtListing: sell.condition, expiresAt: sell.listedUntil ?? "" })}
                        disabled={!!acting}
                        className={upgradeButtonClass("secondary")}>
                        {acting === "w-" + sell.listingId ? "…" : "Stáhnout"}
                      </button>
                    }>
                      <span className="text-muted">
                        🏷 V bazaru za <span className="font-heading font-bold text-ink tabular-nums">{formatKc(sell.listedPrice ?? 0)}</span>
                        <span className="block text-xs">{sell.listedUntil ? daysLeft(sell.listedUntil) : ""}</span>
                      </span>
                    </UpgradeAction>
                  ) : (
                    <UpgradeAction action={
                      <button onClick={() => setSelling(sell)} disabled={!!acting} className={upgradeButtonClass("secondary")}>
                        Prodat
                      </button>
                    }>
                      {/* Cenu v bazaru si určuje hráč, žádné číslo mu tu nepodsouváme.
                          Výkup zastavárny je naopak pevně daný, ten smysl má. */}
                      <span className="text-muted">
                        Prodej: zastavárna dá hned <span className="font-heading font-bold text-ink tabular-nums whitespace-nowrap">{formatKc(sell.pawnQuote)}</span>
                      </span>
                    </UpgradeAction>
                  ))}
                </UpgradeCard>
              );
            })}
          </UpgradeGrid>
        </>
      )}
    </div>
  );
}
