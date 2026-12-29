/**
 * Povolení funkce a gesce `u21` ve třech tabulkách vedení soutěže, jednorázově po nasazení (12/2026).
 *
 * Totéž dělá migrace 0362. Tu ale na produkci přes wrangler zastaví `block-prod-d1-write.sh`, protože
 * tabulky maže a zakládá znovu, takže ji tam po výslovném souhlasu spouští správa. SQLite neumí CHECK
 * změnit: tabulka se založí ze svého dnešního předpisu s rozšířenou podmínkou, řádky se přenesou
 * a indexy se vrátí. Všechno běží v jednom `batch`, takže projde celé, nebo se nezmění nic.
 */
import { logger } from "../lib/logger";

/** Konec výčtu v podmínce CHECK bez U21 a s U21. */
const TABLES = [
  { name: "competition_officials", without: "'integrita')", withU21: "'integrita','u21')" },
  { name: "competition_elections", without: "'integrita')", withU21: "'integrita','u21')" },
  { name: "competition_proposals", without: "'integrita','zadna')", withU21: "'integrita','u21','zadna')" },
];

interface SchemaRow { type: "table" | "index"; tableName: string; sql: string }
export interface CompetitionTableState { table: string; rows: number; allowsU21: boolean }

async function readSchema(db: D1Database): Promise<SchemaRow[]> {
  return (await db.prepare(
    `SELECT type, tbl_name AS tableName, sql FROM sqlite_master
      WHERE sql IS NOT NULL AND type IN ('table','index') AND tbl_name IN (${TABLES.map(() => "?").join(",")})`,
  ).bind(...TABLES.map((t) => t.name)).all<SchemaRow>()).results;
}

const tableSql = (schema: SchemaRow[], name: string): string => {
  const sql = schema.find((s) => s.type === "table" && s.tableName === name)?.sql;
  if (!sql) throw new Error(`tabulka ${name} chybí`);
  return sql;
};

async function readStates(db: D1Database, schema: SchemaRow[]): Promise<CompetitionTableState[]> {
  const counts = await db.batch<{ n: number }>(TABLES.map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t.name}`)));
  return TABLES.map((t, i) => ({
    table: t.name, rows: counts[i].results[0].n, allowsU21: tableSql(schema, t.name).includes(t.withU21),
  }));
}

/** S `dryRun` jen vrátí stav tabulek. Tabulku, která U21 už zná, nechá být, takže jde pustit opakovaně. */
export async function allowU21InCompetitionTables(db: D1Database, opts: { dryRun: boolean }): Promise<CompetitionTableState[]> {
  const schema = await readSchema(db);
  const states = await readStates(db, schema);
  const pending = TABLES.filter((_, i) => !states[i].allowsU21);
  if (opts.dryRun || !pending.length) return states;

  const statements = pending.flatMap(({ name, without, withU21 }) => {
    const create = tableSql(schema, name).replace(name, `${name}_new`).replace(without, withU21);
    if (!create.includes(withU21)) throw new Error(`tabulka ${name} má jinou podmínku, než se čekalo`);
    return [
      create,
      `INSERT INTO ${name}_new SELECT * FROM ${name}`,
      `DROP TABLE ${name}`,
      `ALTER TABLE ${name}_new RENAME TO ${name}`,
      ...schema.filter((s) => s.type === "index" && s.tableName === name).map((s) => s.sql),
    ];
  });
  await db.batch(statements.map((sql) => db.prepare(sql)));
  const after = await readStates(db, await readSchema(db));
  logger.info({ module: "u21-tables" }, `vedení soutěže zná U21: ${after.map((t) => `${t.table} ${t.rows}`).join(", ")}`);
  return after;
}
