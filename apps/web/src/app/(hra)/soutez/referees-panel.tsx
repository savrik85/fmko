"use client";

/**
 * Komise rozhodčích — obsazení nejbližšího kola, listina se známkami a tresty.
 *
 * Delegace běží automaticky podle licencí. Komisař sudí školí a dává jim licence,
 * tresty má čtyři: výměnu na konkrétním zápase, stopku na tři kola, přeřazení na U21
 * a vyškrtnutí na celou sezónu. Výměna je pravomoc se zjevným střetem zájmů — vlastní zápas se
 * nezakazuje, ale je vidět, a strop výměn na kolo brání tomu, aby si komisař
 * rozdal celé kolo sám.
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { apiAction, apiFetch } from "@/lib/api";
import { Button, EntityLink, Modal, ListRow, RowValue, StatusChip } from "@/components/ui";
import { gainText, u21Progress } from "@/lib/referee-decision";
import { trustTone, trustWord } from "@/lib/referee-info";
import { GrantLicenceButton, RefereeDecision } from "./referee-decision";
import { MoveToU21Form } from "./referee-u21-form";
import { Empty, OpenProposalNote, Ornament, Row, czk, formatDate, plural } from "./ui";
import type { DelegatedMatch, FreeReferee, RefereeData, RefereeRow, State } from "./types";

function gradeColor(g: number | null): string {
  if (g === null) return "var(--color-muted)";
  if (g <= 2.0) return "#1E4A1E";
  if (g <= 3.0) return "#866D1E";
  if (g <= 4.0) return "#A88A2A";
  return "#A32B1F";
}

export function RefereesPanel({ data, state, teamId, myOpen, jeKomisar, onChanged, onProposeBudget }: {
  data: RefereeData | null; state: State; teamId: string | null;
  myOpen: { title: string } | null; jeKomisar: boolean; onChanged: () => void; onProposeBudget: () => void;
}) {
  const [decision, setDecision] = useState<RefereeRow | null>(null);
  const [banTarget, setBanTarget] = useState<RefereeRow | null>(null);
  const [pauseTarget, setPauseTarget] = useState<RefereeRow | null>(null);
  const [u21Target, setU21Target] = useState<RefereeRow | null>(null);
  const [swapTarget, setSwapTarget] = useState<DelegatedMatch | null>(null);
  if (!data) return <Empty>Načítám listinu rozhodčích…</Empty>;

  /** Pod jménem: průběh a důvod přeřazení na U21 (vidí všichni) a ovládání. */
  const rowDetail = (r: RefereeRow, actions: ReactNode) => {
    const term = r.banned ? null : r.u21;
    if (!term) return actions ?? undefined;
    return <><span className="block">{u21Progress(term, data.u21)} Důvod: {term.reason}</span>{actions}</>;
  };

  const flagged = data.referees.filter((r) => r.flagged);
  const muzeObsazovat = state.enabled && jeKomisar && teamId && data.round !== null;

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <Ornament right={`${data.usable} použitelných`}>Listina okresu</Ornament>
        <p className="text-sm text-muted">
          Listinu sdílí celý okres včetně U21. Vyškrtnutí platí jen pro tuhle soutěž a jen
          do konce sezóny, pak se rozhodčí vrátí.
          Vyškrtnout jich jde kolik chcete, dokud na listině zbyde aspoň {data.minList};
          nedoplňuje se, takže kdo pak píská dvakrát v jednom dni, jde do zápasu unavený.
        </p>
        {!data.canBan && data.banReason && (
          <div className="text-sm mt-2" style={{ color: "#A32B1F" }}>{data.banReason}</div>
        )}
      </div>

      <TrainingCard data={data} teamId={teamId} jeKomisar={jeKomisar} onChanged={onChanged}
        onPropose={state.enabled && teamId && !myOpen ? onProposeBudget : undefined} />

      {data.round && data.delegation.length > 0 && (
        <div className="card p-5">
          <Ornament right={`${data.round.matches} ${plural(data.round.matches, "zápas", "zápasy", "zápasů")}`}>
            Obsazení {data.round.gameWeek}. kola
          </Ornament>
          <p className="text-sm text-muted">
            {muzeObsazovat
              ? `Delegace proběhla losem. Vyměnit můžeš ${data.maxSwaps} ${plural(data.maxSwaps, "rozhodčího", "rozhodčí", "rozhodčích")} za kolo, zatím jsi vyměnil ${data.swapsUsed}. Každá výměna je vidět i s tím, koho jsi odvolal.`
              : "Kdo píská nejbližší kolo. Delegace proběhla losem; do obsazení může zasáhnout komisař rozhodčích."}
          </p>

          <div className="-mx-5 mt-3 border-y border-line">
            {data.delegation.map((m) => (
              <MatchRow
                key={m.matchId} m={m} teamId={teamId}
                muzeMenit={!!muzeObsazovat && (data.swapsUsed < data.maxSwaps || m.swapped)}
                onSwap={() => setSwapTarget(m)}
              />
            ))}
          </div>

          {muzeObsazovat && data.swapsUsed >= data.maxSwaps && (
            <p className="text-sm mt-3" style={{ color: "#A32B1F" }}>
              Výměny máš pro tohle kolo vyčerpané ({data.swapsUsed} z {data.maxSwaps}).
              Opravit už provedenou výměnu ještě můžeš.
            </p>
          )}
        </div>
      )}

      {state.enabled && teamId && myOpen && <OpenProposalNote p={myOpen} />}

      {flagged.length > 0 && (
        <div className="card p-5" style={{ background: "#FBEAE8" }}>
          <Ornament>Na programu komise</Ornament>
          <p className="text-sm">
            {flagged.length === 1 ? "Tenhle sudí má" : "Tihle sudí mají"} po osmi a více zápasech
            průměrnou známku horší než 4,0. Komise se jimi má zabývat.
          </p>
          <div className="mt-2 space-y-1">
            {flagged.map((r) => (
              <div key={r.refereeId} className="text-sm font-semibold">{r.name}</div>
            ))}
          </div>
        </div>
      )}

      <div className="card p-5">
          <Ornament>Rozhodčí a jejich známky</Ornament>
          <p className="text-sm text-muted mb-3">
            Známka je průměr z letošních ligových zápasů dospělých. U21, pohár ani turnaje se do ní nepočítají,
            ty započítává žebříček na stránce <Link href="/rozhodci" className="entity-link">Rozhodčí</Link>.
          </p>
          <div className="-mx-5 border-y border-line">
            {data.referees.map((r) => (
              <ListRow key={r.refereeId} tone={r.banned || r.pausedUntil !== null || r.u21 ? "danger" : r.flagged ? "warn" : undefined}
                title={<>{r.name}
                  {r.banned && <span className="text-meta font-normal text-danger"> · vyškrtnut</span>}
                  {r.pausedUntil !== null && !r.banned && <span className="text-meta font-normal" style={{ color: "#A32B1F" }}> · stopka do {r.pausedUntil}. kola</span>}
                  {r.u21 && !r.banned && <span className="text-meta font-normal text-danger"> · na U21 do {r.u21.untilWeek}. kola</span>}
                  {r.flagged && !r.banned && !r.u21 && r.pausedUntil === null && <span className="text-meta font-normal" style={{ color: "#A32B1F" }}> · pod drobnohledem</span>}
                </>}
                meta={[
                  r.licence ? `licence ${r.licence}` : null,
                  `${r.matches} ${plural(r.matches, "zápas", "zápasy", "zápasů")} dospělých`,
                  r.course?.status === "running" ? `na školení do ${formatDate(r.course.endsAt)}` : null,
                ].filter(Boolean).join(" · ")}
                // Ovládání pod jméno, ne do řádku: na mobilu by se vedle známky nevešlo.
                detail={rowDetail(r, !state.enabled || !teamId ? null : jeKomisar ? (
                  <span className="flex flex-wrap items-center gap-2 mt-2">
                    <Button variant="secondary" onClick={() => setDecision(r)}>Rozhodnout</Button>
                    {!!r.trust?.value && <StatusChip tone={trustTone(r.trust.value)}>{trustWord(r.trust.value)}</StatusChip>}
                    {r.nextLicence && <StatusChip tone="ok">má na licenci {r.nextLicence}</StatusChip>}
                  </span>
                ) : data.canBan && !myOpen && !r.banned ? (
                  <Button variant="secondary" className="mt-2" onClick={() => setBanTarget(r)}>Navrhnout vyškrtnutí</Button>
                ) : null)}
                trailing={<RowValue><span style={{ color: gradeColor(r.avgGrade) }}>{r.avgGrade !== null ? r.avgGrade.toFixed(2) : "-"}</span></RowValue>} />
            ))}
          </div>
      </div>

      {decision && teamId && (
        <RefereeDecision
          referee={decision} data={data} teamId={teamId}
          onPause={() => { setPauseTarget(decision); setDecision(null); }}
          onU21={() => { setU21Target(decision); setDecision(null); }}
          onBan={!decision.banned && data.canBan ? () => { setBanTarget(decision); setDecision(null); } : undefined}
          onClose={() => setDecision(null)}
          onSaved={() => { setDecision(null); onChanged(); }}
        />
      )}

      {banTarget && teamId && (
        <BanForm
          referee={banTarget} teamId={teamId} deposit={state.deposit} jeKomisar={jeKomisar}
          onClose={() => setBanTarget(null)}
          onSaved={() => { setBanTarget(null); onChanged(); }}
        />
      )}

      {swapTarget && teamId && (
        <SwapForm
          match={swapTarget} teamId={teamId} volni={data.freeReferees}
          gameWeek={data.round?.gameWeek ?? 0}
          onClose={() => setSwapTarget(null)}
          onSaved={() => { setSwapTarget(null); onChanged(); }}
        />
      )}

      {u21Target && teamId && (
        <MoveToU21Form
          referee={u21Target} teamId={teamId} rule={data.u21}
          onClose={() => setU21Target(null)}
          onSaved={() => { setU21Target(null); onChanged(); }}
        />
      )}

      {pauseTarget && teamId && data.round && (
        <PauseForm
          referee={pauseTarget} teamId={teamId} weeks={data.pauseWeeks}
          fromWeek={data.round.gameWeek + 1} maxPauses={data.maxPauses}
          onClose={() => setPauseTarget(null)}
          onSaved={() => { setPauseTarget(null); onChanged(); }}
        />
      )}
    </div>
  );
}

const LICENCE_RULES: Array<[string, string]> = [
  ["A", "zkušenost 70 a víc, píská všechno včetně přeboru"],
  ["B", "zkušenost 45 až 69, píská III. a IV. třídu, pohár a U21"],
  ["C", "zkušenost pod 45, píská jen U21"],
];

/** Rozpočet, běžící kurzy a kdo čeká na licenci. Pro kluby přehled, pro komisaře i tlačítka. */
function TrainingCard({ data, teamId, jeKomisar, onChanged, onPropose }: {
  data: RefereeData; teamId: string | null; jeKomisar: boolean; onChanged: () => void;
  /** Chybí, když klub návrh podat nemůže. */
  onPropose?: () => void;
}) {
  const t = data.training;
  const running = data.referees.filter((r) => r.course?.status === "running");
  const waiting = jeKomisar ? data.referees.filter((r) => r.nextLicence) : [];

  return (
    <div className="card p-5">
      <Ornament right={t.budget > 0 ? `${t.running} z ${t.maxRunning} na školení` : undefined}>Školení a licence</Ornament>
      {t.budget > 0 ? (
        <>
          <Row label="Rozpočet na sezónu" value={czk(t.budget)} />
          <Row label="Utraceno" value={czk(t.spent)} />
        </>
      ) : (
        <>
          <p className="text-sm">
            Grémium zatím neschválilo rozpočet, takže rozhodčí na školení nejezdí. Navrhnout ho může každý klub
            s hlasovacím právem, komisař pak utrácí sám.
          </p>
          {onPropose && <Button variant="secondary" className="mt-3" onClick={onPropose}>Navrhnout rozpočet</Button>}
        </>
      )}

      <div className="mt-4 text-sm text-muted space-y-1">
        {t.kinds.map((k) => (
          <div key={k.kind}><strong className="text-ink">{k.label}</strong>: {gainText(k.kind, k.gain)}</div>
        ))}
        <div>
          Kurz trvá {t.days} dní a stojí {czk(t.price)}, rozhodčí při něm píská dál. Kdo komisaři věří, odnese si
          o čtvrtinu víc, kdo mu nevěří, polovinu.
        </div>
      </div>

      {running.length > 0 && (
        <div className="-mx-5 mt-3 border-y border-line">
          {running.map((r) => (
            <ListRow key={r.refereeId} title={r.name}
              meta={`${r.course!.label} do ${formatDate(r.course!.endsAt)}, ${gainText(r.course!.kind, r.course!.change)}`} />
          ))}
        </div>
      )}

      {waiting.length > 0 && teamId && (
        <>
          <p className="text-sm font-semibold mt-4 mb-2">Mají na vyšší licenci</p>
          <div className="-mx-5 border-y border-line">
            {waiting.map((r) => (
              <ListRow key={r.refereeId} title={r.name} meta={`licence ${r.licence}, zkušenost ${r.experience}`}
                detail={<span className="block mt-2"><GrantLicenceButton referee={r} teamId={teamId} onSaved={onChanged} /></span>} />
            ))}
          </div>
        </>
      )}

      {t.licensed ? (
        <div className="mt-4 text-sm text-muted space-y-1">
          {LICENCE_RULES.map(([licence, rule]) => (
            <div key={licence}><strong className="text-ink">Licence {licence}</strong>: {rule}</div>
          ))}
          <div>Když na některou soutěž není dost volných rozhodčích, los sáhne o licenci níž.</div>
        </div>
      ) : (
        <p className="text-sm text-muted mt-3">Licence tu zatím neplatí. Rozhodčí je dostanou, až si grémium zvolí komisaře rozhodčích.</p>
      )}
    </div>
  );
}

/** Server chce u přímého zásahu odůvodnění aspoň takhle dlouhé. */
const MIN_DUVOD = 10;

function PauseForm({ referee, teamId, weeks, fromWeek, maxPauses, onClose, onSaved }: {
  referee: RefereeRow; teamId: string; weeks: number; fromWeek: number; maxPauses: number;
  onClose: () => void; onSaved: () => void;
}) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const kratkyDuvod = note.trim().length < MIN_DUVOD;

  const submit = async () => {
    if (kratkyDuvod) return;
    setSaving(true);
    const ok = await apiAction(
      apiFetch(`/api/teams/${teamId}/competition/referee-pauses`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refereeId: referee.refereeId, note }),
      }),
      "Stopku se nepodařilo uložit",
    );
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <Modal isOpen onClose={onClose} title="Stopka rozhodčímu" closeOnBackdrop={false}>
      <div className="p-5 space-y-4">
        <div className="text-lg font-heading">Stopka na {weeks} kola: {referee.name}</div>
        <p className="text-sm text-muted">
          Rozhoduješ z titulu komisaře rozhodčích. {fromWeek - 1}. kolo už je rozlosované, sudí proto vypadne
          z ligy dospělých na kola {fromWeek}–{fromWeek + weeks - 1} a pak se vrátí sám. U21 píská dál. V zápisu bude stát
          tvoje jméno i důvod.
        </p>

        <div className="rounded-lg p-3 text-sm space-y-1" style={{ background: "var(--color-paper)" }}>
          <div>Letos {referee.matches} {plural(referee.matches, "zápas", "zápasy", "zápasů")} dospělých, průměrná známka{" "}
            <strong style={{ color: gradeColor(referee.avgGrade) }}>
              {referee.avgGrade !== null ? referee.avgGrade.toFixed(2) : "-"}
            </strong>
          </div>
          <div className="text-muted">Za sezónu můžeš rozdat {maxPauses} stopky.</div>
        </div>

        <div className="rounded-lg p-3 text-sm" style={{ background: "#FBEAE8" }}>
          <div className="font-semibold">Přijdeš o část důvěry.</div>
          Míň než u vyškrtnutí. Na pískání tvých zápasů to vliv nemá, ale kdo ti nevěří,
          odnese si ze školení polovinu, nebo na něj vůbec nepůjde.
        </div>

        <div>
          <label className="text-sm text-muted">
            Odůvodnění (povinné, přečte si ho celá soutěž)
          </label>
          <textarea className="input w-full mt-1" rows={3} maxLength={200}
            value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Proč ho na tři kola odstavuješ?" />
          {kratkyDuvod && (
            <p className="text-sm text-red-700 mt-1">
              Napiš aspoň {MIN_DUVOD} znaků. Za rozhodnutím komisaře musí být důvod.
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <Button size="lg" variant="secondary" className="flex-1" onClick={onClose}>Zrušit</Button>
          <Button size="lg" className="flex-1" disabled={saving || kratkyDuvod} onClick={submit}>
            {saving ? "Odesílám…" : "Dát stopku"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function BanForm({ referee, teamId, deposit, jeKomisar, onClose, onSaved }: {
  referee: RefereeRow; teamId: string; deposit: number; jeKomisar: boolean;
  onClose: () => void; onSaved: () => void;
}) {
  const [note, setNote] = useState("");
  // Komisař škrtá rovnou; odškrtnutím se z toho stane běžný návrh na zasedání.
  const [primo, setPrimo] = useState(jeKomisar);
  const [saving, setSaving] = useState(false);

  const kratkyDuvod = primo && note.trim().length < MIN_DUVOD;

  const submit = async () => {
    if (kratkyDuvod) return;
    setSaving(true);
    const ok = await apiAction(
      apiFetch(
        primo
          ? `/api/teams/${teamId}/competition/referee-bans/direct`
          : `/api/teams/${teamId}/competition/referee-bans`,
        {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refereeId: referee.refereeId, note }),
        },
      ),
      primo ? "Rozhodčího se nepodařilo vyškrtnout" : "Návrh se nepodařilo podat",
    );
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <Modal isOpen onClose={onClose} title="Vyškrtnutí rozhodčího" closeOnBackdrop={false}>
      <div className="p-5 space-y-4">
        <div className="text-lg font-heading">
          {primo ? "Vyškrtnout" : "Navrhnout vyškrtnutí"}: {referee.name}
        </div>
        <p className="text-sm text-muted">
          {primo
            ? "Rozhoduješ z titulu komisaře rozhodčích. Platí to okamžitě, bez hlasování, a v zápisu bude stát tvoje jméno i důvod."
            : "Sám ho nevyškrtneš. Návrh půjde na nejbližší zasedání a rozhodnou o něm kluby."}
        </p>

        <div className="rounded-lg p-3 text-sm space-y-1" style={{ background: "var(--color-paper)" }}>
          <div>Letos {referee.matches} {plural(referee.matches, "zápas", "zápasy", "zápasů")} dospělých, průměrná známka{" "}
            <strong style={{ color: gradeColor(referee.avgGrade) }}>
              {referee.avgGrade !== null ? referee.avgGrade.toFixed(2) : "-"}
            </strong>
          </div>
          <div className="text-muted">
            {primo ? "Rozhodnutí komisaře nepotřebuje hlasování." : "Návrh potřebuje dvoutřetinovou většinu."}
          </div>
        </div>

        <div className="rounded-lg p-3 text-sm" style={{ background: "#FBEAE8" }}>
          <div className="font-semibold">Nebude to zadarmo.</div>
          {primo
            ? "Přijdeš o velkou část důvěry a trochu ti přestanou věřit i ostatní bafuňáři z listiny. Na pískání tvých zápasů to vliv nemá."
            : "Po sezóně se vrátí a bude si pamatovat, kdo hlasoval pro. Bafuňáři z listiny si zapamatují navrhovatele."}
          {" "}Listina se nedoplňuje, takže když bude rozhodčích málo, budou pískat dva zápasy denně, unavení.
        </div>

        <div>
          <label className="text-sm text-muted">
            Odůvodnění {primo ? "(povinné, přečte si ho celá soutěž)" : "(nepovinné)"}
          </label>
          <textarea className="input w-full mt-1" rows={3} maxLength={200}
            value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Proč ho na listině dál nechceš?" />
          {kratkyDuvod && (
            <p className="text-sm text-red-700 mt-1">
              Napiš aspoň {MIN_DUVOD} znaků. Za rozhodnutím komisaře musí být důvod.
            </p>
          )}
        </div>

        {jeKomisar && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={primo} onChange={(e) => setPrimo(e.target.checked)} className="mt-1" />
            <span>
              Vyškrtnout rovnou z titulu komisaře rozhodčích. Bez hlasování a bez kauce,
              odpovědnost je tvoje a kluby tě za ni můžou odvolat.
            </span>
          </label>
        )}

        {!primo && <p className="text-sm text-muted">Za podání se skládá kauce {czk(deposit)}.</p>}

        <div className="flex gap-2">
          <Button size="lg" variant="secondary" className="flex-1" onClick={onClose}>Zrušit</Button>
          <Button size="lg" className="flex-1" disabled={saving || kratkyDuvod} onClick={submit}>
            {saving ? "Odesílám…" : primo ? "Vyškrtnout" : "Podat návrh"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Jeden zápas kola. Klubová jména jsou odkazy, sudí pod nimi — na mobilu se to
 * čte shora dolů a nic se nescrolluje do strany.
 */
function MatchRow({ m, teamId, muzeMenit, onSwap }: {
  m: DelegatedMatch; teamId: string | null; muzeMenit: boolean; onSwap: () => void;
}) {
  const mujZapas = m.homeTeamId === teamId || m.awayTeamId === teamId;

  return (
    <ListRow tone={mujZapas ? "new" : undefined}
      title={<>
        <EntityLink type="team" id={m.homeTeamId}>{m.homeTeamName}</EntityLink>
        <span className="text-muted font-normal"> – </span>
        <EntityLink type="team" id={m.awayTeamId}>{m.awayTeamName}</EntityLink>
        {mujZapas && <span className="text-meta font-normal text-muted"> · tvůj zápas</span>}
      </>}
      meta={<>{m.refereeName ?? "zatím bez rozhodčího"}{m.swapped && <span style={{ color: "#866D1E" }}> · vyměněno komisařem</span>}</>}
      detail={(m.swapReason || muzeMenit) ? (
        <>
          {m.swapReason && <span className="block italic">„{m.swapReason}"</span>}
          {muzeMenit && (
            <Button variant="secondary" className="mt-2" onClick={onSwap}>
              {m.swapped ? "Změnit znovu" : "Vyměnit rozhodčího"}
            </Button>
          )}
        </>
      ) : undefined}
      trailing={<RowValue><span style={{ color: gradeColor(m.avgGrade) }}>{m.avgGrade !== null ? m.avgGrade.toFixed(2) : "-"}</span></RowValue>} />
  );
}

/**
 * Výměna sudího na zápase.
 *
 * Náhradníci jsou seřazení od nejlepší známky — opačně než listina se známkami,
 * kde je nahoře ten, koho má komise řešit. Kdo ještě nepískal, jde nakonec:
 * nasadit neznámého má být rozhodnutí, ne výchozí volba.
 */
function SwapForm({ match, teamId, volni, gameWeek, onClose, onSaved }: {
  match: DelegatedMatch; teamId: string; volni: FreeReferee[]; gameWeek: number;
  onClose: () => void; onSaved: () => void;
}) {
  const [refereeId, setRefereeId] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const serazeni = useMemo(() => [...volni].sort((a, b) => {
    if (a.avgGrade === null && b.avgGrade === null) return a.name.localeCompare(b.name, "cs");
    if (a.avgGrade === null) return 1;
    if (b.avgGrade === null) return -1;
    return a.avgGrade - b.avgGrade;
  }), [volni]);

  const mujZapas = match.homeTeamId === teamId || match.awayTeamId === teamId;
  const kratkyDuvod = note.trim().length < MIN_DUVOD;

  const submit = async () => {
    if (kratkyDuvod || !refereeId) return;
    setSaving(true);
    const ok = await apiAction(
      apiFetch(`/api/teams/${teamId}/competition/referee-swap`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchId: match.matchId, refereeId, note }),
      }),
      "Rozhodčího se nepodařilo vyměnit",
    );
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <Modal isOpen onClose={onClose} title="Výměna rozhodčího" closeOnBackdrop={false}>
      <div className="p-5 space-y-4">
        <div className="text-lg font-heading">
          {match.homeTeamName} – {match.awayTeamName}
        </div>
        <p className="text-sm text-muted">
          {gameWeek}. kolo. Los určil {match.refereeName ?? "zatím nikoho"}. Koho nasadíš místo
          něj, uvidí celá soutěž i s tvým odůvodněním.
        </p>

        {mujZapas && (
          <div className="rounded-lg p-3 text-sm" style={{ background: "#FBEAE8" }}>
            <div className="font-semibold">Tenhle zápas hraje tvůj klub.</div>
            Zakázané to není, ale v zápisu bude stát, že sis vyměnil sudího sám sobě.
            Kluby tě za to můžou odvolat.
          </div>
        )}

        <div>
          <label className="text-sm text-muted">Kdo bude pískat místo něj</label>
          {serazeni.length === 0 ? (
            <p className="text-sm mt-1" style={{ color: "#A32B1F" }}>
              Ten den nemá nikdo z listiny volno. Vyměnit se nedá, všichni už někde pískají.
            </p>
          ) : (
            <select className="select w-full mt-1" value={refereeId}
              onChange={(e) => setRefereeId(e.target.value)}>
              <option value="">Vyber rozhodčího</option>
              {serazeni.map((r) => (
                <option key={r.refereeId} value={r.refereeId}>
                  {r.name}{r.licence ? ` · licence ${r.licence}` : ""}{r.avgGrade !== null ? ` · známka ${r.avgGrade.toFixed(2)}` : " · zatím bez známky"}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="rounded-lg p-3 text-sm" style={{ background: "var(--color-paper)" }}>
          Odvolaný rozhodčí ti bude o něco míň věřit. Na pískání tvých zápasů to vliv nemá.
          Na výběr jsou jen ti, kdo mají ten den volno a na tuhle soutěž mají licenci.
        </div>

        <div>
          <label className="text-sm text-muted">
            Odůvodnění (povinné, přečte si ho celá soutěž)
          </label>
          <textarea className="input w-full mt-1" rows={3} maxLength={200}
            value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Proč tenhle zápas přeobsazuješ?" />
          {kratkyDuvod && (
            <p className="text-sm text-red-700 mt-1">
              Napiš aspoň {MIN_DUVOD} znaků. Za rozhodnutím komisaře musí být důvod.
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <Button size="lg" variant="secondary" className="flex-1" onClick={onClose}>Zrušit</Button>
          <Button size="lg" className="flex-1"
            disabled={saving || kratkyDuvod || !refereeId} onClick={submit}>
            {saving ? "Odesílám…" : "Vyměnit"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
