// Seed the Meetvora demo account (Priya). Idempotent: safe to re-run.
// Usage: node database/seed.mjs  (reads DEMO_EMAIL / DEMO_PASSWORD / DATABASE_URL)
import { connect, loadEnv } from './lib.mjs';

loadEnv();
const email = process.env.DEMO_EMAIL;
const password = process.env.DEMO_PASSWORD;

const client = await connect();
try {
  if (!email || !password) {
    throw new Error('DEMO_EMAIL and DEMO_PASSWORD must be set (env or .env).');
  }

  await client.query('BEGIN');

  // 1. Demo user (credentials always synced from local configuration).
  const { rows } = await client.query(
    `INSERT INTO users (email, password_hash, display_name, handle, timezone)
     VALUES ($1, crypt($2, gen_salt('bf')), 'Priya', 'priya', 'Asia/Kolkata')
     ON CONFLICT (email) DO UPDATE
       SET password_hash = crypt($2, gen_salt('bf')),
           display_name = EXCLUDED.display_name,
           handle = EXCLUDED.handle,
           timezone = EXCLUDED.timezone
     RETURNING id`,
    [email, password],
  );
  const userId = rows[0].id;

  // 2. Card (one per owner).
  const { rows: cardRows } = await client.query(
    `INSERT INTO cards (user_id, headline, company, bio, phone, website, location, theme_key, is_published)
     VALUES ($1, 'Product Designer & Founder', 'Meetvora Labs',
             'Designing delightful meeting experiences. Available for consultations.',
             '+91-9876543210', 'https://meetvora.example', 'Mumbai, India', 'graphite', TRUE)
     ON CONFLICT (user_id) DO UPDATE
       SET headline = EXCLUDED.headline, company = EXCLUDED.company, bio = EXCLUDED.bio,
           phone = EXCLUDED.phone, website = EXCLUDED.website, location = EXCLUDED.location,
           theme_key = EXCLUDED.theme_key, is_published = TRUE
     RETURNING id`,
    [userId],
  );
  const cardId = cardRows[0].id;

  // 3. Ordered social links (replace-on-seed keeps positions deterministic).
  await client.query('DELETE FROM card_links WHERE card_id = $1', [cardId]);
  const links = [
    ['LinkedIn', 'https://linkedin.com/in/priya'],
    ['X / Twitter', 'https://x.com/priya'],
    ['GitHub', 'https://github.com/priya'],
    ['Website', 'https://meetvora.example'],
    ['Email', 'mailto:priya@example.test'],
  ];
  for (const [i, [label, url]] of links.entries()) {
    await client.query(
      'INSERT INTO card_links (card_id, label, url, position) VALUES ($1, $2, $3, $4)',
      [cardId, label, url, i],
    );
  }

  // 4. Weekly schedule: Mon–Fri 09:00–17:00 host-local (weekday 1–5, 0=Sun).
  await client.query('DELETE FROM availability_rules WHERE owner_id = $1', [userId]);
  for (let weekday = 1; weekday <= 5; weekday++) {
    await client.query(
      `INSERT INTO availability_rules (owner_id, weekday, start_local, end_local, is_active)
       VALUES ($1, $2, '09:00', '17:00', TRUE)`,
      [userId, weekday],
    );
  }

  // 5. Three meeting types: 30/45/60 minutes.
  await client.query('DELETE FROM meeting_types WHERE owner_id = $1', [userId]);
  for (const [title, duration] of [
    ['30 Minute Meeting', 30],
    ['45 Minute Meeting', 45],
    ['60 Minute Meeting', 60],
  ]) {
    await client.query(
      `INSERT INTO meeting_types (owner_id, title, duration_minutes, is_active)
       VALUES ($1, $2, $3, TRUE)`,
      [userId, title, duration],
    );
  }

  await client.query('COMMIT');
  console.log(`seeded: Priya (${email}) — card, 5 links, 5 availability rules, 3 meeting types`);
} catch (err) {
  await client.query('ROLLBACK');
  console.error(`seed failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
