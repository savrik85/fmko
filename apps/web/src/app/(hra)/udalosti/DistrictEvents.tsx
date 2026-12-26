"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { Card, CardBody, SectionLabel, ListRow, StatusChip } from "@/components/ui";
import { FaceAvatar } from "@/components/players/face-avatar";
import { ballChip, BallForm, BallKing, BallResult, BallWaiting, type Ball } from "./BallCard";

/** Okresní akce (pouť, ples…): co se na ní stalo lidem klubu. Data z GET /teams/:id/district-events. */
interface EventPerson {
  kind: "coach" | "player";
  id: string;
  name: string;
  teamName: string;
  own: boolean;
  avatar: Record<string, unknown> | null;
  effects: Array<{ label: string; tone: "good" | "bad" | "neutral" }>;
}

interface DistrictEvent {
  id: string;
  icon: string;
  title: string;
  place: string;
  eventDate: string;
  status: string;
  myChoice: "alone" | "with_players" | "skip" | null;
  headline: string | null;
  scenes: Array<{ text: string; people: EventPerson[] }>;
  /** Jen u okresního plesu. */
  ball: Ball | null;
}

const CHOICE_TEXT: Record<string, string> = {
  with_players: "Byl jsi tam s hráči",
  alone: "Byl jsi tam sám",
  skip: "Nešel jsi",
  none: "Neodpověděl jsi",
};

const PENDING_TEXT: Record<string, string> = {
  with_players: "Přijdeš s hráči",
  alone: "Přijdeš sám",
  skip: "Nepřijdeš",
  none: "Čeká na tvou odpověď v telefonu",
};

const TONE_CLASS: Record<string, string> = {
  good: "bg-pitch-50 text-pitch-700",
  bad: "bg-red-50 text-card-red",
  neutral: "bg-surface text-muted",
};

function formatDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("cs-CZ", { day: "numeric", month: "long", timeZone: "UTC" });
}

function Avatar({ person, size }: { person: EventPerson; size: number }) {
  if (person.avatar) {
    return <FaceAvatar faceConfig={person.avatar} size={size} className="shrink-0 rounded-full bg-surface overflow-hidden" />;
  }
  return (
    <div
      className="shrink-0 rounded-full bg-surface text-muted font-heading font-bold flex items-center justify-center"
      style={{ width: size, height: size * 1.2 }}
      aria-hidden
    >
      {person.name.replace(/^trenér\s+/, "").charAt(0)}
    </div>
  );
}

/** Hráč vede na svůj profil celým řádkem, trenér profil nemá. Dopady akce jsou pod jménem. */
function PersonRow({ person }: { person: EventPerson }) {
  return (
    // Hustý řádek s klubem u jména: u akce jich bývá víc za sebou a běžný řádek
    // by kartu na telefonu protáhl o pětinu.
    <ListRow dense chevron={false}
      href={person.kind === "player" ? `/hrac/${person.id}` : undefined}
      leading={<Avatar person={person} size={24} />}
      title={<>{person.name}<span className="text-meta font-normal text-muted"> · {person.own ? "tvůj klub" : person.teamName}</span></>}
      detail={person.effects.length > 0 ? (
        <span className="flex flex-wrap gap-1">
          {person.effects.map((e, i) => (
            <span key={i} className={`text-xs font-medium px-1.5 py-0.5 rounded ${TONE_CLASS[e.tone]}`}>{e.label}</span>
          ))}
        </span>
      ) : undefined} />
  );
}

function EventCard({ ev, teamId, onSaved }: { ev: DistrictEvent; teamId: string; onSaved: () => Promise<void> }) {
  const { ball } = ev;
  const done = ev.status === "done";
  return (
    <Card>
      <CardBody className="space-y-4">
        <div className="flex items-start gap-3">
          <span className="text-3xl leading-none shrink-0" aria-hidden>{ev.icon}</span>
          <div className="min-w-0 flex-1">
            <div className="font-heading font-bold text-lg leading-tight">{ev.title}</div>
            <div className="text-sm text-muted">{ev.place} · {formatDate(ev.eventDate)}</div>
            <StatusChip tone="neutral">
              {ball ? ballChip(ball, ev.myChoice) : (done ? CHOICE_TEXT : PENDING_TEXT)[ev.myChoice ?? "none"]}
            </StatusChip>
          </div>
        </div>

        {ball?.stage === "open" && <BallForm ball={ball} choice={ev.myChoice} eventId={ev.id} teamId={teamId} onSaved={onSaved} />}
        {ball?.stage === "closed" && <BallWaiting ball={ball} choice={ev.myChoice} />}
        {ball && done && <BallKing ball={ball} eventId={ev.id} teamId={teamId} onSaved={onSaved} />}
        {ball && !ball.held && <p className="text-sm text-muted">Nesešlo se dost lidí, tak se nekonal. Nikdo nic neplatil.</p>}

        {!ball && !done && (
          <p className="text-sm text-muted">Co se na akci stane, uvidíš tady, až proběhne.</p>
        )}

        {done && ev.scenes.length === 0 && (!ball || ball.held) && (
          <p className="text-sm text-muted">
            {ev.myChoice === "skip" || ev.myChoice === null
              ? "Z tvého klubu tam nikdo nebyl, nebo se drželi stranou."
              : "Tvoji lidé tam byli, ale drželi se stranou. Nic se nestalo."}
          </p>
        )}

        {ev.scenes.map((sc, i) => {
          const people = [...sc.people].sort((a, b) => Number(b.own) - Number(a.own));
          return (
            <div key={i} className="border-t border-gray-100 pt-3 space-y-2.5">
              <p className="text-[15px] leading-relaxed text-ink">{sc.text}</p>
              {people.length > 0 && (
                <div className="-mx-5 border-t border-line-soft">
                  {people.map((p) => <PersonRow key={`${p.kind}-${p.id}`} person={p} />)}
                </div>
              )}
            </div>
          );
        })}

        {ball && done && <BallResult ball={ball} choice={ev.myChoice} />}

        {done && ev.headline && (
          <Link href="/zpravodaj" className="block text-sm border-t border-gray-100 pt-3 text-pitch-700 hover:text-pitch-500">
            Ve Zpravodaji: <span className="font-heading font-bold underline decoration-pitch-500/30">{ev.headline}</span>
          </Link>
        )}
      </CardBody>
    </Card>
  );
}

export function DistrictEvents({ teamId }: { teamId: string | null }) {
  const [events, setEvents] = useState<DistrictEvent[]>([]);

  const load = useCallback(async () => {
    if (!teamId) return;
    await apiFetch<{ events: DistrictEvent[] }>(`/api/teams/${teamId}/district-events`)
      .then((r) => setEvents(r.events))
      .catch((e) => console.error("Načtení okresních akcí se nezdařilo:", e));
  }, [teamId]);
  useEffect(() => { void load(); }, [load]);

  if (!teamId || !events.length) return null;
  return (
    <div>
      <SectionLabel>Okresní akce</SectionLabel>
      <div className="space-y-4">
        {events.map((ev) => <EventCard key={ev.id} ev={ev} teamId={teamId} onSaved={load} />)}
      </div>
    </div>
  );
}
