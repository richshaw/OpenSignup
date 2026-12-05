/**
 * Inspector / kicker for the email after a signup is over, for local
 * development, like `pnpm drafts:due`. Prints the signups whose one email to
 * their organizer is due now, and can queue them at once so a running worker
 * sends them within seconds.
 *
 * Usage:
 *   pnpm ended:due            # list what is due, send nothing
 *   pnpm ended:due --dispatch # also queue them (needs `pnpm worker`)
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

import { getDb } from '@/db/client';
import { dispatchEndedEmails, selectDueEndedEmails } from '@/jobs/ended-emails';
import { ENDED_EMAIL_MAX_AGE_HOURS } from '@/lib/ended-email';
import { organizerEmailOn } from '@/lib/env';
import { OVER_HOURS_AFTER_LAST_SLOT } from '@/lib/run-again';

async function main(): Promise<void> {
  const shouldDispatch = process.argv.includes('--dispatch');
  const due = await selectDueEndedEmails(getDb());
  if (!organizerEmailOn('ended')) {
    console.log(
      'Ended emails are off: ORGANIZER_EMAILS does not name ended, so the worker\n' +
        'queues and sends none of the signups below.\n',
    );
  }

  if (due.length === 0) {
    console.log('No ended emails are due right now.');
    console.log(
      `A signup's email is due when every slot has a date and the last was between\n` +
        `${OVER_HOURS_AFTER_LAST_SLOT} and ${ENDED_EMAIL_MAX_AGE_HOURS} hours ago, it is open or closed and not\n` +
        'deleted, a spot is taken, it has not been copied, its organizer can still\n' +
        'edit it and has not turned organizer emails off, and no\n' +
        'signup.ended_email_sent (or signup.ended_email_refused) was recorded for it.\n' +
        'To try one, move its slots back in time:\n' +
        "  UPDATE slots SET slot_at = now() - interval '25 hours' WHERE signup_id = '<sig_…>';",
    );
  } else {
    console.log(`${due.length} ended email(s) due:\n`);
    for (const r of due) console.log(`  ${r.signupId}`);
    console.log('');
  }

  if (shouldDispatch) {
    const { enqueued } = await dispatchEndedEmails();
    console.log(`Enqueued ${enqueued} job(s) on ended-emails.send.`);
    console.log('Run `pnpm worker` in another terminal to see them sent.');
  } else if (due.length > 0) {
    console.log('Re-run with --dispatch to enqueue these now.');
  }
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
