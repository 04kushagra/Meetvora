// Integration tests for MZ-006 — edit card details.
// Self-contained: spawns its own API (NODE_ENV=test, :4100), uses the seeded
// demo owner, restores every mutation. Usage: npm run test:card
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
const COOKIE_NAME = 'meetvora_session';
const PORT = 4100;
const BASE = `http://localhost:${PORT}/api/v1`;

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

async function startApi() {
  const child = spawn('node', ['apps/api/dist/main'], {
    env: { ...process.env, NODE_ENV: 'test', API_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return child;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => sleep(r, 500));
  }
  child.kill();
  throw new Error(`API did not start:\n${log}`);
}

async function login() {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  const raw = res.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return raw.split(';')[0];
}

const get = (path, cookie) =>
  fetch(`${BASE}${path}`, cookie ? { headers: { Cookie: cookie } } : undefined);

const patch = (path, cookie, body) =>
  fetch(`${BASE}${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  let cookie;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  let original = null;

  try {
    api = await startApi();

    // AC2 precondition: unauthenticated access denied
    const anon = await get('/me/card');
    check('unauthenticated GET /me/card returns 401', anon.status === 401, `got ${anon.status}`);

    cookie = await login();

    // AC1: fields readable
    const initial = await get('/me/card', cookie);
    const initialBody = await initial.json();
    original = initialBody.card;
    check(
      'GET /me/card returns editable fields',
      initial.status === 200 &&
        ['headline', 'company', 'bio', 'phone', 'website', 'location', 'avatarUrl'].every(
          (k) => k in original,
        ),
      `status ${initial.status}`,
    );

    // AC1 + AC2: valid edits accepted and echoed
    const edits = {
      headline: 'Senior Architect',
      company: 'Meetvora',
      bio: 'Building scheduling tools.',
      phone: '+91-9000000000',
      website: 'https://meetvora.example',
      location: 'Mumbai, India',
      avatarUrl: 'https://meetvora.example/avatar.png',
    };
    const patched = await patch('/me/card', cookie, edits);
    const patchedBody = await patched.json();
    check(
      'PATCH accepts all seven editable fields',
      patched.status === 200 &&
        Object.entries(edits).every(([k, v]) => patchedBody.card?.[k] === v),
      `status ${patched.status}`,
    );

    // AC2: persistence across a fresh request (refresh)
    const again = await get('/me/card', cookie);
    const againBody = await again.json();
    check(
      'edits persist after refresh',
      again.status === 200 &&
        Object.entries(edits).every(([k, v]) => againBody.card?.[k] === v),
    );

    // AC2: URL scheme validation
    const badUrl = await patch('/me/card', cookie, { website: 'javascript:alert(1)' });
    check('non-http(s) website rejected with 400', badUrl.status === 400, `got ${badUrl.status}`);

    // AC2: length validation
    const tooLong = await patch('/me/card', cookie, { bio: 'x'.repeat(501) });
    check('oversized bio rejected with 400', tooLong.status === 400, `got ${tooLong.status}`);

    // Type + unknown-field rejection
    const wrongType = await patch('/me/card', cookie, { headline: 123 });
    check('non-string headline rejected with 400', wrongType.status === 400, `got ${wrongType.status}`);
    const unknown = await patch('/me/card', cookie, { bogusField: 'x' });
    check('unknown field rejected with 400', unknown.status === 400, `got ${unknown.status}`);

    // MZ-008: themeKey is editable — unknown keys rejected, valid keys accepted
    const badTheme = await patch('/me/card', cookie, { themeKey: 'neon' });
    check('unknown theme rejected with 400', badTheme.status === 400, `got ${badTheme.status}`);
    const goodTheme = await patch('/me/card', cookie, { themeKey: 'forest' });
    check('valid theme accepted (MZ-008)', goodTheme.status === 200, `got ${goodTheme.status}`);
    await patch('/me/card', cookie, { themeKey: 'graphite' });

    // Nullable optional field can be cleared
    const cleared = await patch('/me/card', cookie, { phone: null });
    const clearedBody = await cleared.json();
    check(
      'nullable phone can be cleared',
      cleared.status === 200 && clearedBody.card?.phone === null,
      `status ${cleared.status}`,
    );

    // AC3: public view — published card, public-safe fields only
    const pub = await get('/public/cards/priya');
    const pubBody = await pub.json();
    const pubKeys = Object.keys(pubBody.card ?? {});
    check(
      'public GET returns published card with public fields only',
      pub.status === 200 &&
        pubKeys.includes('displayName') &&
        !pubKeys.includes('id') &&
        !pubKeys.includes('isPublished') &&
        !('email' in (pubBody.card ?? {})),
      `status ${pub.status} keys=${pubKeys.join(',')}`,
    );
    const wrongCase = await get('/public/cards/Priya');
    check('handle lookup is case-insensitive', wrongCase.status === 200, `got ${wrongCase.status}`);

    // AC3: unknown and unpublished cards are not found
    const missing = await get('/public/cards/no-such-user');
    check('unknown handle returns 404', missing.status === 404, `got ${missing.status}`);

    await db.query('UPDATE cards SET is_published = false WHERE user_id = (SELECT id FROM users WHERE email = $1)', [EMAIL]);
    const hidden = await get('/public/cards/priya');
    check('unpublished card returns 404', hidden.status === 404, `got ${hidden.status}`);
  } finally {
    // Restore demo data
    try {
      await db.query('UPDATE cards SET is_published = true WHERE user_id = (SELECT id FROM users WHERE email = $1)', [EMAIL]);
      if (original && cookie) {
        await patch('/me/card', cookie, {
          headline: original.headline,
          company: original.company,
          bio: original.bio,
          phone: original.phone,
          website: original.website,
          location: original.location,
          avatarUrl: original.avatarUrl,
        });
      }
    } catch (err) {
      console.error(`cleanup warning: ${err.message}`);
    }
    await db.end();
    api?.kill();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
