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

export type AppConfig = {
  databaseUrl: string;
  sessionSecret: string;
  sessionTtlHours: number;
  nodeEnv: string;
  isProduction: boolean;
  secureCookies: boolean;
  trustProxyHops: number;
  host: string;
  port: number;
};

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set (env or .env)`);
  return value;
}

function parseInteger(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function parseBoolean(env: Env, name: string, fallback: boolean): boolean {
  const raw = env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === '') return fallback;
  if (['true', '1', 'yes', 'on'].includes(raw)) return true;
  if (['false', '0', 'no', 'off'].includes(raw)) return false;
  throw new Error(`${name} must be true or false`);
}

/** Parse and validate deployment configuration (exported for tests). */
export function parseConfig(env: Env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';
  const databaseUrl = required(env, 'DATABASE_URL');
  try {
    const url = new URL(databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('bad protocol');
  } catch {
    throw new Error('DATABASE_URL must be a postgres:// or postgresql:// URL');
  }

  const sessionSecret = required(env, 'SESSION_SECRET');
  if (isProduction && sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters in production');
  }
  if (isProduction && /replace|changeme/i.test(sessionSecret)) {
    throw new Error('SESSION_SECRET still contains a placeholder value');
  }

  const emailMode = (env.EMAIL_MODE ?? 'simulated').trim().toLowerCase();
  if (emailMode !== 'simulated') {
    throw new Error('EMAIL_MODE must be simulated: this demo has no real email provider');
  }

  const host = (env.API_HOST ?? '0.0.0.0').trim();
  if (!host) throw new Error('API_HOST must not be empty');

  return {
    databaseUrl,
    sessionSecret,
    sessionTtlHours: parseInteger(env, 'SESSION_TTL_HOURS', 168, 1, 8760),
    nodeEnv,
    isProduction,
    secureCookies: parseBoolean(env, 'COOKIE_SECURE', isProduction),
    trustProxyHops: parseInteger(env, 'TRUST_PROXY_HOPS', 0, 0, 10),
    host,
    port: parseInteger(env, 'API_PORT', 4000, 1, 65535),
  };
}

export const config = parseConfig(process.env);

export const sessionTtlSeconds = Math.max(60, Math.floor(config.sessionTtlHours * 3600));
