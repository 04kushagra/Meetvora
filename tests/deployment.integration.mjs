// Integration tests for MZ-033 deployment readiness: liveness vs readiness,
// security headers, graceful shutdown, production cookie hardening and
// fail-fast configuration.
// Self-contained: spawns private API processes on 4100–4103.
// Usage: npm run test:deploy
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((resolve) => nodeSetTimeout(resolve, ms));
const SECRET = 'deployment-test-session-secret-32-chars-minimum';
const COOKIE_NAME = 'meetvora_session';
const DEMO_EMAIL = process.env.DEMO_EMAIL;
const DEMO_PASSWORD = process.env.DEMO_PASSWORD;

let passed = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(name);
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function spawnApi(port, overrides = {}) {
  const child = spawn(process.execPath, ['apps/api/dist/main.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      API_PORT: String(port),
      SESSION_SECRET: SECRET,
      ...overrides,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (data) => (log += data));
  child.stderr.on('data', (data) => (log += data));
  return { child, log: () => log };
}

async function waitForHealth(port, attempts = 60) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(`http://localhost:${port}/api/v1/health`);
      if (res.ok) return true;
    } catch {
      /* not listening yet */
    }
    await sleep(250);
  }
  return false;
}

async function startApi(port, overrides) {
  const api = spawnApi(port, overrides);
  try {
    const ready = await waitForHealth(port);
    if (!ready) throw new Error(`API on ${port} did not start:\n${api.log()}`);
    return api;
  } catch (error) {
    api.child.kill('SIGKILL');
    throw error;
  }
}

async function stopApi(child) {
  if (child.exitCode !== null) return child.exitCode;
  child.kill('SIGTERM');
  const exited = once(child, 'exit').then(([code]) => code);
  const timer = sleep(8_000).then(() => 'timeout');
  const result = await Promise.race([exited, timer]);
  if (result === 'timeout') {
    child.kill('SIGKILL');
    return null;
  }
  return result;
}

async function collectExit(child, timeoutMs = 10_000) {
  let log = '';
  child.stdout.on('data', (data) => (log += data));
  child.stderr.on('data', (data) => (log += data));
  const exited = once(child, 'exit').then(([code]) => code);
  const result = await Promise.race([exited, sleep(timeoutMs).then(() => 'timeout')]);
  if (result === 'timeout') {
    child.kill('SIGKILL');
    return { code: null, log };
  }
  return { code: result, log };
}

async function main() {
  if (!DEMO_EMAIL || !DEMO_PASSWORD) {
    throw new Error('DEMO_EMAIL and DEMO_PASSWORD are required for deployment tests');
  }

  // --- normal test-mode API -------------------------------------------------
  const api = await startApi(4100);
  try {
    const health = await fetch('http://localhost:4100/api/v1/health');
    const healthBody = await health.json();
    check(
      'liveness returns a stable service payload',
      health.status === 200 &&
        healthBody.status === 'ok' &&
        healthBody.service === 'meetvora-api' &&
        Number.isInteger(healthBody.uptimeSeconds) &&
        healthBody.uptimeSeconds >= 0,
      JSON.stringify(healthBody),
    );

    const ready = await fetch('http://localhost:4100/api/v1/ready');
    const readyBody = await ready.json();
    check(
      'readiness verifies the database',
      ready.status === 200 &&
        readyBody.status === 'ok' &&
        readyBody.checks?.database === 'ok',
      JSON.stringify(readyBody),
    );

    check(
      'responses carry conservative security headers',
      health.headers.get('x-content-type-options') === 'nosniff' &&
        health.headers.get('x-frame-options') === 'DENY' &&
        health.headers.get('referrer-policy') === 'no-referrer' &&
        health.headers.get('cross-origin-resource-policy') === 'same-origin',
      JSON.stringify(Object.fromEntries(health.headers)),
    );
    check('the framework banner is not exposed', health.headers.get('x-powered-by') === null);

    const missing = await fetch('http://localhost:4100/api/v1/does-not-exist');
    check(
      'unknown API routes return 404 instead of leaking internals',
      missing.status === 404 && !(await missing.text()).includes('stack'),
    );

    const shutdownCode = await stopApi(api.child);
    check('SIGTERM performs a clean shutdown', shutdownCode === 0, String(shutdownCode));
  } finally {
    if (api.child.exitCode === null) api.child.kill('SIGKILL');
  }

  // --- readiness reports an unreachable database without killing liveness ---
  const broken = await startApi(4102, {
    DATABASE_URL: 'postgresql://nobody:nobody@127.0.0.1:59999/missing',
  });
  try {
    const health = await fetch('http://localhost:4102/api/v1/health');
    const ready = await fetch('http://localhost:4102/api/v1/ready');
    const readyBody = await ready.json();
    check('liveness stays up while the database is down', health.status === 200);
    check(
      'readiness returns 503 when the database is unreachable',
      ready.status === 503 &&
        readyBody.status === 'error' &&
        readyBody.checks?.database === 'unavailable',
      JSON.stringify(readyBody),
    );
  } finally {
    await stopApi(broken.child);
  }

  // --- production mode hardening -------------------------------------------
  const production = await startApi(4101, {
    NODE_ENV: 'production',
    COOKIE_SECURE: 'true',
    TRUST_PROXY_HOPS: '1',
  });
  try {
    const ready = await fetch('http://localhost:4101/api/v1/ready');
    check('production starts with a strong secret and database', ready.status === 200);

    const login = await fetch('http://localhost:4101/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
    });
    const setCookie =
      typeof login.headers.getSetCookie === 'function'
        ? login.headers.getSetCookie().join('; ')
        : (login.headers.get('set-cookie') ?? '');
    check('production login succeeds', login.status === 200);
    check(
      'production session cookies are HttpOnly, SameSite and Secure',
      setCookie.startsWith(`${COOKIE_NAME}=`) &&
        /;\s*HttpOnly/i.test(setCookie) &&
        /;\s*SameSite=Lax/i.test(setCookie) &&
        /;\s*Secure/i.test(setCookie),
      setCookie,
    );
  } finally {
    const code = await stopApi(production.child);
    check('production SIGTERM performs a clean shutdown', code === 0, String(code));
  }

  // --- fail-fast configuration ---------------------------------------------
  const shortSecret = spawnApi(4103, {
    NODE_ENV: 'production',
    SESSION_SECRET: 'too-short',
  });
  const shortResult = await collectExit(shortSecret.child);
  check(
    'production refuses to start with a weak session secret',
    shortResult.code !== 0 && /at least 32 characters/.test(shortResult.log),
    JSON.stringify(shortResult),
  );

  const placeholder = spawnApi(4104, {
    NODE_ENV: 'production',
    SESSION_SECRET: 'replace-me-with-a-real-secret-value-123456',
  });
  const placeholderResult = await collectExit(placeholder.child);
  check(
    'production refuses placeholder secrets',
    placeholderResult.code !== 0 && /placeholder/.test(placeholderResult.log),
    JSON.stringify(placeholderResult),
  );

  const realEmail = spawnApi(4105, { EMAIL_MODE: 'smtp' });
  const emailResult = await collectExit(realEmail.child);
  check(
    'the API refuses a real email provider mode',
    emailResult.code !== 0 && /EMAIL_MODE must be simulated/.test(emailResult.log),
    JSON.stringify(emailResult),
  );

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
