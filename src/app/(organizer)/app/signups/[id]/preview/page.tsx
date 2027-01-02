import { getOrganizerSession, requireOrganizerSession, toActor } from '@/auth/session';
import { getServerTranslator } from '@/i18n/server';
import { localeOfOrganizer, localeOfSignup } from '@/i18n/locale';
import { loadSpotsBySlotForOrganizer, loadSignupForOrganizer } from '@/services/signups.cached';
import { siteNoticeFor } from '@/lib/site-notice';
import { trackOrganizerView } from '@/lib/view-tracker';
import { SignupLoadError, signupNotFoundTitle } from '@/components/signup/SignupLoadError';
import { toSignupViewProps } from '@/app/s/[slug]/public-signup';
import SignupView from '@/app/s/[slug]/signup-view';
import { loadSitePage } from '@/app/s/[slug]/site-page';

type PageParams = { params: Promise<{ id: string }> };

// Plain strings so the root template (`%s · <INSTANCE_NAME>`) supplies the
// instance suffix exactly once. The read is the page's own, deduped by cache().
// "Preview" is the banner's own title, in the organizer's language.
export async function generateMetadata({ params }: PageParams) {
  const { id } = await params;
  const session = await getOrganizerSession();
  const locale = localeOfOrganizer(session);
  const preview = getServerTranslator(locale, 'organizer.preview')('title');
  if (!session) return { title: preview };
  const result = await loadSignupForOrganizer(toActor(session), id);
  return { title: result.ok ? preview : signupNotFoundTitle(locale) };
}

/**
 * The error card on its own page: preview has no organizer header around it,
 * so the card is marked with its language here.
 */
function PreviewLoadError(props: Parameters<typeof SignupLoadError>[0]) {
  return (
    <main
      lang={props.locale}
      className="flex min-h-[100svh] flex-col justify-center px-4 py-12 sm:px-6"
    >
      <SignupLoadError {...props} />
    </main>
  );
}

export default async function SignupPreviewPage({ params }: PageParams) {
  const { id } = await params;
  const session = await requireOrganizerSession();
  const actor = toActor(session);
  const result = await loadSignupForOrganizer(actor, id);
  const organizerLocale = localeOfOrganizer(session);
  if (!result.ok) {
    return <PreviewLoadError error={result.error} email={session.email} locale={organizerLocale} />;
  }
  const sig = result.value;
  const filled = await loadSpotsBySlotForOrganizer(actor, id);
  if (!filled.ok) {
    return <PreviewLoadError error={filled.error} email={session.email} locale={organizerLocale} />;
  }

  await trackOrganizerView({
    actor,
    signupId: sig.id,
    workspaceId: sig.workspaceId,
    eventType: 'signup.previewed',
  });

  // What participants will see, so in the signup's language: marked with it,
  // inside an organizer page that's in the organizer's. The Preview banner
  // over it is the organizer's.
  const locale = localeOfSignup(sig.settings.locale);
  // A site's own lines, as participants will see them. The organizer has no
  // sign-ups of their own here to tell it of.
  const site = await loadSitePage(sig);
  // And its own notice to the organizer, which participants never see.
  const notice = await siteNoticeFor(sig, session, 'preview');
  return (
    <main lang={locale} className="flex min-h-[100svh] flex-col py-8">
      <SignupView
        {...toSignupViewProps(sig, filled.value.taken, filled.value.held)}
        locale={locale}
        mode="preview"
        organizerLocale={organizerLocale}
        notice={notice}
        site={site}
      />
    </main>
  );
}
