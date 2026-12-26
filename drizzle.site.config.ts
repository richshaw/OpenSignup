import { defineConfig } from 'drizzle-kit';
import main from './drizzle.config';

/**
 * For a site's own tables (src/db/site-schema.ts): `pnpm db:generate:site`.
 * As drizzle.config.ts in all but where the tables and their migrations live,
 * and which tables are its own.
 */
export default defineConfig({
  ...main,
  schema: './src/db/site-schema.ts',
  out: './src/db/site-migrations',
  // Run against the database, this config sees a site's own tables and none of
  // OpenSignup's, which `drizzle-kit push` would otherwise offer to drop.
  tablesFilter: ['site_*'],
});
