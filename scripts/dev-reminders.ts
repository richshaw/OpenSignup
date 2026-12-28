/**
 * Reminder inspector / kicker for local development.
 *
 * The dispatcher runs on a 10-minute cron inside `pnpm worker`, which makes
 * "did my reminder work?" a slow question to answer by hand. This prints the
 * commitments the dispatcher considers due right now, and can enqueue them
 * immediately so a running worker sends them within seconds.
 *
 * Usage:
 *   pnpm reminders:due            # list what is due, send nothing
 *   pnpm reminders:due --dispatch # also enqueue them (needs `pnpm worker`)
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

import { getDb } from '@/db/client';
import { dispatchReminders, selectDueReminders } from '@/jobs/reminders';
import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import { REMINDER_CUTOFF_HOURS } from '@/lib/reminder-eligibility';

async function main(): Promise<void> {
  const shouldDispatch = process.argv.includes('--dispatch');
  const due = await selectDueReminders(getDb());

  if (due.length === 0) {
    console.log('No reminders are due right now.');
    console.log(
      `A reminder is due when the slot is still ahead and within the next ${REMINDER_LEAD_HOURS}\n` +
        `hours, the participant gave an email, signed up more than ${REMINDER_CUTOFF_HOURS} hours\n` +
        'before the slot (or had a held sign-up confirmed by then) and has not\n' +
        'opted out, sendReminders is on for the\n' +
        'signup, and no reminder.sent was recorded for the commitment yet.',
    );
  } else {
    console.log(`${due.length} reminder(s) due:\n`);
    // The scan selects only the commitment id; look one up in `pnpm db:studio`
    // for its participant, signup and slot.
    for (const r of due) console.log(`  ${r.commitmentId}`);
    console.log('');
  }

  if (shouldDispatch) {
    const { enqueued } = await dispatchReminders();
    console.log(`Enqueued ${enqueued} job(s) on reminders.send.`);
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
