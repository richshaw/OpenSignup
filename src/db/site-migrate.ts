/**
 * Migrations for a site's own tables (`site-schema.ts`), in a list apart from
 * OpenSignup's.
 *
 * Drizzle keeps a list by time: it runs only the migrations made after the
 * newest one the database has recorded. A site's migration in OpenSignup's
 * own list would be skipped, or make one of ours be skipped, whenever the two
 * merged out of order. So a site's go in a folder of their own, recorded in a
 * table of their own.
 */
import { existsSync } from 'node:fs';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';

/** Where `pnpm db:generate:site` writes them. OpenSignup has none, so no folder. */
const SITE_MIGRATIONS_FOLDER = 'src/db/site-migrations';
/** Where Drizzle records the ones it has run, beside its `__drizzle_migrations`. */
const SITE_MIGRATIONS_TABLE = '__drizzle_site_migrations';

/**
 * Runs a site's own migrations, and says whether there were any to look at.
 * The folder and table are parameters only for the test, so it never touches
 * a site's own list.
 */
export async function applySiteMigrations<Schema extends Record<string, unknown>>(
  db: PostgresJsDatabase<Schema>,
  migrationsFolder = SITE_MIGRATIONS_FOLDER,
  migrationsTable = SITE_MIGRATIONS_TABLE,
): Promise<boolean> {
  if (!existsSync(migrationsFolder)) return false;
  await migrate(db, { migrationsFolder, migrationsTable });
  return true;
}
