/** Vánoční halový turnaj O zlatého kapra: stránka /kapr a záznam zápasu. Pravidla jsou v src/golden-carp. */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { requireOwnedTeamRead, requireTeamOwnership } from "../auth/middleware";
import { carpNow } from "../golden-carp/clock";
import { FIRST_FOUR_SHARES, HALL_STYLES, type FirstFourShare, type HallStyle, type TimeoutRule } from "../golden-carp/engine";
import { answerInvitation } from "../golden-carp/entries";
import { isPlayingNow, loadSquad } from "../golden-carp/play";
import { FOUR_SIZE, FOURS, ROSTER_SIZE } from "../golden-carp/roster";
import type { ScoutTask } from "../golden-carp/scouts";
import { latestCarp, M, type AfterMatch } from "../golden-carp/store";
import { carpOverview, matchDetail } from "../golden-carp/view";
import { logger } from "../lib/logger";

export const goldenCarpRouter = new Hono<{ Bindings: Bindings }>();

goldenCarpRouter.use("/teams/:teamId/golden-carp/*", requireTeamOwnership);

/** Rozbité nebo prázdné tělo se bere jako prázdný objekt: kontrola hodnot pod tím vrátí 400, ne chybu serveru. */
async function readBody<T extends object>(req: { json: () => Promise<unknown> }): Promise<Partial<T>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? body as Partial<T> : {};
  } catch (e) {
    logger.warn({ module: M }, "nečitelné tělo požadavku", e);
    return {};
  }
}

const TIMEOUT_RULES: readonly TimeoutRule[] = ["two_goals", "pressure"];
const EVENINGS: readonly AfterMatch[] = ["home", "one_beer", "pub"];
const SCOUT_TASKS: readonly ScoutTask[] = ["players", "opponent"];

goldenCarpRouter.get("/teams/:teamId/golden-carp", async (c) => {
  const teamId = c.req.param("teamId");
  const denied = await requireOwnedTeamRead(c, teamId);
  if (denied) return denied;
  return c.json(await carpOverview(c.env.DB, teamId, await carpNow(c.env)));
});

/** Rozehraný turnaj a přihláška klubu, nebo důvod, proč nejde nic měnit. */
async function activeEntry(db: D1Database, teamId: string) {
  const carp = await latestCarp(db);
  if (!carp || carp.status === "planned") return { error: "Turnaj ještě nezačal." } as const;
  if (carp.status === "finished" || carp.status === "cancelled") return { error: "Letošní turnaj už skončil." } as const;
  const entry = await db.prepare("SELECT team_id, conv_id, status, group_code, roster_locked_at FROM golden_carp_entries WHERE carp_id = ? AND team_id = ?")
    .bind(carp.id, teamId).first<{ team_id: string; conv_id: string | null; status: string; group_code: string | null; roster_locked_at: string | null }>();
  if (!entry) return { error: "Tvůj klub pozvánku na turnaj nemá." } as const;
  return { carp, entry } as const;
}

const PLAYING_NOW = "Zrovna hraješ. Měnit to půjde, až zápas skončí.";

async function registeredEntry(db: D1Database, teamId: string) {
  const found = await activeEntry(db, teamId);
  if ("error" in found) return found;
  if (found.entry.status !== "registered") return { error: "Nejdřív klub přihlas." } as const;
  if (found.carp.status !== "registration" && !found.entry.group_code) return { error: "Tvůj klub se letos do turnaje nevešel." } as const;
  return found;
}

goldenCarpRouter.post("/teams/:teamId/golden-carp/entry", async (c) => {
  const body = await readBody<{ join?: unknown }>(c.req);
  if (typeof body.join !== "boolean") return c.json({ error: "Chybí volba, jestli klub jede." }, 400);
  const found = await activeEntry(c.env.DB, c.req.param("teamId"));
  if ("error" in found) return c.json({ error: found.error }, 409);
  const { carp, entry } = found;
  if (carp.status !== "registration" || (await carpNow(c.env)).toISOString() >= carp.deadline_at) return c.json({ error: "Přihlášky jsou uzavřené." }, 409);
  if (!entry.conv_id) return c.json({ error: "Klub nemá pozvánku v Telefonu." }, 409);
  // Stejná cesta jako odpověď v Telefonu, odpověď správce haly tam zůstane.
  await answerInvitation(c.env.DB, carp, { ...entry, conv_id: entry.conv_id }, "", body.join ? "register" : "decline");
  const now = await c.env.DB.prepare("SELECT status FROM golden_carp_entries WHERE carp_id = ? AND team_id = ?").bind(carp.id, entry.team_id).first<{ status: string }>();
  if (body.join && now?.status !== "registered") return c.json({ error: "Na startovné teď klub nemá peníze." }, 409);
  return c.json({ ok: true });
});

goldenCarpRouter.put("/teams/:teamId/golden-carp/roster", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await readBody<{ keeper?: unknown; fours?: unknown; bench?: unknown }>(c.req);
  const list = (x: unknown) => (Array.isArray(x) && x.every((id) => typeof id === "string") ? x as string[] : null);
  const fours = Array.isArray(body.fours) ? body.fours.map(list) : [];
  const bench = list(body.bench);
  const keeper = typeof body.keeper === "string" ? body.keeper : null;
  const [first, second, third] = fours;
  if (!keeper || !first || !second || !third || !bench || fours.length !== FOURS) return c.json({ error: "Soupiska není úplná." }, 400);
  if (first.length !== FOUR_SIZE || second.length !== FOUR_SIZE || third.length > FOUR_SIZE) return c.json({ error: "Do každé čtveřice patří čtyři hráči." }, 400);
  const all = [keeper, ...first, ...second, ...third, ...bench];
  if (new Set(all).size !== all.length) return c.json({ error: "Jeden hráč je v soupisce dvakrát." }, 400);
  if (all.length > ROSTER_SIZE) return c.json({ error: `Na soupisku se vejde ${ROSTER_SIZE} hráčů.` }, 400);

  const found = await registeredEntry(c.env.DB, teamId);
  if ("error" in found) return c.json({ error: found.error }, 409);
  const { carp, entry } = found;
  if (await isPlayingNow(c.env.DB, carp.id, teamId, await carpNow(c.env))) return c.json({ error: PLAYING_NOW }, 409);
  const squad = await loadSquad(c.env.DB, carp.id, teamId);
  const allowed = new Set(squad.map((p) => p.id));
  let usable = squad;
  if (entry.roster_locked_at) {
    const listed = await c.env.DB.prepare("SELECT player_id FROM golden_carp_players WHERE carp_id = ? AND team_id = ?").bind(carp.id, teamId).all<{ player_id: string }>();
    const locked = new Set(listed.results.map((r) => r.player_id));
    if (all.some((id) => !locked.has(id))) return c.json({ error: "Soupiska je po prvním zápase uzamčená. Měnit jde jen rozdělení do čtveřic." }, 409);
    usable = usable.filter((p) => locked.has(p.id));
  }
  if (all.some((id) => !allowed.has(id))) return c.json({ error: "Některý z hráčů teď hrát nemůže. Načti stránku znovu." }, 409);
  // Kratší třetí čtveřice jen tehdy, když už nikdo další není (zranění během turnaje).
  const inPlay = new Set([keeper, ...first, ...second, ...third]);
  if (third.length < FOUR_SIZE && usable.some((p) => p.position !== "GK" && !inPlay.has(p.id))) return c.json({ error: "Do třetí čtveřice ještě někdo chybí." }, 400);
  await c.env.DB.prepare("UPDATE golden_carp_entries SET keeper_id = ?, first_four = ?, second_four = ?, third_four = ?, joker_id = ?, spares = ? WHERE carp_id = ? AND team_id = ?")
    .bind(keeper, JSON.stringify(first), JSON.stringify(second), JSON.stringify(third), bench[0] ?? null, JSON.stringify(bench.slice(1)), carp.id, teamId).run();
  return c.json({ ok: true });
});

goldenCarpRouter.put("/teams/:teamId/golden-carp/plan", async (c) => {
  const body = await readBody<{ style?: unknown; share?: unknown; secondStyle?: unknown; secondShare?: unknown; timeoutRule?: unknown; flyingKeeper?: unknown; evening?: unknown }>(c.req);
  const isStyle = (x: unknown): x is HallStyle | null => x === null || HALL_STYLES.includes(x as HallStyle);
  const isShare = (x: unknown): x is FirstFourShare => FIRST_FOUR_SHARES.includes(x as FirstFourShare);
  const { style, share, secondStyle, secondShare } = body;
  if (!isStyle(style) || !isStyle(secondStyle) || !isShare(share) || !isShare(secondShare)
    || !TIMEOUT_RULES.includes(body.timeoutRule as TimeoutRule) || typeof body.flyingKeeper !== "boolean" || !EVENINGS.includes(body.evening as AfterMatch)) {
    return c.json({ error: "Neplatné nastavení." }, 400);
  }
  const found = await registeredEntry(c.env.DB, c.req.param("teamId"));
  if ("error" in found) return c.json({ error: found.error }, 409);
  if (await isPlayingNow(c.env.DB, found.carp.id, found.entry.team_id, await carpNow(c.env))) return c.json({ error: PLAYING_NOW }, 409);
  await c.env.DB.prepare(
    "UPDATE golden_carp_entries SET style = ?, first_share = ?, second_style = ?, second_share = ?, timeout_rule = ?, flying_keeper = ?, after_match = ? WHERE carp_id = ? AND team_id = ?",
  ).bind(style, share, secondStyle, secondShare, body.timeoutRule as string, body.flyingKeeper ? 1 : 0, body.evening as string, found.carp.id, found.entry.team_id).run();
  return c.json({ ok: true });
});

goldenCarpRouter.put("/teams/:teamId/golden-carp/scouts/:staffId", async (c) => {
  const teamId = c.req.param("teamId");
  const staffId = c.req.param("staffId");
  const body = await readBody<{ task?: unknown }>(c.req);
  if (body.task !== null && !SCOUT_TASKS.includes(body.task as ScoutTask)) return c.json({ error: "Neznámý úkol skauta." }, 400);
  const found = await registeredEntry(c.env.DB, teamId);
  if ("error" in found) return c.json({ error: found.error }, 409);
  const scout = await c.env.DB.prepare("SELECT 1 AS ok FROM staff_members WHERE id = ? AND team_id = ? AND role = 'skaut'").bind(staffId, teamId).first();
  if (!scout) return c.json({ error: "Tenhle skaut u klubu není." }, 404);
  if (body.task === null) {
    await c.env.DB.prepare("DELETE FROM golden_carp_scouts WHERE carp_id = ? AND staff_id = ? AND team_id = ? AND days_worked = 0").bind(found.carp.id, staffId, teamId).run();
    // Kdo už pracoval, toho nemazat: další den se jen nepočítá, historie plateb zůstává.
    await c.env.DB.prepare("UPDATE golden_carp_scouts SET task = 'home' WHERE carp_id = ? AND staff_id = ? AND team_id = ?").bind(found.carp.id, staffId, teamId).run();
  } else {
    await c.env.DB.prepare(
      "INSERT INTO golden_carp_scouts (carp_id, team_id, staff_id, task) VALUES (?, ?, ?, ?) ON CONFLICT (carp_id, staff_id) DO UPDATE SET task = excluded.task, team_id = excluded.team_id",
    ).bind(found.carp.id, teamId, staffId, body.task as string).run();
  }
  return c.json({ ok: true });
});

/** Zápas i s celým záznamem. */
goldenCarpRouter.get("/teams/:teamId/golden-carp/matches/:matchId", async (c) => {
  const teamId = c.req.param("teamId");
  const denied = await requireOwnedTeamRead(c, teamId);
  if (denied) return denied;
  const detail = await matchDetail(c.env.DB, c.req.param("matchId"), teamId);
  return detail ? c.json({ now: (await carpNow(c.env)).toISOString(), ...detail }) : c.json({ error: "Zápas neexistuje." }, 404);
});
