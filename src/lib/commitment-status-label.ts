import type { CommitmentStatus } from '@/db/schema/commitments';
import type { Translator } from '@/i18n/translator';
import type { CommitmentEnding } from '@/services/commitments';

/**
 * Each status an organizer can read for a sign-up (`shownCommitmentStatus`),
 * by a literal key, so the catalog check sees every one of them in use.
 * English is the stored word itself ("confirmed", "no_show"), but for
 * `tentative`, which reads "held", the word every screen uses for it.
 */
const STATUS_KEY = {
  confirmed: 'status.confirmed',
  tentative: 'status.tentative',
  waitlist: 'status.waitlist',
  cancelled: 'status.cancelled',
  no_show: 'status.noShow',
  removed: 'status.removed',
  moved: 'status.moved',
  released: 'status.released',
} as const satisfies Record<CommitmentStatus | CommitmentEnding, string>;

/**
 * A sign-up's status as the Responses tab's pill and its CSV say it, in the
 * translator's language.
 */
export function commitmentStatusLabel(
  status: CommitmentStatus | CommitmentEnding,
  t: Translator<'organizer.responses'>,
): string {
  return t(STATUS_KEY[status]);
}
