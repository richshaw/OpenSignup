/**
 * Database tables of a site's own. Empty here: a site that runs its own copy
 * writes its tables in its copy of this file, then runs `pnpm db:generate:site`
 * to write their migration into `src/db/site-migrations/`, which
 * `pnpm db:migrate` runs after OpenSignup's own. "A table of your own" in
 * `docs/extending.md` walks through one. OpenSignup never adds a table here,
 * so such a copy merges cleanly with later updates.
 *
 * Start each table's name with `site_`, which no table of OpenSignup's does,
 * and export nothing from here but tables of your own.
 */
export {};
