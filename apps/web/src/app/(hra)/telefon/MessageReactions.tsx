"use client";

/**
 * Reakce smajlíkem na zprávu ve společném chatu, jako ve WhatsAppu: na telefonu se zpráva
 * podrží, na počítači je vedle ní smajlík po najetí myší. Pod bublinou je souhrn, klepnutí
 * na něj ukáže, kdo reagoval. Barvy jsou mimo tokeny hry, stejně jako celý telefon.
 */

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { CHAT_REACTIONS, type ChatReaction, type ChatReactionGroup } from "@okresni-masina/shared";
import { Button, IconButton, ListRow, Sheet } from "@/components/ui";
import { ownReaction } from "@/lib/chat-reactions";

const REACTION_LABELS: Record<ChatReaction, string> = {
  "👍": "Palec nahoru",
  "😂": "Smích",
  "❤️": "Srdce",
  "😮": "Překvapení",
  "😢": "Smutek",
  "👎": "Palec dolů",
};

/** Jak dlouho se zpráva drží a o kolik se prst smí pohnout, než se to bere jako posouvání. */
const HOLD_MS = 400;
const HOLD_MOVE_PX = 10;

/** Podržení prstu. Myši se netýká, ta má vedle zprávy tlačítko. */
function useHold(onHold: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef({ x: 0, y: 0 });
  const touching = useRef(false);
  const held = useRef(false);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancel, []);

  return {
    onPointerDown: (e: PointerEvent) => {
      cancel();
      held.current = false;
      touching.current = e.pointerType !== "mouse";
      if (!touching.current) return;
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => { held.current = true; onHold(); }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > HOLD_MOVE_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // Podržení na Androidu otevírá nabídku prohlížeče. Pravé tlačítko myši se nechává být.
    onContextMenu: (e: MouseEvent) => { if (touching.current) e.preventDefault(); },
    // Zvednutí prstu po podržení není klepnutí na jméno trenéra.
    onClickCapture: (e: MouseEvent) => {
      if (!held.current) return;
      held.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}

function ReactionPicker({ outgoing, own, onPick }: {
  outgoing: boolean;
  own: ChatReaction | null;
  onPick: (emoji: ChatReaction | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [below, setBelow] = useState(false);
  // U zprávy nahoře by výběr zmizel pod hlavičkou, proto se otevře pod ní.
  useLayoutEffect(() => {
    const chat = box.current?.closest("[data-chat-scroll]");
    if (box.current && chat) setBelow(box.current.getBoundingClientRect().top < chat.getBoundingClientRect().top);
  }, []);

  return (
    <div
      ref={box}
      role="group"
      aria-label="Reagovat na zprávu"
      className={`absolute z-30 flex rounded-full bg-white p-1 shadow-lg ${below ? "top-full mt-1" : "bottom-full mb-1"} ${outgoing ? "right-0" : "-left-9"}`}
    >
      {CHAT_REACTIONS.map((emoji) => (
        <IconButton
          key={emoji}
          label={own === emoji ? `${REACTION_LABELS[emoji]}, zrušit reakci` : REACTION_LABELS[emoji]}
          aria-pressed={own === emoji}
          onClick={() => onPick(own === emoji ? null : emoji)}
          className={`!rounded-full ${own === emoji ? "bg-black/10" : ""}`}
        >
          {emoji}
        </IconButton>
      ))}
    </div>
  );
}

/** Bublina zprávy, na kterou jde reagovat. */
export function ReactableMessage({ outgoing, teamId, reactions, pickerOpen, onPickerChange, onReact, onShowPeople, children }: {
  outgoing: boolean;
  teamId: string | null;
  reactions: ChatReactionGroup[];
  pickerOpen: boolean;
  onPickerChange: (open: boolean) => void;
  onReact: (emoji: ChatReaction | null) => void;
  onShowPeople: () => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const hold = useHold(() => onPickerChange(true));
  const closePicker = useRef(() => onPickerChange(false));
  closePicker.current = () => onPickerChange(false);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointerDown = (e: globalThis.PointerEvent) => { if (!root.current?.contains(e.target as Node)) closePicker.current(); };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") closePicker.current(); };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerOpen]);

  return (
    <div ref={root} className="group/message max-w-[80%]">
      <div className="relative">
        {/* Držení prstu by na telefonu jinak označovalo text. */}
        <div {...hold} className="[-webkit-touch-callout:none] [@media(pointer:coarse)]:select-none">{children}</div>
        <div
          className={`absolute top-1/2 hidden -translate-y-1/2 transition-opacity focus-within:opacity-100 group-hover/message:opacity-100 [@media(hover:hover)]:block ${
            outgoing ? "right-full" : "left-full"
          } ${pickerOpen ? "opacity-100" : "opacity-0"}`}
        >
          <IconButton label="Reagovat" size="sm" aria-expanded={pickerOpen} onClick={() => onPickerChange(!pickerOpen)} className="!min-h-8 !min-w-8 !rounded-full">
            🙂
          </IconButton>
        </div>
        {pickerOpen && <ReactionPicker outgoing={outgoing} own={ownReaction(reactions, teamId)} onPick={onReact} />}
      </div>
      {reactions.length > 0 && (
        <div className={`relative -mt-0.5 flex ${outgoing ? "justify-end pr-1.5" : "pl-1.5"}`}>
          <Button
            type="button"
            variant="ghost"
            onClick={onShowPeople}
            aria-label={`Kdo reagoval: ${reactions.map((r) => `${REACTION_LABELS[r.emoji]} ${r.teams.length}`).join(", ")}`}
            className="flex-wrap !gap-x-2 !gap-y-0 !rounded-full !bg-white !px-2 !py-0.5 !font-[family-name:var(--font-body)] !text-sm !font-medium !text-[#54656F] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] after:absolute after:-inset-y-2 after:inset-x-0"
          >
            {reactions.map((r) => (
              <span key={r.emoji} className="tabular-nums">{r.emoji} {r.teams.length}</span>
            ))}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Kdo a čím reagoval. Vlastní reakce jde rovnou zrušit. */
export function ReactionPeople({ reactions, teamId, onClose, onRemoveOwn }: {
  /** null = zavřeno. */
  reactions: ChatReactionGroup[] | null;
  teamId: string | null;
  onClose: () => void;
  onRemoveOwn: () => void;
}) {
  return (
    <Sheet open={!!reactions && reactions.length > 0} onClose={onClose} title="Kdo reagoval" maxWidth="440px">
      <h3 className="px-4 pt-3 pb-2 font-heading text-lg font-bold text-ink sm:pt-5">Kdo reagoval</h3>
      <div style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom, 0px))" }}>
        {(reactions ?? []).flatMap((r) => r.teams.map((team) => {
          const isOwn = team.id === teamId;
          return (
            <ListRow
              key={team.id}
              href={isOwn ? undefined : `/tym/${team.id}`}
              leading={<span className="text-xl">{r.emoji}</span>}
              title={isOwn ? "Ty" : team.managerName ?? team.name ?? "Bývalý trenér"}
              meta={isOwn || !team.managerName ? undefined : team.name}
              trailing={isOwn ? <Button type="button" variant="secondary" size="sm" onClick={onRemoveOwn}>Zrušit reakci</Button> : undefined}
            />
          );
        }))}
      </div>
    </Sheet>
  );
}
