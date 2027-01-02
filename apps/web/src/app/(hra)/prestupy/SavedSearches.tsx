"use client";

/**
 * Uložené filtry v Hledání hráčů: klepnutím se nastaví celé hledání (hodnocení, věk, pozice,
 * ligy, řazení i jméno). Uložit jde jen něco nastaveného, smazat ten právě vybraný.
 */

import { useEffect, useState } from "react";
import { apiAction } from "@/lib/api";
import { Button, ChoiceGroup, ErrorBox, Input, SheetDialog, useConfirm } from "@/components/ui";
import {
  MAX_PRESET_NAME, addPreset, isDefaultSearch, matchingPreset, removePreset,
  type SearchFilters, type SearchPreset,
} from "@/lib/search-presets";
import { fetchSearchPresets, saveSearchPresets } from "@/lib/ui-prefs";

export function SavedSearches({ filters, onApply }: { filters: SearchFilters; onApply: (filters: SearchFilters) => void }) {
  const [presets, setPresets] = useState<SearchPreset[] | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirm({ sheet: true });

  useEffect(() => {
    // Bez načteného seznamu se ukládání nenabídne, jinak by přepsalo filtry, které tu nejsou vidět.
    fetchSearchPresets().then(setPresets).catch((e) => console.error("Načtení uložených filtrů:", e));
  }, []);

  if (!presets) return null;
  const active = matchingPreset(presets, filters);
  const canSave = !active && !isDefaultSearch(filters);
  if (presets.length === 0 && !canSave) return null;

  const store = async (next: SearchPreset[], failure: string): Promise<boolean> => {
    return apiAction(saveSearchPresets(next).then(setPresets), failure);
  };

  const save = async () => {
    const result = addPreset(presets, name, filters);
    if ("error" in result) { setError(result.error); return; }
    if (await store(result.presets, "Filtr se nepodařilo uložit")) setNaming(false);
  };

  const remove = async (preset: SearchPreset) => {
    const ok = await confirm({ title: `Smazat filtr ${preset.name}?`, confirmLabel: "Smazat", variant: "danger" });
    if (ok) await store(removePreset(presets, preset.name), "Filtr se nepodařilo smazat");
  };

  return (
    <div className="flex items-start gap-2 pt-1.5 border-t border-line-soft">
      <span className="w-[4.5rem] shrink-0 min-h-8 flex items-center text-micro text-muted font-heading font-bold uppercase tracking-wide">Uložené</span>
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {presets.length > 0 && (
          <ChoiceGroup size="sm" ariaLabel="Uložené filtry" value={active?.name ?? null}
            onChange={(picked) => { const preset = presets.find((p) => p.name === picked); if (preset) onApply(preset); }}
            options={presets.map((p) => ({ value: p.name, label: p.name }))} />
        )}
        {canSave && (
          <Button size="sm" variant="secondary" onClick={() => { setName(""); setError(null); setNaming(true); }}>Uložit filtr</Button>
        )}
        {active && <Button size="sm" variant="ghost" onClick={() => remove(active)}>Smazat filtr</Button>}
      </div>

      <SheetDialog open={naming} title="Uložit filtr" confirmLabel="Uložit"
        description="Uloží se hodnocení, věk, pozice, ligy, řazení i hledané jméno. Stejný název přepíše starší filtr."
        confirmDisabled={!name.trim()} onConfirm={save} onCancel={() => setNaming(false)}>
        <div className="space-y-2">
          <Input label="Název" value={name} maxLength={MAX_PRESET_NAME} autoFocus placeholder="Třeba Mladí obránci"
            onChange={(e) => { setName(e.target.value); setError(null); }} />
          {error && <ErrorBox message={error} />}
        </div>
      </SheetDialog>
      {confirmDialog}
    </div>
  );
}
