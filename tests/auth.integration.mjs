// Integration tests for MZ-004 — demo login and logout.
// Requires: Postgres up, `npm run db:migrate` + `npm run db:seed` done, API running
// (`npm run dev:api`). Usage: npm run test:auth
import { createHmac, randomBytes } from 'node:crypto';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const BASE = process.env.API_URL ?? 'http://localhost:4000/api/v1';
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
const SECRET = process.env.SESSION_SECRET;
const COOKIE_NAME = 'meetvora_session';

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

function sessionCookieFrom(setCookies) {
  const raw = setCookies.find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (!raw) return null;
  const value = raw.split(';')[0].slice(COOKIE_NAME.length + 1);
  return { raw, value: decodeURIComponent(value) };
}

function setCookiesOf(res) {
  if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

async function main() {
  if (!EMAIL || !PASSWORD || !SECRET) {
    throw new Error('DEMO_EMAIL, DEMO_PASSWORD and SESSION_SECRET must be set (env or .env).');
  }

  // 0. API must be reachable.
  const health = await fetch(`${BASE}/health`).catch(() => null);
  if (!health?.ok) {
    throw new Error(`API not reachable at ${BASE}/health — start it with npm run dev:api`);
  }
  console.log(`API: ${BASE}\n`);

  // 1. Wrong password → generic 401.
  const badPassword = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: 'definitely-not-the-password' }),
  });
  const badPasswordBody = await badPassword.json();
  check('wrong password rejected with 401', badPassword.status === 401, `got ${badPassword.status}`);
  check(
    'wrong password returns generic message',
    badPasswordBody.message === 'Invalid email or password',
    JSON.stringify(badPasswordBody),
  );

  // 2. Unknown email → same generic 401 (no user enumeration).
  const unknownEmail = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nobody-home@example.test', password: PASSWORD }),
  });
  const unknownEmailBody = await unknownEmail.json();
  check('unknown email rejected with 401', unknownEmail.status === 401, `got ${unknownEmail.status}`);
  check(
    'unknown email and wrong password share one message',
    unknownEmailBody.message === badPasswordBody.message,
    JSON.stringify(unknownEmailBody),
  );

  // 3. Malformed payload → 400, not 401.
  const malformed = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL }),
  });
  check('missing password rejected with 400', malformed.status === 400, `got ${malformed.status}`);

  // 4. Valid login → 200, protected cookie, safe payload.
  const okLogin = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const okLoginBody = await okLogin.json();
  const cookies = setCookiesOf(okLogin);
  const sessionCookie = sessionCookieFrom(cookies);
  check('valid login succeeds', okLogin.status === 200, `got ${okLogin.status}`);
  check('login returns the demo user', okLoginBody.user?.email === EMAIL, JSON.stringify(okLoginBody));
  check('session cookie is httpOnly', sessionCookie?.raw.includes('HttpOnly') ?? false, cookies.join(' | '));
  check('session cookie is SameSite=Lax', sessionCookie?.raw.includes('SameSite=Lax') ?? false);
  check('session cookie is scoped to Path=/', sessionCookie?.raw.includes('Path=/') ?? false);
  check('session cookie is not marked Secure in dev', !(sessionCookie?.raw.includes('Secure') ?? true));
  check(
    'login payload leaks no secrets',
    !JSON.stringify(okLoginBody).includes('password_hash') &&
      !JSON.stringify(okLoginBody).includes(sessionCookie?.value ?? '\u0000'),
  );

  // 5. Cookie identifies the owner; client never supplies a user id.
  const me = await fetch(`${BASE}/auth/me`, {
    headers: { cookie: `${COOKIE_NAME}=${sessionCookie.value}` },
  });
  const meBody = await me.json();
  check('GET /auth/me accepts the session cookie', me.status === 200, `got ${me.status}`);
  check('GET /auth/me returns the signed-in user', meBody.user?.email === EMAIL, JSON.stringify(meBody));

  // 6. No cookie → 401 (private pages require login).
  const anonymous = await fetch(`${BASE}/auth/me`);
  check('GET /auth/me without cookie is 401', anonymous.status === 401, `got ${anonymous.status}`);

  // 7. Garbage cookie → 401.
  const forged = await fetch(`${BASE}/auth/me`, {
    headers: { cookie: `${COOKIE_NAME}=${randomBytes(32).toString('base64url')}` },
  });
  check('GET /auth/me with unknown token is 401', forged.status === 401, `got ${forged.status}`);

  // 8. Token is stored hashed, never in plaintext (DB check).
  const pool = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await pool.connect();
  try {
    const { rows } = await pool.query(
      'SELECT token_hash FROM sessions WHERE token_hash = $1',
      [sessionCookie.value],
    );
    check('raw token is not stored in sessions', rows.length === 0);

    // 9. Expired session → 401 (refresh keeps state only until expiry).
    const expiredToken = randomBytes(32).toString('base64url');
    const expiredHash = createHmac('sha256', SECRET).update(expiredToken).digest('base64url');
    await pool.query(
      `INSERT INTO sessions (user_id, token_hash, expires_at)
       SELECT id, $1, now() - interval '1 second' FROM users WHERE email = $2`,
      [expiredHash, EMAIL],
    );
    const expired = await fetch(`${BASE}/auth/me`, {
      headers: { cookie: `${COOKIE_NAME}=${expiredToken}` },
    });
    check('expired session is rejected with 401', expired.status === 401, `got ${expired.status}`);

    // 10. Logout revokes server-side, not just the cookie.
    const logout = await fetch(`${BASE}/auth/logout`, {
      method: 'POST',
      headers: { cookie: `${COOKIE_NAME}=${sessionCookie.value}` },
    });
    const logoutCookies = setCookiesOf(logout);
    const cleared = sessionCookieFrom(logoutCookies);
    check('logout succeeds', logout.status === 200, `got ${logout.status}`);
    check('logout clears the cookie (Max-Age=0)', cleared?.raw.includes('Max-Age=0') ?? false, logoutCookies.join(' | '));

    const afterLogout = await fetch(`${BASE}/auth/me`, {
      headers: { cookie: `${COOKIE_NAME}=${sessionCookie.value}` },
    });
    check('revoked session is rejected after logout', afterLogout.status === 401, `got ${afterLogout.status}`);

    // Revocation is recorded server-side (cookie alone is not the source of truth).
    const liveHash = createHmac('sha256', SECRET).update(sessionCookie.value).digest('base64url');
    const { rows: revokedRows } = await pool.query(
      'SELECT revoked_at FROM sessions WHERE token_hash = $1',
      [liveHash],
    );
    check(
      'revocation is recorded in sessions',
      revokedRows.length === 1 && revokedRows[0].revoked_at !== null,
      JSON.stringify(revokedRows),
    );

    // 11. Logout is idempotent: repeating it with no/invalid cookie still clears state.
    const repeatLogout = await fetch(`${BASE}/auth/logout`, { method: 'POST' });
    check('logout without cookie still succeeds', repeatLogout.status === 200, `got ${repeatLogout.status}`);
  } finally {
    await pool.end();
  }
}

main()
  .then(() => {
    console.log(`\n${passed} passed, ${failures.length} failed`);
    if (failures.length > 0) {
      console.error(`FAILED: ${failures.join('; ')}`);
      process.exit(1);
    }
  })
  .catch((err) => {
    console.error(`test run failed: ${err.message}`);
    process.exit(1);
  });
