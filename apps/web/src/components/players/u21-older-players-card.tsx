"use client";

/**
 * Výjimka pro starší hráče v U21: kolik hráčů na příští zápas chybí, žádost o starší z áčka a jak dopadla.
 * Karta se ukáže, jen když někdo chybí nebo žádost běží. Co napíše, určuje `lib/u21-older-players.ts`.
 */

import { useCallback, useEffect, useState } from "react";
import { PlayerLinks } from "@/components/players/player-links";
import { Button, ChoiceGroup, ListCard, ListRow, Modal, SectionLabel, type RowTone } from "@/components/ui";
import { apiAction, apiFetch } from "@/lib/api";
import { olderPlayersText, type OlderPlayersView } from "@/lib/u21-older-players";

const TONE: Record<OlderPlayersView["state"], RowTone> = { none: "danger", used: "danger", waiting: "warn", running: "new" };
const POSITION: Record<string, string> = { GK: "brankář", DEF: "obránce", MID: "záložník", FWD: "útočník" };

/** `squadVersion` se změní, když se změní kádr (poslání do U21, povolání do áčka): karta se načte znovu. */
export function U21OlderPlayersCard({ teamId, squadVersion, gameDate }: { teamId: string; squadVersion: unknown; gameDate: string | null }) {
  const [view, setView] = useState<OlderPlayersView | null>(null);
  const [asking, setAsking] = useState(false);

  const load = useCallback(() => {
    apiFetch<{ olderPlayers: OlderPlayersView | null }>(`/api/teams/${teamId}/u21/older-players`)
      .then((r) => setView(r.olderPlayers))
      .catch((e) => console.error("načtení výjimky pro starší hráče U21:", e));
  }, [teamId]);
  useEffect(load, [load, squadVersion]);

  const text = view && olderPlayersText(view, gameDate);
  if (!view || !text) return null;

  return (
    <ListCard>
      <ListRow tone={TONE[view.state]} title={text.title}
        detail={<>
          {view.players.length > 0 && <span className="block mb-1"><PlayerLinks players={view.players} /></span>}
          {text.lines.map((line) => <span key={line} className="block mb-1 text-sm break-words">{line}</span>)}
          {text.canAsk && <Button className="mt-2 mb-1 w-full sm:w-auto" onClick={() => setAsking(true)}>Požádat o výjimku</Button>}
        </>} />
      {asking && (
        <RequestForm teamId={teamId} view={view} onClose={() => setAsking(false)} onSent={() => { setAsking(false); load(); }} />
      )}
    </ListCard>
  );
}

function RequestForm({ teamId, view, onClose, onSent }: { teamId: string; view: OlderPlayersView; onClose: () => void; onSent: () => void }) {
  const [playerIds, setPlayerIds] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  /** Kandidátů může být míň, než kolik jich smí jít. */
  const limit = Math.min(view.maxPlayers, view.candidates.length);

  const toggle = (id: string) => setPlayerIds((ids) =>
    ids.includes(id) ? ids.filter((other) => other !== id) : ids.length < limit ? [...ids, id] : ids);

  const submit = async () => {
    setSending(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/u21/older-players`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ playerIds, message }),
    }), "Žádost se nepodařilo odeslat");
    setSending(false);
    if (ok) onSent();
  };

  return (
    <Modal isOpen onClose={onClose} title="Výjimka pro starší hráče" closeOnBackdrop={false}>
      <div className="p-5 space-y-4">
        <div className="text-lg font-heading">Výjimka pro starší hráče</div>
        <p className="text-sm text-muted">
          Vybraní hráči budou nejvýš pět kol hrát za U21 a pak se sami vrátí. V áčku zůstanou, dokud žádost někdo nepovolí.
          Rozhodnutí přijde do tří dnů, a když se nikdo nevyjádří, žádost platí. Výjimku můžeš dostat jednou za sezónu.
        </p>

        <div>
          <SectionLabel>Koho poslat ({playerIds.length} z {limit})</SectionLabel>
          <ChoiceGroup className="mt-2" multiple columns={2} ariaLabel="Koho poslat" value={playerIds} onChange={toggle}
            options={view.candidates.map((p) => ({ value: p.id, label: p.name, hint: `${POSITION[p.position]}, ${p.age} let, hodnocení ${p.rating}` }))} />
          <p className="text-sm text-muted mt-2">
            {playerIds.length === limit && view.candidates.length > limit && "Víc hráčů poslat nejde. "}
            Hodnocení smí mít nejvýš {view.limitRating}, jako nejlepší hráč U21.
          </p>
        </div>

        <label className="block text-sm text-muted">
          Vzkaz pro vedení soutěže (nepovinný)
          <textarea className="input w-full mt-1" rows={2} maxLength={200} value={message} onChange={(e) => setMessage(e.target.value)}
            placeholder="Proč ti chybí hráči?" />
        </label>

        <div className="flex gap-2">
          <Button size="lg" variant="secondary" className="flex-1" onClick={onClose}>Zrušit</Button>
          <Button size="lg" className="flex-1" disabled={sending || playerIds.length === 0} onClick={submit}>{sending ? "Odesílám…" : "Požádat"}</Button>
        </div>
      </div>
    </Modal>
  );
}
