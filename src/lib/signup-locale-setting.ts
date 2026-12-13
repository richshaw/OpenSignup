import { sql } from 'drizzle-orm';
import { signups } from '@/db/schema/signups';

/**
 * A signup's `settings.locale` as stored, or null when it has none, for a
 * query that needs the signup's language but none of its other settings.
 * Read it with `localeOfSignup` (`@/i18n/locale`) for the language to show.
 */
export const storedSignupLocale = sql<string | null>`${signups.settings}->>'locale'`;
