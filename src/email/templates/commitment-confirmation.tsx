import { Text } from '@react-email/components';
import { subjectOf } from '../subjects';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import type { SlotDetail } from '@/lib/slot-label';
import { REMINDER_SETTLE_HOURS } from '@/lib/reminder-eligibility';
import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import { EmailHeading, EmailIntro, EmailLayout, ManageButton, NotesText, strong } from './layout';
import { SlotDetailsText } from './slot-details';

export interface CommitmentConfirmationEmailProps {
  /** The email's language: its signup's (`localeOfSignup`). */
  locale: CatalogLocale;
  participantName: string;
  signupTitle: string;
  /** The participant's own token-bearing link to view, change, or cancel. */
  manageUrl: string;
  /** Every field value for the slot, from `slotDetails()`. */
  slotDetails: readonly SlotDetail[];
  /** The same values on one line, from `summarizeSlotValues()`, for the preview text. */
  slotSummary: string;
  notes?: string | null;
  quantity?: number;
  /**
   * When this signup's reminder for the slot goes out: `'lead'` the day before
   * it, `'soon'` about an hour after signing up (a slot less than a day away),
   * or none. Decide it with `reminderTiming` so the receipt never promises a
   * reminder the dispatcher will not send, or at a time it won't.
   */
  reminder?: 'lead' | 'soon' | null;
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
  reminder,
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
          reminder: reminder ?? 'none',
          // When the reminder goes out, as the message words it: "the day
          // before" for 24 hours, or "in about an hour" after signing up.
          hours: REMINDER_LEAD_HOURS,
          settleHours: REMINDER_SETTLE_HOURS,
        })}
      </Text>
    </EmailLayout>
  );
}
