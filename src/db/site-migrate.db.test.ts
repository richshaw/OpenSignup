import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import siteConfig from '../../drizzle.site.config';
import { getDb } from './client';
import { applySiteMigrations } from './site-migrate';
import { siteTestNotes } from './testing/site-tables';

/**
 * A site's own table, from its schema file to the database: `drizzle-kit`
 * writes its migration with the site config, and the migrator runs it. In a
 * folder and a list of the test's own, so it leaves alone any a site has.
 */
const db = getDb();
const dir = mkdtempSync(path.join(tmpdir(), 'site-migrations-'));
const folder = path.join(dir, 'out');
const LIST = '__drizzle_site_migrations_test';

async function count(from: string): Promise<number> {
  const [row] = await db.execute<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM ${from}`));
  return row!.n;
}

async function dropAll() {
  await db.execute(sql`DROP TABLE IF EXISTS ${siteTestNotes}`);
  await db.execute(sql.raw(`DROP TABLE IF EXISTS drizzle.${LIST}`));
}

beforeAll(async () => {
  await dropAll();
  const config = path.join(dir, 'drizzle.config.json');
  writeFileSync(
    config,
    JSON.stringify({
      ...siteConfig,
      schema: path.resolve(__dirname, 'testing/site-tables.ts'),
      out: path.relative(process.cwd(), folder),
    }),
  );
  execFileSync(path.resolve('node_modules/.bin/drizzle-kit'), ['generate', '--config', config]);
});

afterAll(async () => {
  await dropAll();
  rmSync(dir, { recursive: true });
});

describe('a site’s own migrations (db)', () => {
  it('create only the site’s table', () => {
    const files = readdirSync(folder).filter((name) => name.endsWith('.sql'));
    expect(files).toHaveLength(1);
    const migration = readFileSync(path.join(folder, files[0]!), 'utf8');
    expect(migration.match(/CREATE TABLE "\w+"/g)).toEqual(['CREATE TABLE "site_test_notes"']);
  });

  it('do nothing when the site has none', async () => {
    expect(await applySiteMigrations(db, path.join(dir, 'none'), LIST)).toBe(false);
  });

  it('run once, and leave OpenSignup’s own list alone', async () => {
    const ours = await count('drizzle.__drizzle_migrations');

    expect(await applySiteMigrations(db, folder, LIST)).toBe(true);
    await db.insert(siteTestNotes).values({ id: 'kept' });
    expect(await applySiteMigrations(db, folder, LIST)).toBe(true);

    expect(await db.select().from(siteTestNotes)).toEqual([{ id: 'kept', commitmentId: null }]);
    expect(await count(`drizzle.${LIST}`)).toBe(1);
    expect(await count('drizzle.__drizzle_migrations')).toBe(ours);
  });

  it('can refer to OpenSignup’s tables', async () => {
    await expect(
      db.insert(siteTestNotes).values({ id: 'orphan', commitmentId: 'com_none' }),
    ).rejects.toMatchObject({ cause: { code: '23503' } }); // foreign_key_violation
  });
});
