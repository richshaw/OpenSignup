import { subjectOf } from '../subjects';
import { getServerTranslator } from '@/i18n/server';
import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import { type ParticipantEmailProps, strong } from './layout';
import { ParticipantEmailBody } from './participant-body';

/** What the confirmation email to a participant knows about their commitment. */
export interface CommitmentConfirmationEmailProps extends ParticipantEmailProps {
  /**
   * True when this signup will also send a reminder the day before the slot.
   * Decide it with `willSendReminder` so the receipt never promises a reminder
   * the dispatcher will not send.
   */
  promisesReminder?: boolean;
}

export function CommitmentConfirmationEmail({
  locale,
  participantName,
  signupTitle,
  manageUrl,
  slotDetails,
  slotSummary,
  notes,
  quantity,
  promisesReminder,
}: CommitmentConfirmationEmailProps) {
  const t = getServerTranslator(locale, 'email.confirmation');
  return (
    <ParticipantEmailBody
      locale={locale}
      slotDetails={slotDetails}
      notes={notes}
      quantity={quantity}
      manageUrl={manageUrl}
      preview={subjectOf.confirmation({ locale, signupTitle, slotSummary })}
      heading={t('heading')}
      intro={t.rich('intro', { name: participantName, title: signupTitle, b: strong })}
      keep={t('keep', {
        reminder: promisesReminder ? 'yes' : 'no',
        // When the reminder goes out, as the message words it: "the day
        // before" for 24 hours.
        hours: REMINDER_LEAD_HOURS,
      })}
    />
  );
}
