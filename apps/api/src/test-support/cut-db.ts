/**
 * Databáze, která po daném počtu zápisů přestane odpovídat na cokoli, jako když Cloudflare běh utne.
 * Dávka (`batch`) je jeden zápis: D1 ji provede celou, nebo vůbec.
 */
export function cutAfterWrites(db: D1Database, writes: number): D1Database {
  let left = writes;
  const real = new WeakMap<object, D1PreparedStatement>();
  const read = () => { if (left < 0) throw new Error("běh utnut"); };
  const write = () => { left -= 1; read(); };
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      first: async (...args: []) => { read(); return statement.first(...args); },
      all: async () => { read(); return statement.all(); },
      run: async () => { write(); return statement.run(); },
    } as unknown as D1PreparedStatement;
    real.set(wrapped, statement);
    return wrapped;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql)),
    batch: async (statements: D1PreparedStatement[]) => { write(); return db.batch(statements.map((s) => real.get(s) ?? s)); },
  } as unknown as D1Database;
}
