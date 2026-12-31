/**
 * Post-mutation email side effects.
 *
 * Kept out of `src/services/*` because services are pure(-ish) `(db, actor,
 * input) => Result` functions that run inside DB tests, and out of route
 * handlers because those stay thin. Call these from `after()` so a slow or
 * failing mail server never delays or fails the participant's request.
 *
 * Every function here swallows its own errors: a confirmation email is a
 * courtesy, and losing one must never look like a failed sign-up.
 */
import type { Db } from '@/db/client';
import { allOf, sendableRules, skipReasons } from '@/jobs/notify-rules';
import { alreadyRecorded } from '@/lib/activity';
import { log } from '@/lib/log';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import { willSendReminder } from '@/lib/reminder-eligibility';
import { normalizeEmail } from '@/schemas/common';
import { sendsReminders } from '@/schemas/signups';
import {
  commitmentEmailProps,
  loadCommitmentRow,
  recordCommitmentEmail,
  type CommitmentRow,
} from './commitment-row';
import { sendCommitmentConfirmation } from './send';
import type { CommitmentConfirmationEmailProps } from './templates/commitment-confirmation';

/**
 * The confirmation `notifyCommitmentCreated` sends for `row`: in the signup's
 * language (`localeOfSignup`), with every field of its slot, and the link that
 * changes or cancels it. A function of its own so an e2e spec can read the
 * email the app sends for a sign-up it made in the browser.
 */
export async function confirmationFor(
  db: Db,
  row: CommitmentRow,
  editToken: string,
): Promise<CommitmentConfirmationEmailProps> {
  // Only promise a reminder the dispatcher would actually send. The gate is
  // the dispatcher's own rule (src/lib/reminder-eligibility.ts), not a
  // paraphrase of it: reminders on and a slot date are not enough, because a
  // sign-up final less than REMINDER_CUTOFF_HOURS before its slot never gets one.
  const promisesReminder = willSendReminder({
    sendReminders: sendsReminders(row.signup.settings),
    slotAt: row.slot.slotAt,
    finalAt: row.finalAt,
    remindersOptedOutAt: row.participant.remindersOptedOutAt,
  });

  return { ...(await commitmentEmailProps(db, row, editToken)), promisesReminder };
}

/**
 * Emails a participant the receipt for a commitment they just made, including
 * the token-bearing link they need to change or cancel it later.
 *
 * Unlike reminders this is transactional — it acknowledges an action the
 * participant took seconds ago — so it is not gated on the signup's reminder
 * settings.
 *
 * `meterRecipient` charges the recipient's address against the same
 * per-address limit signing up uses. Signing up charges it before the commit,
 * from the address in the request; a move has no address in its request, so
 * the move route asks for it here, where the address is known. Over the limit,
 * the email is skipped and the move stands. If the limit can't be checked at
 * all, the email is skipped too, like any other failure here.
 */
export async function notifyCommitmentCreated(
  db: Db,
  commitmentId: string,
  editToken: string,
  opts: { meterRecipient?: boolean } = {},
): Promise<void> {
  try {
    // Not deleted, not cancelled or still held, and with an address: the
    // rules any email about a commitment follows (`sendableRules`). This runs
    // after the response, so a delete or a cancel can land before it, and a
    // hold lasts until its site confirms it (src/services/held-commitments.ts).
    // One landing after this read is not caught. A sign-up without an email
    // has its edit link from the response that made it, a sign-up or a move,
    // and in the returning-participant cookie.
    const row = await loadCommitmentRow(db, commitmentId, allOf(sendableRules));
    if (!row) {
      const reasons = await skipReasons(db, commitmentId, sendableRules);
      if (reasons === null) {
        log.warn({ commitmentId }, 'commitment not found for confirmation email');
      } else {
        log.info({ commitmentId, reasons }, 'no confirmation email');
      }
      return;
    }
    // The rules require an email, so this only narrows the type.
    const to = row.participant.email;
    if (to === null) return;

    // Belt and braces, not the primary defence. This is a read-then-write with
    // no lock, so it would not survive two concurrent calls for the same
    // commitment — but there is no path that produces them. This runs once per
    // successful POST (from `after()`), each successful POST inserts exactly
    // one commitment with a fresh UUIDv7 id, a racing duplicate commit by
    // the same participant is rejected as `conflict` under the slot's
    // SELECT ... FOR UPDATE (src/services/commitments.ts), and a retry with
    // the same idempotency key gets the first commitment back and is not
    // sent from (`repeated`, in the POST route). A site that confirms a held
    // sign-up calls this too, and is told to call it once
    // (src/site/README.md). The check earns its place only against a caller
    // that retries; if one of ours is ever added, the claim has to move before
    // the send, not after it — an atomic guard here would still leave the
    // email already sent.
    if (await alreadyRecorded(db, 'commitment.confirmation_sent', row.signup.id, commitmentId)) {
      return;
    }

    if (opts.meterRecipient) {
      if ((await chargeRateLimit(db, RateLimits.commitmentPerEmail, normalizeEmail(to))) !== null) {
        log.info({ commitmentId }, 'recipient over the per-address limit; no confirmation email');
        return;
      }
    }

    await sendCommitmentConfirmation(to, await confirmationFor(db, row, editToken));

    await recordCommitmentEmail(db, row, 'commitment.confirmation_sent', {
      actorId: row.participant.id,
      actorType: 'participant',
    });
  } catch (err) {
    // A missed confirmation is a courtesy lost, not a failed sign-up. The
    // commitment is already committed; the participant has their link on
    // screen and in the returning-participant cookie.
    log.error({ err, commitmentId }, 'confirmation email failed');
  }
}
