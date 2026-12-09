import { Pool } from 'pg';
import { config } from './config';

let pool: Pool | undefined;

/** Shared pg pool for the API (one per process). */
export function getPool(): Pool {
  pool ??= new Pool({
    connectionString: config.databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  return pool;
}

/** Close the pool during graceful shutdown. */
export async function closePool(): Promise<void> {
  const current = pool;
  pool = undefined;
  if (current) await current.end().catch(() => {});
}
