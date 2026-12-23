import { Text } from '@react-email/components';
import type { ReactNode } from 'react';
import {
  EmailHeading,
  EmailIntro,
  EmailLayout,
  ManageButton,
  NotesText,
  type ParticipantEmailProps,
  UnsubscribeFooter,
} from './layout';
import { SlotDetailsText } from './slot-details';

/** What the worker's emails to the people holding a slot know about it. */
export interface SlotHolderEmailProps extends ParticipantEmailProps {
  /** Per-signup opt-out link. It silences reminders and slot-change emails. */
  unsubscribeUrl: string;
}

/**
 * The body every participant email shares (the confirmation, the reminder and
 * the slot-change email), so they can't drift apart: each picks its own words
 * and subject, and this lays them out. `unsubscribe` is the opt-out link and
 * its label, which `UnsubscribeFooter` puts last; the confirmation has none.
 */
export function ParticipantEmailBody({
  locale,
  slotDetails,
  notes,
  quantity,
  manageUrl,
  preview,
  heading,
  intro,
  keep,
  unsubscribe,
}: Pick<ParticipantEmailProps, 'locale' | 'slotDetails' | 'notes' | 'quantity' | 'manageUrl'> & {
  preview: string;
  heading: ReactNode;
  intro: ReactNode;
  keep: ReactNode;
  unsubscribe?: { href: string; label: ReactNode };
}) {
  return (
    <EmailLayout locale={locale} preview={preview}>
      <EmailHeading>{heading}</EmailHeading>
      <EmailIntro>{intro}</EmailIntro>
      <SlotDetailsText locale={locale} details={slotDetails} spots={quantity} />
      <NotesText locale={locale} notes={notes} />
      <ManageButton locale={locale} href={manageUrl} />
      <Text className="mt-6 text-[12px] leading-[16px] text-[#8a93a4]">{keep}</Text>
      {unsubscribe && (
        <UnsubscribeFooter locale={locale} href={unsubscribe.href}>
          {unsubscribe.label}
        </UnsubscribeFooter>
      )}
    </EmailLayout>
  );
}
