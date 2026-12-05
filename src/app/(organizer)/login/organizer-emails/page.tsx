import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SignupStateMessage } from '@/app/s/[slug]/state-message';
import { UnsubscribeCard } from '@/components/unsubscribe-card';
import { getDb } from '@/db/client';
import { getServerTranslator } from '@/i18n/server';
import { localeOfOrganizer, signInLocale } from '@/i18n/locale';
import { DRAFT_NUDGE_DELAY_HOURS } from '@/lib/draft-nudge';
import { UNSEEN_EMAIL_DELAY_HOURS } from '@/lib/unseen-email';
import { previewOrganizerEmailOptOut } from '@/services/organizer-email-optout';

/**
 * The tab's title, in the language of the root layout around it
 * (`signInLocale`): working out the organizer's would cost a second read of
 * their row.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = getServerTranslator(signInLocale(), 'organizer.emailOptOut');
  return { title: t('title'), robots: { index: false, follow: false } };
}

type PageProps = {
  searchParams: Promise<{ o?: string; token?: string; done?: 'on' | 'off'; error?: string }>;
};

/** Where the opt-out form posts, as one-click unsubscribe does. */
const OPT_OUT_ROUTE = '/api/public/organizer-email-optout';

/**
 * Where the link in an email to an organizer about their signups lands (the
 * email about an unpublished draft, the one when nobody has signed up, and the
 * one after a signup is over), which
 * turns all of those emails off or back on: it asks first, and the form POSTs
 * to the opt-out route, so a link scanner opening the URL turns nothing off.
 * No sign-in: the token in the link stands in for it, as on a participant's
 * reminder unsubscribe page, whose shape this follows, and the outcome shown
 * is read from the organizer's row, never from `done` alone.
 *
 * Under `/login`'s root layout, the one for pages nobody need be signed in
 * on: it reads no session, and its `<html lang>` is the site's default. The
 * card is in the organizer's own language, read from the row the token
 * opened, as the email was, and marked with it.
 */
export default async function OrganizerEmailUnsubscribePage({ searchParams }: PageProps) {
  const { o: organizerId, token, done, error } = await searchParams;

  if (!organizerId || !token) {
    const locale = signInLocale();
    const t = getServerTranslator(locale, 'organizer.emailOptOut');
    return (
      <SignupStateMessage
        locale={locale}
        title={t('incomplete.title')}
        body={t('incomplete.body')}
      />
    );
  }

  const result = await previewOrganizerEmailOptOut(getDb(), organizerId, token);
  if (!result.ok) {
    const locale = signInLocale();
    const t = getServerTranslator(locale, 'organizer.emailOptOut');
    return (
      <SignupStateMessage locale={locale} title={t('invalid.title')} body={t('invalid.body')} />
    );
  }
  const target = result.value;
  const locale = localeOfOrganizer({ locale: target.locale });
  const t = getServerTranslator(locale, 'organizer.emailOptOut');
  const email = { email: target.email, b: strong };

  const credentials = (
    <>
      <input type="hidden" name="o" value={target.organizerId} />
      <input type="hidden" name="token" value={token} />
      {/* Marks a person's submit, as against a mail provider's one-click POST. */}
      <input type="hidden" name="page" value="1" />
    </>
  );

  if (target.optedOut) {
    return (
      <UnsubscribeCard
        locale={locale}
        title={done === 'off' ? t('turnedOff') : t('areOff')}
        error={error === 'on' ? t('turnOnFailed') : undefined}
      >
        <p className="text-sm text-ink-muted">{t.rich('offBody', email)}</p>
        <form action={OPT_OUT_ROUTE} method="post" className="flex items-center gap-3">
          {credentials}
          <input type="hidden" name="action" value="start" />
          <button type="submit" className="text-sm text-brand underline">
            {t('turnBackOn')}
          </button>
        </form>
        {/* A block, so the card's spacing keeps it clear of the button above. */}
        <a href="/app" className="block w-fit text-sm text-brand underline">
          {t('back')}
        </a>
      </UnsubscribeCard>
    );
  }

  if (done === 'on') {
    return (
      <UnsubscribeCard locale={locale} title={t('turnedOn.title')}>
        <p className="text-sm text-ink-muted">
          {t.rich('turnedOn.body', {
            ...email,
            hours: DRAFT_NUDGE_DELAY_HOURS,
            days: UNSEEN_EMAIL_DELAY_HOURS / 24,
          })}
        </p>
        <a href="/app" className="block w-fit text-sm text-brand underline">
          {t('back')}
        </a>
      </UnsubscribeCard>
    );
  }

  return (
    <UnsubscribeCard
      locale={locale}
      title={t('confirm.title')}
      error={error === 'off' ? t('turnOffFailed') : undefined}
    >
      <p className="text-sm text-ink-muted">{t.rich('confirm.body', email)}</p>
      {/* A POST, so a link scanner following the URL can't unsubscribe anyone. */}
      <form action={OPT_OUT_ROUTE} method="post" className="flex gap-3">
        {credentials}
        <button
          type="submit"
          className="rounded-lg bg-brand px-5 py-2 font-medium text-white transition hover:bg-brand-hover"
        >
          {t('stop')}
        </button>
        <a
          href="/app"
          className="rounded-lg border border-surface-sunk px-5 py-2 font-medium transition hover:bg-surface-sunk/40"
        >
          {t('keep')}
        </a>
      </form>
    </UnsubscribeCard>
  );
}

/** The address, in bold, as each sentence above names it. */
function strong(chunks: ReactNode) {
  return <strong>{chunks}</strong>;
}
