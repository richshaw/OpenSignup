import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { permanentRedirect } from 'next/navigation';
import { getOrganizerSession, toActor } from '@/auth/session';
import { getDb } from '@/db/client';
import { openGraphLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { localeOfOrganizer, localeOfSignup } from '@/i18n/locale';
import { heldNextPath } from '@/lib/held-next';
import { homePath } from '@/lib/landing-cta';
import { commitmentEditUrl } from '@/lib/links';
import { publicSignupPath, SIGN_UP_SLOT_PARAM } from '@/lib/participant-paths';
import { COMMIT_COOKIE_NAME, parseReturningCommits } from '@/lib/returning-participant';
import { shortenToLimit } from '@/lib/shorten';
import { INSTANCE_NAME } from '@/lib/site-config';
import { withSiteName } from '@/lib/tab-title';
import { trimSlugTail } from '@/lib/slug';
import { recordPublicView, trackAfterResponse } from '@/lib/view-tracker';
import { getOwnCommitmentsForSignup } from '@/services/commitments';
import { loadPublicSignup } from '@/services/signups.cached';
import { heldNext } from '@/site/held-next';
import { signupNotShownPage } from './not-shown';
import { organizerBarSignupId } from './organizer-bar';
import { OrganizerStrip } from './organizer-strip';
import { signupLocaleForSlug } from './signup-locale';
import { toSignupViewProps } from './public-signup';
import { ReloadWhenRestored } from './reload-when-restored';
import SignupView from './signup-view';

type PageParams = { params: Promise<{ slug: string }> };
type PageProps = PageParams & {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// The tab title, with the site name after it. Next applies the root layout's
// title template only to the segments below the layout's own, and this page
// shares its segment with that layout (./layout.tsx), so it writes the site
// name in itself, the way the template does for every other page.
const tabTitle = (title: string) => ({ absolute: withSiteName(title, INSTANCE_NAME) });

/**
 * Sends a link with punctuation after its slug ("…/s/team-snacks-a7vc8.", as
 * some apps take a sentence's full stop into the link) to the signup's own
 * address, before anything looks the slug up. Next may hand the slug over
 * still percent-encoded ("…" as %E2%80%A6), so it's decoded first. A slug
 * that trims to nothing is left to the not-found page.
 */
function redirectPunctuatedSlug(slug: string): void {
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    // A malformed escape: not a slug, so the lookup below finds nothing.
  }
  const trimmed = trimSlugTail(decoded);
  if (trimmed && trimmed !== slug) permanentRedirect(publicSignupPath(trimmed));
}

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const { slug } = await params;
  redirectPunctuatedSlug(slug);
  const result = await loadPublicSignup(slug);
  // The layout keeps every page here out of the search index (./layout.tsx).
  if (!result.ok) {
    const t = getServerTranslator(await signupLocaleForSlug(slug), 'participant.signupPage');
    return { title: tabTitle(t('title')) };
  }
  const sig = result.value;
  const locale = localeOfSignup(sig.settings.locale);
  const t = getServerTranslator(locale, 'participant.signupPage');
  // Trimmed for a description saved as only spaces before the schema trimmed it.
  const text = sig.description.trim();
  const description = text
    ? shortenToLimit(text, 200)
    : t('description', { instance: INSTANCE_NAME });
  return {
    title: tabTitle(sig.title),
    description,
    // Next replaces the root layout's openGraph rather than merging it, so
    // this one names its own language: link previews read og:locale.
    openGraph: {
      title: sig.title,
      description,
      type: 'website',
      locale: openGraphLocale(locale),
    },
    twitter: {
      card: 'summary',
      title: sig.title,
      description,
    },
  };
}

export default async function PublicSignupPage({ params, searchParams }: PageProps) {
  const { slug } = await params;
  redirectPunctuatedSlug(slug);
  const result = await loadPublicSignup(slug);
  if (!result.ok) return signupNotShownPage(slug, result.error.received);
  const sig = result.value;
  // Worked out here, not left to a layout: a soft navigation renders the page
  // without its layout.
  const locale = localeOfSignup(sig.settings.locale);

  const cookieStore = await cookies();
  const returningRaw = cookieStore.get(COMMIT_COOKIE_NAME)?.value ?? null;
  // Drop entries the cookie says belong to a different signup; legacy entries
  // (no signupId) fall through and are filtered by the signupId-scoped query.
  const candidates = parseReturningCommits(returningRaw).filter(
    (e) => !e.signupId || e.signupId === sig.id,
  );
  // The session read costs a visitor nothing: with no session cookie Auth.js
  // answers without touching the database. Only a signed-in organizer pays
  // for it, and it runs alongside the commitments read.
  const [found, session] = await Promise.all([
    getOwnCommitmentsForSignup(getDb(), sig.id, candidates),
    getOrganizerSession(),
  ]);
  const organizerSignupId = organizerBarSignupId(toActor(session), sig);
  // The strip is the organizer's, in the organizer app's language for them:
  // from the session just read, so it costs no statement.
  const strip =
    session && organizerSignupId ? (
      <OrganizerStrip signupId={organizerSignupId} locale={localeOfOrganizer(session)} />
    ) : null;
  // A slot to open the sign-up form for, as an embedded signup's Sign up
  // asks. The sheet ignores an id that isn't one of this signup's open slots.
  const opening = (await searchParams)[SIGN_UP_SLOT_PARAM];
  const openSlotId = typeof opening === 'string' ? opening : null;
  const tokenById = new Map(candidates.map((c) => [c.commitmentId, c.token]));
  const ownCommitments = found.map((c) => {
    const editToken = tokenById.get(c.id) ?? '';
    const held = c.status === 'tentative';
    return {
      slotId: c.slotId,
      editUrl: commitmentEditUrl(slug, c.id, editToken),
      held,
      next: held ? heldNextPath({ slug, commitmentId: c.id, editToken }) : null,
    };
  });

  await trackAfterResponse(recordPublicView, {
    signupId: sig.id,
    workspaceId: sig.workspaceId,
    signupStatus: sig.status,
    isReturning: ownCommitments.length > 0,
    // From the read above, so it costs no statement: a visit by one of the
    // signup's own organizers, told apart from anyone else's.
    isOrganizer: organizerSignupId !== null,
  });

  // The organizer strip sits above <main>, so the page under it is exactly
  // what participants see.
  return (
    <>
      {strip}
      {heldNext ? <ReloadWhenRestored /> : null}
      <main lang={locale} className="flex min-h-[100svh] flex-col pb-24 pt-10 sm:pt-14">
        {/* Brand mark only. The old "· Public signup" segment told participants
          nothing actionable — they arrive from a shared link, and the title and
          Sign-up buttons already say what the page is. "Public" was also
          ambiguous: it is true in the sense the product means it (no account,
          anyone with the link), but a reader can just as easily take it as
          "publicly listed", which these pages are not — the layout's
          `generateMetadata` sets `robots: noindex` precisely because they
          are unlisted.

          A plain <a>, not next/link: `/` is under another root layout
          ((site)), and a next/link click there has Next render `/` for the
          client router (recording `landing.viewed`, src/app/(site)/page.tsx),
          then load the whole page and render it again: two rows per click.
          A plain link loads it once, and nothing prefetches it.

          The ref tells the home page which of this site's links led there
          (`INVITE_REFS`): this one is the baseline the sign-up sheet's line
          under Done is measured against. */}
        <div className="container-tight mb-7 text-[13px]">
          <a
            href={homePath('signup_brand')}
            className="font-semibold tracking-tight text-ink hover:underline"
          >
            {INSTANCE_NAME}
          </a>
        </div>
        <SignupView
          {...toSignupViewProps(sig, sig.committedBySlot, sig.heldBySlot)}
          locale={locale}
          mode="live"
          ownCommitments={ownCommitments}
          openSlotId={openSlotId}
        />
      </main>
    </>
  );
}
