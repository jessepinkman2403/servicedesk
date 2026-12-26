import { readFileSync } from 'node:fs';

// Uses hosted PostgreSQL when DATABASE_URL is set, otherwise PGlite
// (PostgreSQL compiled to WebAssembly) so the app runs locally with no install.
export async function createDb({ url = process.env.DATABASE_URL, dir = './data' } = {}) {
  let db;
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    pool.on('error', (e) => console.error('Database pool error:', e.message));
    db = {
      query: async (sql, params) => (await pool.query(sql, params)).rows,
      exec: (sql) => pool.query(sql),
      close: () => pool.end(),
      async tx(fn) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const out = await fn(async (sql, params) => (await c.query(sql, params)).rows);
          await c.query('COMMIT');
          return out;
        } catch (e) {
          await c.query('ROLLBACK').catch(() => {});
          throw e;
        } finally {
          c.release();
        }
      },
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const lite = await PGlite.create(dir);
    db = {
      query: async (sql, params) => (await lite.query(sql, params)).rows,
      exec: (sql) => lite.exec(sql),
      close: () => lite.close(),
      tx: (fn) => lite.transaction((t) => fn(async (sql, params) => (await t.query(sql, params)).rows)),
    };
  }
  await db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  return db;
}
