import { config } from 'dotenv';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { SESSION_SETTINGS } from './client';
import { applyConcurrentIndexes } from './concurrent-indexes';
import { applySiteMigrations } from './site-migrate';

// Load env from .env.local first (Next.js convention), then .env as fallback.
config({ path: '.env.local' });
config({ path: '.env' });

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }

  // On UTC, like every connection the app opens (see SESSION_SETTINGS).
  const sql = postgres(url, { max: 1, prepare: false, connection: SESSION_SETTINGS });
  const db = drizzle(sql);

  console.log('Running migrations…');
  await migrate(db, { migrationsFolder: 'src/db/migrations' });

  // After the migrations, and deliberately outside their transaction: these
  // build with CONCURRENTLY so they never block writes to a busy table.
  console.log('Applying concurrent indexes…');
  await applyConcurrentIndexes(sql, (message) => console.log(`  ${message}`));

  // Last, once everything of OpenSignup's is in place for a site's tables to
  // refer to.
  if (await applySiteMigrations(db)) console.log('Ran the site’s own migrations.');
  console.log('Done.');

  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
