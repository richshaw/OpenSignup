/**
 * Inspector / kicker for the email when nobody has signed up, for local
 * development, like `pnpm ended:due`. Prints the signups whose one email to
 * their organizer is due now, and can queue them at once so a running worker
 * sends them within seconds.
 *
 * Usage:
 *   pnpm unseen:due            # list what is due, send nothing
 *   pnpm unseen:due --dispatch # also queue them (needs `pnpm worker`)
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

import { getDb } from '@/db/client';
import { dispatchUnseenEmails, selectDueUnseenEmails } from '@/jobs/unseen-emails';
import { organizerEmailOn } from '@/lib/env';
import { UNSEEN_EMAIL_DELAY_HOURS, UNSEEN_EMAIL_MAX_AGE_HOURS } from '@/lib/unseen-email';

async function main(): Promise<void> {
  const shouldDispatch = process.argv.includes('--dispatch');
  const due = await selectDueUnseenEmails(getDb());
  if (!organizerEmailOn('unseen')) {
    console.log(
      'Unseen emails are off: ORGANIZER_EMAILS does not name unseen, so the worker\n' +
        'queues and sends none of the signups below.\n',
    );
  }

  if (due.length === 0) {
    console.log('No unseen emails are due right now.');
    console.log(
      `A signup's email is due when it first opened between ${UNSEEN_EMAIL_DELAY_HOURS} and\n` +
        `${UNSEEN_EMAIL_MAX_AGE_HOURS} hours ago, it is open, not deleted and not past its closing\n` +
        'time, a slot can still be taken, nobody ever signed up, no visit by anyone\n' +
        'but its organizers was counted, its organizer can still edit it and has not\n' +
        'turned organizer emails off, and no signup.unseen_email_sent (or\n' +
        'signup.unseen_email_refused) was recorded for it. To try one, move its\n' +
        'opening back in time:\n' +
        "  UPDATE signups SET opens_at = now() - interval '49 hours' WHERE id = '<sig_…>';",
    );
  } else {
    console.log(`${due.length} unseen email(s) due:\n`);
    for (const r of due) console.log(`  ${r.signupId}`);
    console.log('');
  }

  if (shouldDispatch) {
    const { enqueued } = await dispatchUnseenEmails();
    console.log(`Enqueued ${enqueued} job(s) on unseen-emails.send.`);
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
