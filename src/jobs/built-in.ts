import { dispatchDraftNudges, sendDraftNudgeJob } from './draft-nudges';
import { dispatchEndedEmails, sendEndedEmailJob } from './ended-emails';
import { dispatchUnseenEmails, sendUnseenEmailJob } from './unseen-emails';
import type {
  DraftNudgeSendPayload,
  EndedEmailSendPayload,
  ReminderSendPayload,
  SlotChangeSendPayload,
  UnseenEmailSendPayload,
} from './queue';
import { QUEUES, REMINDER_DISPATCH_CRON } from './queue-names';
import type { JobDefinition } from './registry';
import { dispatchReminders, sendReminderJob } from './reminders';
import { dispatchSlotChanges, sendSlotChangeJob } from './slot-changes';
import { runHousekeeping } from './housekeeping';

/**
 * The worker's own jobs. A site adds its own in `src/jobs/extensions/`, never
 * here. A send that fails is retried by pg-boss: twice, at once, with no
 * backoff configured.
 */
export const BUILT_IN_JOBS: JobDefinition[] = [
  {
    name: QUEUES.reminderSend,
    run: (data: ReminderSendPayload) => sendReminderJob(data),
    failureMessage: 'reminder send failed',
    logFields: (data: ReminderSendPayload) => ({ commitmentId: data.commitmentId }),
  },
  // Dispatcher: poll every 10 minutes for reminders that have come due.
  {
    name: QUEUES.reminderDispatch,
    schedule: REMINDER_DISPATCH_CRON,
    run: () => dispatchReminders(),
    failureMessage: 'reminder dispatch failed',
  },
  {
    name: QUEUES.slotChangeSend,
    run: (data: SlotChangeSendPayload) => sendSlotChangeJob(data),
    failureMessage: 'slot-change email failed',
    logFields: (data: SlotChangeSendPayload) => ({ commitmentId: data.commitmentId }),
  },
  // Slot changes: every 2 minutes, so an email goes out between 10 and 12
  // minutes after the organizer's last move (SLOT_CHANGE_SETTLE_MINUTES).
  {
    name: QUEUES.slotChangeDispatch,
    schedule: '*/2 * * * *',
    run: () => dispatchSlotChanges(),
    failureMessage: 'slot-change dispatch failed',
  },
  {
    name: QUEUES.draftNudgeSend,
    run: (data: DraftNudgeSendPayload) => sendDraftNudgeJob(data),
    failureMessage: 'draft email failed',
    logFields: (data: DraftNudgeSendPayload) => ({ signupId: data.signupId }),
  },
  // The email about an unpublished draft: every 10 minutes, so it goes out
  // within 10 minutes of DRAFT_NUDGE_DELAY_HOURS.
  {
    name: QUEUES.draftNudgeDispatch,
    schedule: '*/10 * * * *',
    run: () => dispatchDraftNudges(),
    failureMessage: 'draft email dispatch failed',
  },
  {
    name: QUEUES.endedEmailSend,
    run: (data: EndedEmailSendPayload) => sendEndedEmailJob(data),
    failureMessage: 'ended email failed',
    logFields: (data: EndedEmailSendPayload) => ({ signupId: data.signupId }),
  },
  // The email once a signup is over: hourly, so it goes out within the hour
  // of OVER_HOURS_AFTER_LAST_SLOT. No hour of its own: nothing stores an
  // organizer's time zone, so any fixed hour is the middle of the night
  // somewhere.
  {
    name: QUEUES.endedEmailDispatch,
    schedule: '41 * * * *',
    run: () => dispatchEndedEmails(),
    failureMessage: 'ended email dispatch failed',
  },
  {
    name: QUEUES.unseenEmailSend,
    run: (data: UnseenEmailSendPayload) => sendUnseenEmailJob(data),
    failureMessage: 'unseen email failed',
    logFields: (data: UnseenEmailSendPayload) => ({ signupId: data.signupId }),
  },
  // The email when nobody has signed up two days after publishing: hourly, so
  // it goes out within the hour of UNSEEN_EMAIL_DELAY_HOURS, near the hour of
  // day the organizer published, with no time zone to guess.
  {
    name: QUEUES.unseenEmailDispatch,
    schedule: '29 * * * *',
    run: () => dispatchUnseenEmails(),
    failureMessage: 'unseen email dispatch failed',
  },
  // Housekeeping: hourly. Reads already ignore expired rows, so a missed run
  // costs disk, never correctness.
  {
    name: QUEUES.housekeeping,
    schedule: '17 * * * *',
    run: () => runHousekeeping(),
    failureMessage: 'housekeeping failed',
  },
];
