import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { failedRuleNames } from './notify-rules';

const dialect = new PgDialect();

describe('failedRuleNames', () => {
  it('names each rule that does not hold, in the order the rules are listed', () => {
    const query = dialect.sqlToQuery(
      failedRuleNames({ 'first rule': sql`a = 1`, 'second rule': sql`b = 2` }),
    );
    expect(query.sql).toBe(
      'array_remove(ARRAY[' +
        'CASE WHEN coalesce(a = 1, false) THEN NULL ELSE $1::text END, ' +
        'CASE WHEN coalesce(b = 2, false) THEN NULL ELSE $2::text END' +
        '], NULL)',
    );
    expect(query.params).toEqual(['first rule', 'second rule']);
  });
});
