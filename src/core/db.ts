import { SCHEMA } from "./schema";
import { seed } from "./seed";

export type Row = Record<string, any>;
export interface Queryable {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Db extends Queryable {
  /** Runs fn in one transaction: commit on return, rollback on throw. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
}

async function openPostgres(url: string): Promise<Db> {
  const { default: pg } = await import("pg");
  // Hosted Postgres (Supabase, Neon) is reached over the internet, so the link is always encrypted. Their
  // poolers present a certificate Node does not know by default, so unless the URL sets its own sslmode the
  // certificate is not checked against a CA: the same behaviour as libpq's sslmode=require.
  const host = new URL(url).hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1";
  const ssl = local || /[?&]sslmode=/.test(url) ? undefined : { rejectUnauthorized: false };
  const pool = new pg.Pool({ connectionString: url, max: 5, ssl });
  // Hosted Postgres drops idle connections; without a listener that error would stop the process.
  pool.on("error", (e) => console.warn("[db] idle connection dropped:", e.message));
  return {
    query: (sql, params) => pool.query(sql, params) as any,
    exec: async (sql) => void (await pool.query(sql)),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn({ query: (sql, params) => client.query(sql, params) as any });
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
  };
}

async function openPglite(dir: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (!dir.startsWith("memory://")) (await import("node:fs")).mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create(dir);
  return {
    query: (sql, params) => lite.query(sql, params as any[]) as any,
    exec: async (sql) => void (await lite.exec(sql)),
    tx: (fn) => lite.transaction((t) => fn({ query: (sql, params) => t.query(sql, params as any[]) as any })) as any,
  };
}

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (!url && process.env.VERCEL) throw new Error("DATABASE_URL must be set: Vercel has no persistent disk for PGlite.");
  const db = url ? await openPostgres(url) : await openPglite(process.env.PGLITE_DIR ?? ".data/pg");
  await db.tx(async (q) => {
    // Two cold starts may race here; the lock makes the second one wait and find everything done.
    await q.query("SELECT pg_advisory_xact_lock(784512)");
    for (const statement of SCHEMA.replace(/--.*$/gm, "").split(";")) {
      if (statement.trim()) await q.query(statement);
    }
    await seed(q);
  });
  return db;
}

// Survives Next.js hot reload; PGlite allows only one process/instance per data directory.
const g = globalThis as { __twiggyDb?: Promise<Db> };
export function getDb(): Promise<Db> {
  g.__twiggyDb ??= open().catch((e) => {
    g.__twiggyDb = undefined;
    throw e;
  });
  return g.__twiggyDb;
}
