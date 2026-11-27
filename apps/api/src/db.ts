import { Pool } from 'pg';
import { config } from './config';

let pool: Pool | undefined;

/** Shared pg pool for the API (one per process). */
export function getPool(): Pool {
  pool ??= new Pool({ connectionString: config.databaseUrl, max: 10 });
  return pool;
}
