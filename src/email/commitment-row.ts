/**
 * What the confirmation email (`notify.ts`) and the worker's reminder and
 * slot-change jobs (`src/jobs/reminders.ts`, `src/jobs/slot-changes.ts`) read
 * about a commitment before emailing its participant, the props those emails
 * share, and the activity row that records one went out.
 */
import { and, eq, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { commitments } from '@/db/schema/commitments';
import { participants } from '@/db/schema/participants';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import type { CatalogLocale } from '@/i18n/config';
import { localeOfSignup } from '@/i18n/locale';
import { commitmentFinalAt, joinCommitmentTables } from '@/jobs/notify-rules';
import { recordActivity, type ActivityActor } from '@/lib/activity';
import { commitmentName } from '@/lib/commitment-name';
import { commitmentEditUrl } from '@/lib/links';
import { slotDetails, type SlotDetail } from '@/lib/slot-label';
import { summarizeSlotValues } from '@/lib/slot-summary';
import { listFieldsForSignup } from '@/services/slot-fields';

/**
 * The commitment with its slot, signup and participant, the name it was made
 * under (`commitmentName`) and when it became final (`commitmentFinalAt`), or
 * undefined when there is no such commitment or it fails `where`, a condition
 * over those four tables.
 */
export async function loadCommitmentRow(db: Db, commitmentId: string, where?: SQL) {
  const [row] = await joinCommitmentTables(
    db
      .select({
        commitment: commitments,
        slot: slots,
        signup: signups,
        participant: participants,
        name: commitmentName,
        finalAt: commitmentFinalAt,
      })
      .from(commitments)
      .$dynamic(),
  )
    .where(and(eq(commitments.id, commitmentId), where))
    .limit(1);
  return row;
}

/**
 * A commitment as `loadCommitmentRow` reads it, with its slot, signup and
 * participant, the name it was made under and when it became final.
 */
export type CommitmentRow = NonNullable<Awaited<ReturnType<typeof loadCommitmentRow>>>;

/**
 * The props every email to a participant about their commitment shares, in
 * its signup's language (`localeOfSignup`): who it's for, the signup, every
 * field of the slot, what they wrote and how many spots they took, and the
 * link that changes or cancels it.
 */
export async function commitmentEmailProps(db: Db, row: CommitmentRow, editToken: string) {
  const locale = localeOfSignup(row.signup.settings.locale);
  return {
    locale,
    participantName: row.name,
    signupTitle: row.signup.title,
    manageUrl: commitmentEditUrl(row.signup.slug, row.commitment.id, editToken),
    ...(await slotText(db, row.signup, row.slot.values, locale)),
    notes: row.commitment.notes,
    quantity: row.commitment.quantity,
  };
}

/** The events that record an email to a participant about their commitment. */
type CommitmentEmailEvent =
  | 'commitment.confirmation_sent'
  | 'reminder.sent'
  | 'reminder.refused'
  | 'slot.change_sent'
  | 'slot.change_refused';

/**
 * The payload of a `CommitmentEmailEvent` row. `toldDifferentTime`,
 * `alreadyRecorded` and the activity indexes in src/db/concurrent-indexes.ts
 * read `commitmentId` and `slotAt` from it by name, so every such row is
 * written by `recordCommitmentEmail`, with this shape.
 */
type CommitmentEmailPayload = {
  commitmentId: string;
  participantId: string;
  channel: 'email';
  /** The slot time the email named. The confirmation names none. */
  slotAt?: string;
};

/**
 * Records that the email `eventType` names went out to `row`'s participant
 * (or was refused for good), as `actor`: the participant for the
 * confirmation of a sign-up they just made, the system for the worker's
 * emails, which also give the `slotAt` they named.
 */
export async function recordCommitmentEmail(
  db: Db,
  row: CommitmentRow,
  eventType: CommitmentEmailEvent,
  actor: ActivityActor,
  slotAt?: Date,
): Promise<void> {
  const payload: CommitmentEmailPayload = {
    commitmentId: row.commitment.id,
    participantId: row.participant.id,
    channel: 'email',
    ...(slotAt ? { slotAt: slotAt.toISOString() } : {}),
  };
  await recordActivity(db, {
    signupId: row.signup.id,
    workspaceId: row.signup.workspaceId,
    actor,
    eventType,
    payload,
  });
}

/**
 * Every field the organizer defined, rendered the way the participant page
 * renders it in `locale`, so the email agrees with the page: as `Label: value`
 * lines, and on one line for the subject and preview. `slots.ref` is a slug and
 * never appears here.
 */
async function slotText(
  db: Db,
  signup: { id: string; workspaceId: string | null },
  values: unknown,
  locale: CatalogLocale,
): Promise<{ slotDetails: SlotDetail[]; slotSummary: string }> {
  const fields = await listFieldsForSignup(db, signup);
  const slotValues = (values as Record<string, unknown>) ?? {};
  return {
    slotDetails: slotDetails(fields, slotValues, locale),
    slotSummary: summarizeSlotValues(fields, slotValues, locale),
  };
}
