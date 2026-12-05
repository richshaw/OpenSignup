import { z } from 'zod';

/**
 * The emails the reminder worker sends an organizer about their own signups,
 * by the name `ORGANIZER_EMAILS` (src/lib/env.ts) gives each. An instance
 * sends every one unless that setting leaves it out, so a new email adds its
 * name here and checks `organizerEmailOn` in its dispatch and send jobs.
 *
 * - `draft`: the email about a draft they haven't published
 *   (src/jobs/draft-nudges.ts).
 * - `unseen`: the email when nobody has signed up two days after publishing
 *   (src/jobs/unseen-emails.ts).
 * - `ended`: the email after a signup people signed up for is over
 *   (src/jobs/ended-emails.ts).
 */
export const ORGANIZER_EMAIL_KINDS = ['draft', 'unseen', 'ended'] as const;

export type OrganizerEmailKind = (typeof ORGANIZER_EMAIL_KINDS)[number];

const NONE = 'none';

function isKind(value: string): value is OrganizerEmailKind {
  return (ORGANIZER_EMAIL_KINDS as readonly string[]).includes(value);
}

const usage = `Use ${NONE}, or one or more of ${ORGANIZER_EMAIL_KINDS.join(', ')}, separated by commas.`;

/**
 * `ORGANIZER_EMAILS` read as the organizer emails it turns on, in the order
 * of `ORGANIZER_EMAIL_KINDS`. Unset is every one (`parseEnv` strips a blank
 * value first, so that is unset too), and `none` is none. Otherwise it is a
 * comma-separated list of names, with spaces around them allowed; a name it
 * doesn't know, an empty entry, or `none` beside a name stops startup rather
 * than quietly sending, or not sending, an email nobody chose.
 */
export const organizerEmailsSetting = () =>
  z
    .string()
    .optional()
    .transform((raw, ctx): OrganizerEmailKind[] => {
      if (raw === undefined) return [...ORGANIZER_EMAIL_KINDS];
      const entries = [...new Set(raw.split(',').map((entry) => entry.trim()))];
      if (entries.length === 1 && entries[0] === NONE) return [];
      for (const entry of entries) {
        if (isKind(entry)) continue;
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            entry === ''
              ? `"${raw}" has an empty entry. ${usage}`
              : entry === NONE
                ? `${NONE} can't be listed with other emails. ${usage}`
                : `"${entry}" isn't an organizer email. ${usage}`,
        });
        return z.NEVER;
      }
      return ORGANIZER_EMAIL_KINDS.filter((kind) => entries.includes(kind));
    });
