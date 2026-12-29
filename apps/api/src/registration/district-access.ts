import { createCapacityLookup, districtFullMessage, type CapacityLookup } from "./district-capacity";

/**
 * Jediné pravidlo pro otevření okresu, používané onboardingem i zápisem týmu.
 * Plný nebo ručně zavřený okres nové kluby nepřijímá. Účet zamčený na takový okres
 * si smí vybrat jiný otevřený, jinak by klub nezaložil nikdy. Stejně tak účet, jehož okres
 * zrovna čeká na klub svého zakladatele.
 */
export async function districtAccess(
  db: D1Database, district: string, userId?: string, capacityOf: CapacityLookup = createCapacityLookup(db),
): Promise<string | null> {
  const registration = await db.prepare("SELECT status FROM district_registrations WHERE district = ?")
    .bind(district).first<{ status: string }>();
  if (registration?.status !== "ready") return "Pro tento okres právě připravujeme data. Registraci týmů otevřeme po dokončení přípravy.";
  const capacity = await capacityOf(district);
  if (capacity.full) return `${districtFullMessage(district, capacity)} Vyber si prosím okres s volným místem.`;
  if (userId) {
    const user = await db.prepare("SELECT registration_district FROM users WHERE id = ?")
      .bind(userId).first<{ registration_district: string | null }>();
    if (!user) return "Účet nebyl nalezen.";
    const home = user.registration_district;
    if (home && home !== district && !(await capacityOf(home)).full && !await founderHold(db, home, userId)) {
      return "Svůj tým můžeš založit pouze ve vybraném okrese.";
    }
  }
  if (await founderHold(db, district, userId)) {
    return "Okres už je připravený. Nejprve svůj klub založí zakladatel ligy, pak se připojí ostatní manažeři.";
  }
  return null;
}

/** Okres drží zakladatel, který ještě nemá klub. `until` = kdy nejpozději skončí, null = neví se. */
export interface FounderHold { until: string | null }

/** Čeká okres na klub svého zakladatele? Pro samotného zakladatele nikdy. */
export async function founderHold(db: D1Database, district: string, userId?: string, now = Date.now()): Promise<FounderHold | null> {
  const founder = await db.prepare(
    `SELECT r.user_id, r.status, r.activated_at, r.activation_expires_at, d.ready_at
       FROM district_registrations d LEFT JOIN league_requests r ON r.id = d.founder_request_id
      WHERE d.district = ? AND d.founder_request_id IS NOT NULL AND d.founder_team_id IS NULL`,
  ).bind(district).first<FounderTerms & { user_id: string | null }>();
  if (!founder || (userId && founder.user_id === userId)) return null;
  const until = holdUntil(founder);
  if (until === null) return { until: null };
  return until > now ? { until: new Date(until).toISOString() } : null;
}

/** První mandát jen rezervovanému zakladateli. Nikdy nepřebírá ani neobnovuje cizí mandát. */
export async function appointFounder(db: D1Database, userId: string, teamId: string): Promise<void> {
  const founder = await db.prepare(
    `SELECT d.district, d.founder_request_id, t.league_id, s.number AS season_number, t.game_date
     FROM district_registrations d
     JOIN league_requests r ON r.id = d.founder_request_id AND r.user_id = ? AND r.status = 'activated'
     JOIN teams t ON t.id = ? AND t.user_id = r.user_id
     JOIN villages v ON v.id = t.village_id AND v.district = d.district
     JOIN leagues l ON l.id = t.league_id JOIN seasons s ON s.id = l.season_id
     WHERE d.founder_team_id IS NULL AND d.status = 'ready'`
  ).bind(userId, teamId).first<{ district: string; founder_request_id: string; league_id: string; season_number: number; game_date: string | null }>();
  if (!founder) return;
  // Mandát patří grémiu okresu, které sedí u přeboru — i když zakladatel začíná
  // ve III. třídě.
  const { governingLeagueId } = await import("../competition/rules");
  const leagueId = await governingLeagueId(db, founder.league_id);
  const mandateId = `founder:${founder.founder_request_id}`;
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO competition_officials
      (id, league_id, role, team_id, season_number, elected_game_date)
      SELECT ?, ?, 'predseda', ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM competition_officials WHERE league_id = ? AND role = 'predseda' AND season_number = ?
      )`).bind(mandateId, leagueId, teamId, founder.season_number, founder.game_date, leagueId, founder.season_number),
    db.prepare(`UPDATE district_registrations SET founder_team_id = ? WHERE district = ? AND founder_team_id IS NULL
      AND EXISTS (SELECT 1 FROM competition_officials WHERE id = ? AND team_id = ?)`)
      .bind(teamId, founder.district, mandateId, teamId),
    db.prepare(`UPDATE competition_elections SET status = 'decided', winner_team_id = ?, closed_game_date = ?,
      result_note = 'První mandát zakladatele ligy.' WHERE league_id = ? AND role = 'predseda' AND season_number = ?
      AND status = 'open' AND EXISTS (SELECT 1 FROM competition_officials WHERE id = ? AND team_id = ?)`)
      .bind(teamId, founder.game_date, leagueId, founder.season_number, mandateId, teamId),
  ]);
}

/**
 * Jak dlouho má registrovaný zakladatel okres jen pro sebe, než založí klub. Založení zabere pár minut;
 * kdo ho nedokončí, nesmí zdržovat ostatní, kteří mezitím do okresu přišli.
 */
export const FOUNDER_HEAD_START_MS = 20 * 60_000;

/** Aktivační odkaz pro zájemce o okres platí 48 hodin, stejně jako odkaz na nové heslo. */
export const INVITE_VALID_MS = 48 * 3600_000;

interface FounderTerms { status: string | null; activated_at: string | null; activation_expires_at: string | null; ready_at: string | null }

/**
 * Do kdy zakladatel okres drží (ms). Bez aktivačního odkazu není na co čekat s hodinami v ruce: null.
 * Pozvaný zakladatel nejdéle 48 hodin od otevření okresu: nový ani starší sedmidenní odkaz blokování neprodlouží.
 */
function holdUntil(founder: FounderTerms): number | null {
  if (founder.status === "activated") return founder.activated_at ? Date.parse(founder.activated_at) + FOUNDER_HEAD_START_MS : 0;
  if (founder.status === "invited") {
    if (!founder.activation_expires_at) return 0;
    const expires = Date.parse(founder.activation_expires_at);
    return founder.ready_at ? Math.min(expires, Date.parse(founder.ready_at) + INVITE_VALID_MS) : expires;
  }
  return null;
}
