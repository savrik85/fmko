"use client";

import { useEffect, useState } from "react";
import { apiAction, apiFetch } from "@/lib/api";
import { formatKc } from "@/lib/format";
import { pocet } from "@/lib/referee-info";
import { triggerMenuBadgesRefresh } from "@/hooks/use-menu-badges";
import { FaceAvatar } from "@/components/players/face-avatar";
import { Button, ChoiceGroup, ListRow, RowIcon, RowValue, SectionLabel, StatusChip } from "@/components/ui";

/** Okresní ples v Událostech: volby do uzávěrky, vyúčtování a hlasování o králi. Data z API ball/view.ts. */

type BallChoice = "with_players" | "alone" | "skip";
type BallGuest = "sponsor" | "mayor";

interface BallCandidate {
  playerId: string;
  name: string;
  teamName: string;
  own: boolean;
  note: string;
  avatar: Record<string, unknown> | null;
}

export interface Ball {
  stage: "open" | "closed" | "voting" | "counting" | "over";
  gift: number;
  guest: BallGuest | null;
  gifts: Array<{ value: number; cost: number }>;
  sponsor: { name: string; company: string } | null;
  mayor: { name: string } | null;
  tickets: Record<BallChoice, number>;
  rules: { ticketPrice: number; sureMorale: number; reputation: number; kingMorale: number; guest: { plain: number; bigGift: number; fight: number } };
  held: boolean;
  result: {
    tickets: number;
    ticketIncome: number;
    giftCost: number | null;
    raffleIncome: number;
    reputation: number;
    guest: { name: string; company: string | null; delta: number } | null;
    company: string[];
  } | null;
  candidates: BallCandidate[];
  canVote: boolean;
  myVote: string | null;
  king: { playerId: string; name: string; teamName: string; own: boolean; reputation: number } | null;
}

const GOING: Record<BallChoice, string> = { with_players: "Jdeš s klukama", alone: "Jdeš sám", skip: "Nejdeš" };
/** Body se znaménkem, bez korun. */
const points = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;
const tickets = (n: number) => pocet(n, "lístek", "lístky", "lístků");

/** Co volba znamená, celou větou. */
function choiceText(ball: Ball, choice: BallChoice): string {
  const { rules } = ball;
  const income = `${tickets(ball.tickets[choice])} po ${formatKc(rules.ticketPrice)}`;
  const gain = rules.reputation > 0 ? ` a reputace mu stoupne o ${rules.reputation}` : "";
  if (choice === "with_players") {
    return `Vezmeš 3 až 6 kluků, každému stoupne nálada o ${rules.sureMorale}. Co dalšího se u stolu stane, dobré i špatné, se dozvíš v sobotu. Klub prodá ${income}${gain}.`;
  }
  if (choice === "alone") {
    return `Kluci zůstanou doma, jen kdo hodně pije, může dorazit i bez tebe. Klub prodá ${income}${gain}.`;
  }
  return ball.tickets.skip > 0
    ? `Šéf fanklubu za tebe prodá ${income}. Kdo z kluků hodně pije, může dorazit i bez tebe.`
    : "Klub z plesu nic nemá. Kdo z kluků hodně pije, může dorazit i bez tebe.";
}

// ── Před plesem ──

/** Účast, cena do tomboly a host. Ukládá se najednou tlačítkem dole. */
export function BallForm({ ball, choice, eventId, teamId, onSaved }: {
  ball: Ball; choice: BallChoice | null; eventId: string; teamId: string; onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = useState({ choice, gift: ball.gift, guest: ball.guest });
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft({ choice, gift: ball.gift, guest: ball.guest }); }, [choice, ball.gift, ball.guest]);

  const goes = draft.choice === "with_players" || draft.choice === "alone";
  const dirty = draft.choice !== choice || (goes && (draft.gift !== ball.gift || draft.guest !== ball.guest));
  const { guest: favor } = ball.rules;

  const save = async () => {
    setSaving(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/ball/${eventId}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft),
    }), "Odpověď na ples se nepodařilo uložit");
    if (ok) {
      await onSaved();
      triggerMenuBadgesRefresh();
    }
    setSaving(false);
  };

  return (
    <div className="space-y-4">
      <div>
        <SectionLabel>Půjdeš?</SectionLabel>
        <ChoiceGroup<BallChoice> className="mt-2" columns={3} ariaLabel="Půjdeš na ples" value={draft.choice}
          onChange={(v) => setDraft((d) => ({ ...d, choice: v }))}
          options={[{ value: "with_players", label: "S klukama" }, { value: "alone", label: "Sám" }, { value: "skip", label: "Nejdu" }]} />
        <p className="text-sm text-muted mt-2">
          {draft.choice ? choiceText(ball, draft.choice) : "Vyber, jestli jdeš. Pod volbou uvidíš, co klubu přinese."}
        </p>
      </div>

      {goes && (
        <>
          <div>
            <SectionLabel>Cena do tomboly</SectionLabel>
            <ChoiceGroup className="mt-2" columns={3} ariaLabel="Cena do tomboly" value={String(draft.gift)}
              onChange={(v) => setDraft((d) => ({ ...d, gift: Number(v) }))}
              options={ball.gifts.map((g) => ({
                value: String(g.value), label: g.value ? formatKc(g.value) : "Žádná",
                hint: g.cost < g.value ? `zaplatíš ${formatKc(g.cost)}` : undefined,
              }))} />
            <p className="text-sm text-muted mt-2">
              Výtěžek tomboly se rozdělí mezi kluby podle hodnoty cen, nejvýš trojnásobek ceny. Kdo cenu nedá, nedostane nic.
              {ball.gifts.some((g) => g.cost < g.value) && " Ekonom ji sežene levněji."}
            </p>
          </div>

          <div>
            <SectionLabel>Host u stolu</SectionLabel>
            <ChoiceGroup<BallGuest | "none"> className="mt-2" columns={3} ariaLabel="Host u stolu" value={draft.guest ?? "none"}
              onChange={(v) => setDraft((d) => ({ ...d, guest: v === "none" ? null : v }))}
              options={[
                { value: "none", label: "Nikdo" },
                { value: "sponsor", label: "Sponzor", hint: ball.sponsor?.name, disabled: !ball.sponsor },
                { value: "mayor", label: "Starosta", hint: ball.mayor?.name, disabled: !ball.mayor },
              ]} />
            <p className="text-sm text-muted mt-2">
              {!ball.sponsor && "Klub nemá hlavního sponzora. "}
              Host bude mít klub radši ({points(favor.plain)}, s cenou do tomboly za {formatKc(1500)} {points(favor.bigGift)}).
              Když se tvoji lidé u stolu poperou, naštve se ({points(favor.fight)}).
            </p>
          </div>
        </>
      )}

      <Button size="lg" className="w-full" disabled={!draft.choice || !dirty || saving} onClick={save}>
        {saving ? "Ukládám…" : dirty || !choice ? "Uložit" : "Uloženo"}
      </Button>
      <p className="text-sm text-muted">Odpověď jde měnit do pátku do 18:00. V sobotu dopoledne ti přijde SMS, jak to dopadlo.</p>
    </div>
  );
}

/** Po uzávěrce: co trenér vybral. */
export function BallWaiting({ ball, choice }: { ball: Ball; choice: BallChoice | null }) {
  const goes = choice === "with_players" || choice === "alone";
  const guest = ball.guest === "sponsor" ? ball.sponsor?.name : ball.guest === "mayor" ? ball.mayor?.name : null;
  return (
    <div className="space-y-1 text-sm text-muted">
      {goes && <p>Do tomboly dáváš {ball.gift ? `cenu za ${formatKc(ball.gift)}` : "nic"}{guest ? `, u stolu s tebou sedí ${guest}` : ""}.</p>}
      <p>Uzávěrka už byla. Jak to dopadlo, ti přijde v sobotu dopoledne SMS a celé to bude tady.</p>
    </div>
  );
}

export function ballChip(ball: Ball, choice: BallChoice | null): string {
  if (!ball.held) return "Ples se nekonal";
  if (ball.stage !== "open" && ball.stage !== "closed") return choice === "with_players" ? "Byl jsi tam s klukama" : choice === "alone" ? "Byl jsi tam sám" : "Nebyl jsi tam";
  if (choice) return GOING[choice];
  return ball.stage === "open" ? "Ještě jsi neodpověděl" : "Neodpověděl jsi";
}

// ── Král plesu ──

export function BallKing({ ball, eventId, teamId, onSaved }: { ball: Ball; eventId: string; teamId: string; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!ball.candidates.length) return null;

  const vote = async (playerId: string) => {
    setBusy(playerId);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/ball/${eventId}/vote`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ playerId }),
    }), "Hlas se nepodařilo uložit");
    if (ok) {
      await onSaved();
      triggerMenuBadgesRefresh();
    }
    setBusy(null);
  };

  const { rules, king } = ball;
  return (
    <div className="space-y-2">
      <SectionLabel>Král plesu</SectionLabel>
      <p className="text-sm text-muted">
        {king
          ? `Králem plesu je ${king.name} (${king.teamName}).${king.own ? ` Nálada mu stoupla o ${rules.kingMorale}${king.reputation > 0 ? ` a reputace klubu o ${king.reputation}` : ""}.` : ""}`
          : ball.stage === "counting" ? "Hlasování skončilo. Výbor krále vyhlásí v pondělí dopoledne."
          : ball.canVote ? "Hlasovat a měnit hlas jde do neděle do 20:00, pro svého hráče to nejde. V pondělí dopoledne výbor krále vyhlásí."
          : "Hlasují jen trenéři, kteří na plese byli. V pondělí dopoledne výbor krále vyhlásí."}
      </p>
      <div className="-mx-5 border-y border-line-soft">
        {ball.candidates.map((c) => (
          <ListRow key={c.playerId} tone={king?.playerId === c.playerId ? "new" : undefined}
            leading={c.avatar ? <FaceAvatar faceConfig={c.avatar} size={32} className="rounded-full bg-surface overflow-hidden" /> : <RowIcon>💃</RowIcon>}
            title={<>{c.name}<span className="text-meta font-normal text-muted"> · {c.own ? "tvůj klub" : c.teamName}</span></>}
            detail={c.note}
            trailing={king?.playerId === c.playerId ? <StatusChip tone="ok">Král plesu</StatusChip>
              : ball.myVote === c.playerId ? <StatusChip tone="ok">Tvůj hlas</StatusChip>
              : ball.canVote && !c.own ? (
                <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => vote(c.playerId)} aria-label={`Dát hlas: ${c.name}`}>
                  {busy === c.playerId ? "Ukládám…" : "Dát hlas"}
                </Button>
              ) : undefined} />
        ))}
      </div>
    </div>
  );
}

// ── Vyúčtování ──

export function BallResult({ ball, choice }: { ball: Ball; choice: BallChoice | null }) {
  const r = ball.result;
  if (!r) return null;
  const came = choice === "with_players" || choice === "alone";
  const total = r.ticketIncome + r.raffleIncome - (r.giftCost ?? 0);
  if (!came && !r.tickets && !r.company.length) return null;
  return (
    <div className="space-y-2">
      <SectionLabel>Co ples klubu přinesl</SectionLabel>
      <div className="-mx-5 border-y border-line-soft">
        {r.tickets > 0 && (
          <ListRow title="Lístky" meta={came ? `prodáno ${r.tickets} ks` : `šéf fanklubu prodal ${r.tickets} ks`}
            trailing={<RowValue tone="plus">+{formatKc(r.ticketIncome)}</RowValue>} />
        )}
        {came && ball.gift > 0 && (r.giftCost ? (
          <>
            <ListRow title="Tombola" trailing={<RowValue tone="plus">+{formatKc(r.raffleIncome)}</RowValue>} />
            <ListRow title="Cena do tomboly" meta={`v hodnotě ${formatKc(ball.gift)}`} trailing={<RowValue tone="minus">−{formatKc(r.giftCost)}</RowValue>} />
          </>
        ) : (
          <ListRow title="Tombola" detail={r.giftCost === null ? "Přišlo málo lidí, tak se nekonala. Cena nic nestála." : "Na cenu neměl klub peníze, tak v ní nebyl."} />
        ))}
        {(r.tickets > 0 || !!r.giftCost) && (
          <ListRow title="Celkem" trailing={<RowValue tone={total >= 0 ? "plus" : "minus"}>{total >= 0 ? "+" : "−"}{formatKc(Math.abs(total))}</RowValue>} />
        )}
        {r.reputation > 0 && <ListRow title="Reputace klubu" trailing={<RowValue tone="plus">{points(r.reputation)}</RowValue>} />}
        {r.guest && (
          <ListRow title={r.guest.name} meta={r.guest.company ?? "vedení obce"}
            detail={r.guest.delta > 0 ? "Večer u vašeho stolu se povedl." : "Vaši lidé se u stolu poprali a host odešel naštvaný."}
            trailing={<RowValue tone={r.guest.delta > 0 ? "plus" : "minus"}>{points(r.guest.delta)}</RowValue>} />
        )}
        {r.company.length > 0 && (
          <ListRow title={choice === "with_players" ? "Šli s tebou" : "Dorazili i bez tebe"} detail={r.company.join(", ")}
            trailing={choice === "with_players" ? <RowValue tone="plus" sub="nálada">{points(ball.rules.sureMorale)}</RowValue> : undefined} />
        )}
      </div>
    </div>
  );
}
