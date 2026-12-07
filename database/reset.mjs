// Destructive local demo reset: clears every application row but keeps the
// schema and migration records. Run `npm run db:reset` to reset and re-seed.
// Usage: node database/reset.mjs
import { connect, loadEnv } from './lib.mjs';

loadEnv();

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to reset application data while NODE_ENV=production.');
  process.exit(1);
}

const client = await connect();
try {
  await client.query('BEGIN');
  await client.query(
    `TRUNCATE TABLE
       activity_events, notifications, email_logs, bookings, leads,
       card_links, availability_rules, meeting_types, cards, sessions, users
     CASCADE`,
  );
  await client.query('COMMIT');
  console.log('reset: application data cleared (schema and migrations kept)');
} catch (err) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(`reset failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
