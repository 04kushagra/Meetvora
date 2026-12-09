// Unit tests for deployment configuration (MZ-033): production secret and
// cookie hardening, proxy trust, port bounds and simulated-only email mode.
// Usage: npm run test:unit
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// The compiled config module evaluates one singleton at import time. Give it a
// harmless local shape so these pure parsing tests never need a database.
process.env.DATABASE_URL ??= 'postgresql://unit:unit@localhost:5432/unit';
process.env.SESSION_SECRET ??= 'unit-test-session-secret-at-least-32-chars';

const require = createRequire(import.meta.url);
const { parseConfig } = require('../../apps/api/dist/config.js');

const SECRET = 'test-session-secret-with-more-than-32-characters';
const base = (overrides = {}) => ({
  DATABASE_URL: 'postgresql://meetzy:meetzy@db:5432/meetvora',
  SESSION_SECRET: SECRET,
  ...overrides,
});

test('development defaults keep the current local behavior', () => {
  const config = parseConfig(base());
  assert.equal(config.nodeEnv, 'development');
  assert.equal(config.isProduction, false);
  assert.equal(config.port, 4000);
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.sessionTtlHours, 168);
  assert.equal(config.secureCookies, false);
  assert.equal(config.trustProxyHops, 0);
});

test('production defaults to secure cookies and accepts a strong secret', () => {
  const config = parseConfig(base({ NODE_ENV: 'production' }));
  assert.equal(config.isProduction, true);
  assert.equal(config.secureCookies, true);
});

test('explicit cookie, proxy, host and port overrides are parsed', () => {
  const config = parseConfig(
    base({
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false',
      TRUST_PROXY_HOPS: '2',
      API_HOST: '127.0.0.1',
      API_PORT: '8081',
      SESSION_TTL_HOURS: '24',
    }),
  );
  assert.equal(config.secureCookies, false);
  assert.equal(config.trustProxyHops, 2);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 8081);
  assert.equal(config.sessionTtlHours, 24);
});

test('production rejects short or placeholder session secrets', () => {
  assert.throws(
    () => parseConfig(base({ NODE_ENV: 'production', SESSION_SECRET: 'short' })),
    /at least 32 characters/,
  );
  assert.throws(
    () => parseConfig(base({ NODE_ENV: 'production', SESSION_SECRET: 'replace-me-'.padEnd(40, 'x') })),
    /placeholder/,
  );
});

test('missing required database and session settings fail fast', () => {
  assert.throws(() => parseConfig({ SESSION_SECRET: SECRET }), /DATABASE_URL is not set/);
  assert.throws(
    () => parseConfig({ DATABASE_URL: base().DATABASE_URL }),
    /SESSION_SECRET is not set/,
  );
});

test('database URLs must be PostgreSQL', () => {
  assert.throws(() => parseConfig(base({ DATABASE_URL: 'mysql://db/meetvora' })), /postgres/);
  assert.throws(() => parseConfig(base({ DATABASE_URL: 'not a url' })), /postgres/);
});

test('numeric settings reject zero, fractions and out-of-range values', () => {
  assert.throws(() => parseConfig(base({ API_PORT: '0' })), /API_PORT/);
  assert.throws(() => parseConfig(base({ API_PORT: '4000.5' })), /API_PORT/);
  assert.throws(() => parseConfig(base({ API_PORT: '70000' })), /API_PORT/);
  assert.throws(() => parseConfig(base({ SESSION_TTL_HOURS: '0' })), /SESSION_TTL_HOURS/);
  assert.throws(() => parseConfig(base({ TRUST_PROXY_HOPS: '11' })), /TRUST_PROXY_HOPS/);
});

test('boolean settings accept common spellings and reject garbage', () => {
  assert.equal(parseConfig(base({ COOKIE_SECURE: 'yes' })).secureCookies, true);
  assert.equal(parseConfig(base({ COOKIE_SECURE: 'off' })).secureCookies, false);
  assert.throws(() => parseConfig(base({ COOKIE_SECURE: 'sometimes' })), /COOKIE_SECURE/);
});

test('email mode is simulated-only in every environment', () => {
  assert.equal(parseConfig(base({ EMAIL_MODE: 'simulated' })).nodeEnv, 'development');
  assert.throws(() => parseConfig(base({ EMAIL_MODE: 'smtp' })), /EMAIL_MODE must be simulated/);
});
