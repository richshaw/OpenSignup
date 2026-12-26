import { getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from './schema';
import * as siteSchema from './site-schema';

function tableNames(module: object): string[] {
  return Object.values(module)
    .filter((value): value is PgTable => is(value, PgTable))
    .map((table) => getTableName(table));
}

describe('table names', () => {
  it('leave site_ to a site’s own tables', () => {
    const ours = tableNames(schema);
    expect(ours).toContain('commitments');
    expect(ours.filter((name) => name.startsWith('site_'))).toEqual([]);
  });

  // None here. In a site's copy this fails for a table that needs the prefix,
  // and for one of OpenSignup's exported from there, which would be created
  // a second time.
  it('start with site_ in a site’s own schema', () => {
    expect(tableNames(siteSchema).filter((name) => !name.startsWith('site_'))).toEqual([]);
  });
});
