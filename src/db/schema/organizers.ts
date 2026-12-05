import { index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Organizers are the user table. Column names match Auth.js DefaultSchema
 * conventions (`name`, `emailVerified`, `image`) so the Drizzle adapter
 * can use this table directly. Our extra columns coexist without affecting
 * the adapter.
 */
export const organizers = pgTable(
  'organizers',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    email: text('email').notNull().unique(),
    emailVerified: timestamp('email_verified', { withTimezone: true, mode: 'date' }),
    image: text('image'),
    // signup-specific
    defaultWorkspaceId: text('default_workspace_id'),
    // The organizer's language, or null for none (#626): set when the account
    // is created (#627, `newOrganizerLocale`: the browser's top language if it
    // has shipped and isn't English, on an instance without DEFAULT_LOCALE),
    // and changed in account Settings, never worked out again. Read as stored,
    // never checked on the way out: `resolveLocale` decides which
    // language applies and passes over one that hasn't shipped, so a stored
    // value that stops shipping can't break sign-in.
    locale: text('locale'),
    // When the organizer turned off the emails the worker sends them about
    // their own signups (src/services/organizer-email-optout.ts), or null while
    // they're on. One switch for all of them, about any signup in any
    // workspace: the email about a draft they haven't published, the one when
    // nobody has signed up for one they published, and the one after a signup
    // is over, whose scans read it (`ownerHasEmailsOn` in
    // src/jobs/organizer-email.ts).
    organizerEmailsOptedOutAt: timestamp('organizer_emails_opted_out_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    emailIdx: index('organizers_email_idx').on(t.email),
  }),
);
