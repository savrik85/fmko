/** Zpráva trenérovi o události mezi koly. Co patří zaměstnanci, hlásí on sám ve svém vlákně. */
import type { StaffRole } from "@okresni-masina/shared";
import { sendFromRole } from "../staff/staff-member";
import { sendStaffSystemMessage } from "../staff/staff-messages";

interface Sender { name: string; title: string; role?: StaffRole }

const SENDERS: Record<string, Sender> = {
  budget: { name: "Účetní", title: "Účetní klubu" },
  reputation: { name: "Starosta", title: "Starosta obce" },
  morale: { name: "Asistent trenéra", title: "Asistent", role: "asistent" },
  player_leave: { name: "Kapitán", title: "Kapitán týmu" },
  injury: { name: "Zdravotník", title: "Zdravotník", role: "lekar" },
  condition: { name: "Masér", title: "Masér", role: "maser" },
};
const CLUB: Sender = { name: "Vedení klubu", title: "Vedení" };

export async function sendBetweenRoundMessage(
  db: D1Database, teamId: string, event: { emoji: string; title: string; description: string; category: string; effect?: { type: string } | null },
): Promise<void> {
  const sender = SENDERS[event.effect?.type ?? ""] ?? CLUB;
  const body = `${event.emoji} ${event.description}`;
  const options = { metadata: { type: "event", category: event.category }, preview: `${event.emoji} ${event.title}` };
  if (sender.role) await sendFromRole(db, teamId, sender.role, body, sender, options);
  else await sendStaffSystemMessage(db, teamId, sender.name, sender.title, body, options);
}
