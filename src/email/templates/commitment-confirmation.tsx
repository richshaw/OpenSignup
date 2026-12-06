import { Text } from '@react-email/components';
import { subjectOf } from '../subjects';
import { getServerTranslator } from '@/i18n/server';
import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import type { ParticipantEmailProps } from './layout';
import { EmailHeading, EmailIntro, EmailLayout, ManageButton, NotesText, strong } from './layout';
import { SlotDetailsText } from './slot-details';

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
    <EmailLayout
      locale={locale}
      preview={subjectOf.confirmation({ locale, signupTitle, slotSummary })}
    >
      <EmailHeading>{t('heading')}</EmailHeading>
      <EmailIntro>
        {t.rich('intro', { name: participantName, title: signupTitle, b: strong })}
      </EmailIntro>
      <SlotDetailsText locale={locale} details={slotDetails} spots={quantity} />
      <NotesText locale={locale} notes={notes} />
      <ManageButton locale={locale} href={manageUrl} />
      <Text className="mt-6 text-xs text-[#8a93a4]">
        {t('keep', {
          reminder: promisesReminder ? 'yes' : 'no',
          // When the reminder goes out, as the message words it: "the day
          // before" for 24 hours.
          hours: REMINDER_LEAD_HOURS,
        })}
      </Text>
    </EmailLayout>
  );
}
