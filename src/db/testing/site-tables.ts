/**
 * Stands in for a site's own `site-schema.ts` in the test of site migrations:
 * a table that refers to one of OpenSignup's.
 */
import { pgTable, text } from 'drizzle-orm/pg-core';
import { commitments } from '../schema/commitments';

export const siteTestNotes = pgTable('site_test_notes', {
  id: text().primaryKey(),
  commitmentId: text().references(() => commitments.id, { onDelete: 'cascade' }),
});
