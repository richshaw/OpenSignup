import { Link, Text } from '@react-email/components';
import type { ReactNode } from 'react';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { endedEmailSubject } from '../subjects';
import { EmailButton, EmailHeading, EmailIntro, EmailLayout } from './layout';

export interface SignupEndedEmailProps {
  /**
   * The email's language: the organizer's own, as their screens are
   * (`localeOfOrganizer` of the language stored on their account).
   */
  locale: CatalogLocale;
  signupTitle: string;
  /**
   * The language the signup's own words are in (`localeOfSignup`), which
   * marks its title: an organizer can write a signup in a language their
   * screens aren't in.
   */
  signupLocale: CatalogLocale;
  /** Spots taken, all slots together, as the signup's header counts them. */
  taken: number;
  /** The Run it again card on the signup's Settings tab (`runAgainUrl`, `email`). */
  runAgainUrl: string;
  /**
   * The confirm page that turns this email off, and the one about unpublished
   * drafts with it: one switch for both.
   */
  unsubscribeUrl: string;
}

/**
 * The one email an organizer gets once their signup is over, the day after
 * its last slot (src/jobs/ended-emails.ts): how many spots were taken, and a
 * button to run it again. Its subject is `endedEmailSubject` in
 * ../subjects.ts, which is its preview text too. No names, notes or email
 * addresses: those stay on the Responses tab.
 */
export function SignupEndedEmail({
  locale,
  signupTitle,
  signupLocale,
  taken,
  runAgainUrl,
  unsubscribeUrl,
}: SignupEndedEmailProps) {
  const t = getServerTranslator(locale, 'organizer.endedEmail');
  // The title in bold, marked with its own language.
  const title = (chunks: ReactNode) => <strong lang={signupLocale}>{chunks}</strong>;
  return (
    <EmailLayout locale={locale} preview={endedEmailSubject(t, signupTitle, taken)}>
      <EmailHeading>{t('heading')}</EmailHeading>
      <EmailIntro>{t.rich('intro', { title: signupTitle, taken, b: title })}</EmailIntro>
      <Text className="mt-2 text-[#5b6474]">{t('copy')}</Text>
      <EmailButton href={runAgainUrl}>{t('runAgain')}</EmailButton>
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
