import type { Metadata } from 'next';
import Link from 'next/link';
import { getOrganizerSession, requireOrganizerSession } from '@/auth/session';
import { signOutOrganizer } from '@/auth/sign-out';
import { localeOfOrganizer } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
   import { ACCOUNT_SETTINGS_PATH, DASHBOARD_PATH } from '@/lib/organizer-paths';
import { helpLinkFor } from '@/lib/seo';
import { INSTANCE_NAME } from '@/lib/site-config';
import { withSiteName } from '@/lib/tab-title';

export async function generateMetadata(): Promise<Metadata> {
  const t = getServerTranslator(localeOfOrganizer(await getOrganizerSession()), 'organizer.chrome');
  return { title: { default: t('tabTitle'), template: withSiteName('%s', INSTANCE_NAME) } };
}

export default async function OrganizerLayout({
  children,
  crumbs,
}: {
  children: React.ReactNode;
  crumbs: React.ReactNode;
}) {
  const session = await requireOrganizerSession();
  const locale = localeOfOrganizer(session);
  const t = getServerTranslator(locale, 'organizer.chrome');

  async function handleSignOut() {
    'use server';
    await signOutOrganizer('/');
  }

  // Marks the header and every page under it with the organizer app's
  // language for this organizer. Saving a new one in account Settings
  // revalidates this layout, so neither the mark nor the header's text can
  // outlive the language.
  return (
    <div lang={locale} className="min-h-[100svh] bg-surface">
      <header className="border-b border-surface-sunk bg-white">
        <div className="mx-auto flex w-full max-w-[1100px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <nav
            aria-label={t('breadcrumb')}
            className="flex min-w-0 items-center gap-2 text-sm text-ink-muted"
          >
            {/* On a phone the row has room for the site's name beside Help,
                Account and Sign out, but not for a trail, so the crumbs show
                from md up. Below it the page's own heading says where you are,
                and the site's name, which never shrinks away, is the way back
                to Your signups. A very long name still ends in "…". */}
            <Link
              href={DASHBOARD_PATH}
              className="min-w-0 truncate font-semibold tracking-tight text-ink md:max-w-[10rem] md:shrink-0"
            >
              {INSTANCE_NAME}
            </Link>
            <span className="hidden md:contents">{crumbs}</span>
          </nav>
          <nav className="flex shrink-0 items-center gap-4">
            {/* Help in the organizer's language, once it has shipped to `site`. */}
            <Link
              href={helpLinkFor(locale)}
              className="text-sm text-ink-muted transition hover:text-ink"
            >
              {t('help')}
            </Link>
            {/* The account itself is the way into settings; on narrow screens the
                address would not fit, so the link reads "Account" there, not
                "Settings", which a signup's own tab is called. */}
            <Link
              href={ACCOUNT_SETTINGS_PATH}
              className="max-w-[16rem] truncate text-sm text-ink-muted transition hover:text-ink"
              title={t('settings')}
            >
              <span className="sm:hidden">{t('account')}</span>
              <span className="hidden sm:inline">{session.email}</span>
            </Link>
            <form action={handleSignOut}>
              <button type="submit" className="text-sm text-ink-muted transition hover:text-ink">
                {t('signOut')}
              </button>
            </form>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1100px] px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
