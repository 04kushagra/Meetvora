import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Load repo-root .env (gitignored) if present; real env vars take precedence. */
function loadRootEnv(): void {
  const envPath = join(__dirname, '..', '..', '..', '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !(match[1] in process.env)) process.env[match[1]] = match[2];
  }
}

loadRootEnv();

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (env or .env)`);
  return value;
}

export const config = {
  databaseUrl: required('DATABASE_URL'),
  sessionSecret: required('SESSION_SECRET'),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 168),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.API_PORT ?? 4000),
};

export const sessionTtlSeconds = Math.max(60, Math.floor(config.sessionTtlHours * 3600));
