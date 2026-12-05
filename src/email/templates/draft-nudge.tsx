import { Link, Text } from '@react-email/components';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { draftNudgeSubject } from '../subjects';
import { EmailButton, EmailHeading, EmailIntro, EmailLayout, strong } from './layout';

export interface DraftNudgeEmailProps {
  /**
   * The email's language: the organizer's own, as their screens are
   * (`localeOfOrganizer` of the language stored on their account).
   */
  locale: CatalogLocale;
  signupTitle: string;
  /** The draft's Build tab, where it is finished and published. */
  buildUrl: string;
  /** The confirm page that turns this email off, for every draft of the organizer's. */
  unsubscribeUrl: string;
}

/**
 * The one email an organizer gets about a draft they haven't published, a few
 * hours after creating it (src/jobs/draft-nudges.ts). Its subject is
 * `draftNudgeSubject` in ../subjects.ts, which is its preview text too.
 */
export function DraftNudgeEmail({
  locale,
  signupTitle,
  buildUrl,
  unsubscribeUrl,
}: DraftNudgeEmailProps) {
  const t = getServerTranslator(locale, 'organizer.draftEmail');
  return (
    <EmailLayout locale={locale} preview={draftNudgeSubject(t, signupTitle)}>
      <EmailHeading>{t('heading')}</EmailHeading>
      <EmailIntro>{t.rich('intro', { title: signupTitle, b: strong })}</EmailIntro>
      <EmailButton href={buildUrl}>{t('finish')}</EmailButton>
      <Text className="mt-6 text-xs text-[#8a93a4]">{t('why')}</Text>
      {/*
        The link alone in its paragraph, so nothing follows it: react-email
        renders a <Link> in plaintext as the label then the bare URL, and words
        after it would land against the URL (see UnsubscribeFooter).
      */}
      <Text className="mt-4 text-xs text-[#8a93a4]">
        <Link href={unsubscribeUrl} className="text-[#8a93a4] underline">
          {t('stop')}
        </Link>
      </Text>
    </EmailLayout>
  );
}
