import { Link, Text } from '@react-email/components';
import { Fragment, type ReactNode } from 'react';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { UNSEEN_EMAIL_DELAY_HOURS } from '@/lib/unseen-email';
import { unseenEmailSubject } from '../subjects';
import { EmailButton, EmailHeading, EmailIntro, EmailLayout, strong } from './layout';

export interface SignupUnseenEmailProps {
  /**
   * The email's language: the organizer's own, as their screens are
   * (`localeOfOrganizer` of the language stored on their account).
   */
  locale: CatalogLocale;
  signupTitle: string;
  /**
   * The language the signup's own words are in (`localeOfSignup`), which
   * marks its title and the message: an organizer can write a signup in a
   * language their screens aren't in.
   */
  signupLocale: CatalogLocale;
  /** The signup's public link (`publicSignupUrl`), as it is, to be pasted to people. */
  publicUrl: string;
  /**
   * The message the share panel offers to send with the link (`shareMessage`),
   * in the signup's language, its lines apart.
   */
  message: string;
  /** The signup's sheet to print (`printSheetUrl`). */
  printUrl: string;
  /** The signup's Build tab, whose header has Share. */
  buildUrl: string;
  /**
   * The confirm page that turns this email off, and the organizer's other
   * emails about their signups with it: one switch for all.
   */
  unsubscribeUrl: string;
}

/** A link printed as its own address, alone in its paragraph, so it can be copied. */
function BareLink({ href }: { href: string }) {
  return (
    <Text className="mt-2 break-all text-[#0b1220]">
      <Link href={href} className="text-[#1f6feb] underline">
        {href}
      </Link>
    </Text>
  );
}

/**
 * The one email an organizer gets when nobody has signed up for their signup
 * two days after they published it (src/jobs/unseen-emails.ts): its link, the
 * message the share panel offers to send with it, and its sheet to print. It
 * says nobody has signed up, the Responses tab's words, and never that nobody
 * opened it, which a visit that went uncounted would make untrue. Its subject
 * is `unseenEmailSubject` in ../subjects.ts, which is its preview text too.
 */
export function SignupUnseenEmail({
  locale,
  signupTitle,
  signupLocale,
  publicUrl,
  message,
  printUrl,
  buildUrl,
  unsubscribeUrl,
}: SignupUnseenEmailProps) {
  const t = getServerTranslator(locale, 'organizer.unseenEmail');
  // The header button's own name, in the organizer's language.
  const share = getServerTranslator(locale, 'organizer.share')('button');
  // The title in bold, marked with its own language.
  const title = (chunks: ReactNode) => <strong lang={signupLocale}>{chunks}</strong>;
  return (
    <EmailLayout locale={locale} preview={unseenEmailSubject(t, signupTitle)}>
      <EmailHeading>{t('heading')}</EmailHeading>
      <EmailIntro>{t.rich('intro', { title: signupTitle, b: title })}</EmailIntro>
      <BareLink href={publicUrl} />
      <Text className="mt-6 text-[#5b6474]">{t('messageLead')}</Text>
      {/* The message as the share panel offers it, line for line, in a block
        to copy, marked with the signup's language. */}
      <Text
        lang={signupLocale}
        className="mt-2 rounded-lg border border-solid border-[#e3e7ee] bg-[#f6f8fb] px-4 py-3 text-[#0b1220]"
      >
        {message.split('\n').map((line, i) => (
          <Fragment key={i}>
            {i > 0 ? <br /> : null}
            {line}
          </Fragment>
        ))}
      </Text>
      <Text className="mt-6 text-[#5b6474]">{t('printLead')}</Text>
      <BareLink href={printUrl} />
      <EmailButton href={buildUrl}>{t('open')}</EmailButton>
      <Text className="mt-2 text-[#5b6474]">{t.rich('share', { share, b: strong })}</Text>
      <Text className="mt-6 text-xs text-[#8a93a4]">
        {t('why', { days: UNSEEN_EMAIL_DELAY_HOURS / 24 })}
      </Text>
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
