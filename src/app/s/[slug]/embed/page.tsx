import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { localeOfSignup } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
import { embedsEnabled } from '@/lib/env';
import { INSTANCE_NAME } from '@/lib/site-config';
import { loadPublicSignup } from '@/services/signups.cached';
import { NEW_TAB } from '../new-tab';
import { signupNotShownPage } from '../not-shown';
import { toSignupViewProps } from '../public-signup';
import { signupLocaleForSlug } from '../signup-locale';
import SignupView from '../signup-view';

type PageParams = { params: Promise<{ slug: string }> };

/**
 * The signup's title, which the layout's template follows with the site name.
 * Kept out of search engines, as the signup's page is.
 */
export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  if (!embedsEnabled()) notFound();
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
 * `/s/[slug]/embed`: a signup's sheet for another website to show inside its
 * own page, in an `<iframe>`, and the only address `next.config.mjs` lets
 * another site frame. It's for looking: the slots and the places left, as
 * the signup's page shows them, and each Sign up opens that page in a new
 * tab with the slot's form open. Nobody signs up inside the frame, so it
 * needs no cookie, nothing in it changes anything, and it reads no session.
 *
 * Its views aren't counted, since every view of the website around it would
 * be one; the signup's page counts the visit when someone follows a link.
 * Every state shows its message, as on the signup's page, except that a
 * draft's own organizer gets the visitor's: the note's link into the organizer
 * app couldn't open in the frame. The layout leaves the footer off
 * (`isEmbedPath`). With `EMBEDS_ENABLED=false` it's not found, read per
 * request since a self-hoster's image is built without their env.
 */
export default async function EmbeddedSignupPage({ params }: PageParams) {
  if (!embedsEnabled()) notFound();
  const { slug } = await params;
  const result = await loadPublicSignup(slug);
  if (!result.ok) {
    return signupNotShownPage(slug, result.error.received, { ownersNote: false });
  }
  const sig = result.value;
  // Worked out here, not left to the layout, as the signup's page does.
  const locale = localeOfSignup(sig.settings.locale);
  return (
    <main lang={locale} className="flex flex-col pb-8 pt-6">
      {/* The site's name, as on the signup's page, but without its `ref`:
          that one is the baseline for the sign-up sheet's line under Done
          (`INVITE_REFS`), which clicks from other websites would skew. */}
      <div className="container-tight mb-5 text-[13px]">
        <Link
          href="/"
          prefetch={false}
          className="font-semibold tracking-tight text-ink hover:underline"
          {...NEW_TAB}
        >
          {INSTANCE_NAME}
        </Link>
      </div>
      <SignupView {...toSignupViewProps(sig, sig.committedBySlot)} locale={locale} mode="embed" />
    </main>
  );
}
