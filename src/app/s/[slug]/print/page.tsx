import type { Metadata } from 'next';
import { localeOfSignup } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
import { publicSignupUrl } from '@/lib/links';
import { loadPublicSignup } from '@/services/signups.cached';
import { signupNotShownPage } from '../not-shown';
import { toSignupViewProps } from '../public-signup';
import { signupLocaleForSlug } from '../signup-locale';
import { SignupStateMessage } from '../state-message';
import { PrintableSheet } from './printable-sheet';

type PageParams = { params: Promise<{ slug: string }> };

/**
 * The tab's title is the signup's, which the layout's template follows with
 * the site name, as browsers print it at the top of the page. Kept out of
 * search engines, as the signup's page is.
 */
export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const { slug } = await params;
  const result = await loadPublicSignup(slug);
  const robots = { index: false, follow: false } as const;
  if (!result.ok) {
    const t = getServerTranslator(await signupLocaleForSlug(slug), 'participant.signupPage');
    return { title: t('title'), robots };
  }
  return { title: result.value.title, robots };
}

/**
 * `/s/[slug]/print`: the signup's sheet to print (`PrintableSheet`), which
 * its organizer opens from the share panel. Only an open signup has one,
 * since its code says to sign up. Anything else gets the message the
 * signup's page gives in its place: a draft's or an archived signup's (or a
 * draft's note to its own organizer), the Closed banner's words once it has
 * closed, and the not-found page. It reads the signup through the same cached
 * load as the signup's page and its layout, so the layout's language costs no
 * statement.
 */
export default async function PrintSheetPage({ params }: PageParams) {
  const { slug } = await params;
  const result = await loadPublicSignup(slug);
  if (!result.ok) return signupNotShownPage(slug, result.error.received);
  const sig = result.value;
  const locale = localeOfSignup(sig.settings.locale);
  const view = toSignupViewProps(sig, sig.committedBySlot);
  if (view.signup.status !== 'open') {
    const t = getServerTranslator(locale, 'participant.signupView');
    return (
      <SignupStateMessage
        locale={locale}
        title={t('closedBanner.title')}
        body={t('closedBanner.body')}
      />
    );
  }
  return (
    <PrintableSheet
      signup={view.signup}
      fields={view.fields}
      groupByRef={view.groupByRef}
      slots={view.slots}
      url={publicSignupUrl(slug)}
      locale={locale}
      now={new Date()}
    />
  );
}
