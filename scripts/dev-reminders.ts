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
 *   pnpm reminders:due com_…      # why that commitment's reminder isn't due
 *
 * The reasons it prints are the names of the rules in `reminderDueRules`, read
 * from the rules themselves, so they can't drift from what the scan decides.
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

import { getDb } from '@/db/client';
import { dispatchReminders, reminderDueRules, selectDueReminders } from '@/jobs/reminders';
import { skipReasons } from '@/jobs/notify-rules';

async function explain(commitmentId: string): Promise<void> {
  const reasons = await skipReasons(getDb(), commitmentId, reminderDueRules);
  if (reasons === null) {
    console.log(`No commitment ${commitmentId}.`);
  } else if (reasons.length === 0) {
    console.log(`${commitmentId}: its reminder is due now.`);
  } else {
    console.log(`${commitmentId}: its reminder isn't due, because of:`);
    for (const reason of reasons) console.log(`  ${reason}`);
  }
}

async function main(): Promise<void> {
  const commitmentId = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
  if (commitmentId) return explain(commitmentId);

  const shouldDispatch = process.argv.includes('--dispatch');
  const due = await selectDueReminders(getDb());

  if (due.length === 0) {
    console.log('No reminders are due right now.');
    console.log("A reminder isn't due while any of these holds:");
    for (const rule of Object.keys(reminderDueRules)) console.log(`  ${rule}`);
    console.log('Run `pnpm reminders:due <commitment id>` to see which hold for one.');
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
