import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteFooter } from '@/components/site-footer';
import { type CatalogLocale, languageName, SHIPPED } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { type InviteRef, newSignupPath } from '@/lib/landing-cta';
import {
  buildLandingJsonLd,
  homeAlternates,
  homePathIn,
  pageMetadata,
  serializeJsonLd,
} from '@/lib/seo';
import { APP_ORIGIN, INSTANCE_NAME } from '@/lib/site-config';
import { DemoVideoCta } from './DemoVideoCta';
import { HomeExampleCard } from './HomeExampleCard';
import { StartSignupCta } from './StartSignupCta';

/**
 * The languages the home page is offered in, `locale` among them: those
 * shipped to `site`, and `locale` itself, which the e2e run may show before
 * it ships (`homeLocaleAt`).
 */
function homeLocales(locale: CatalogLocale): CatalogLocale[] {
  const shipped: readonly CatalogLocale[] = SHIPPED.site;
  return shipped.includes(locale) ? [...shipped] : [...shipped, locale];
}

/** The home page's metadata in `locale`, with its address and the other languages'. */
export function homeMetadata(locale: CatalogLocale): Metadata {
  const t = getServerTranslator(locale, 'site.home');
  return pageMetadata({
    path: homePathIn(locale),
    title: t('title', { instance: INSTANCE_NAME }),
    // Under 160 characters in every language: see DESCRIPTION in src/app/root-shell.tsx.
    description: t('description'),
    siteName: INSTANCE_NAME,
    absoluteTitle: true,
    locale,
    languages: homeAlternates(homeLocales(locale)),
  });
}

/**
 * The home page, in `locale`: `/` in English, `/<code>` in each other
 * language (`src/app/(home)/<code>`). Its text comes from `site.home`, and
 * the client parts take theirs as props, so no catalog reaches the browser.
 * `cameFrom` is which of this site's own links led here (`INVITE_REFS`),
 * carried on Start a signup.
 */
export function HomePage({
  locale,
  cameFrom,
}: {
  locale: CatalogLocale;
  cameFrom: InviteRef | undefined;
}) {
  const t = getServerTranslator(locale, 'site.home');
  const demoUrl = process.env.NEXT_PUBLIC_DEMO_URL;
  const demoVideoUrl = process.env.NEXT_PUBLIC_DEMO_VIDEO_URL;
  const demoVideoPoster = process.env.NEXT_PUBLIC_DEMO_VIDEO_POSTER;
  // The other languages shipped to `site`, each named in its own language.
  const otherLanguages = SHIPPED.site.filter((other) => other !== locale);

  // JSON-LD payload is composed entirely of trusted values (INSTANCE_NAME
  // from NEXT_PUBLIC_*, APP_ORIGIN derived via `new URL().origin`, and the
  // catalog's description) — no runtime/user input. `serializeJsonLd` also
  // escapes `<` to `\u003c` so a literal `</script>` cannot break the tag.
  const jsonLd = serializeJsonLd(buildLandingJsonLd(APP_ORIGIN, INSTANCE_NAME, t('description')));

  return (
    <div className="flex min-h-[100svh] flex-col bg-surface text-ink">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <header className="flex items-center justify-between gap-4 px-5 py-5 lg:px-12 lg:py-6">
        <span className="text-lg font-semibold tracking-tight lg:text-xl">{INSTANCE_NAME}</span>
        <div className="flex items-center gap-4">
          {otherLanguages.length > 0 ? (
            <nav aria-label={t('languages')} className="flex items-center gap-3 text-sm">
              {otherLanguages.map((other) => (
                <Link
                  key={other}
                  href={homePathIn(other)}
                  lang={other}
                  hrefLang={other}
                  className="hover:underline"
                >
                  {languageName(other)}
                </Link>
              ))}
            </nav>
          ) : null}
          <Link href="/login" className="text-sm font-medium hover:underline">
            {t('signIn')}
          </Link>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-[1280px] flex-1 grid-cols-1 items-center gap-10 px-5 pb-12 pt-2 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:px-12 lg:pb-16 lg:pt-4">
        <div className="flex flex-col gap-6 lg:gap-7">
          <span className="inline-flex items-center gap-2 self-start rounded-full border border-surface-sunk px-3 py-1.5 text-xs font-medium text-ink-muted">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success" />
            {t('badge')}
          </span>

          <h1 className="text-4xl font-semibold leading-[1.05] tracking-tight lg:text-[3.5rem]">
            {t('headline.first')}
            <br />
            <span className="text-ink-muted">{t('headline.second')}</span>
          </h1>

          <p className="max-w-[520px] text-base leading-normal text-ink-muted lg:text-lg">
            {t('lead')}
          </p>

          <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap">
            <StartSignupCta
              href={newSignupPath(cameFrom)}
              className="inline-flex items-center justify-center gap-2 rounded-[14px] bg-brand px-5 py-3 text-base font-semibold text-white transition hover:bg-brand-hover lg:text-[15px]"
            >
              {t('start')}
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14M13 5l7 7-7 7" />
              </svg>
            </StartSignupCta>
            {demoVideoUrl ? (
              <DemoVideoCta
                videoUrl={demoVideoUrl}
                posterUrl={demoVideoPoster}
                labels={{
                  watch: t('watchDemo'),
                  dialog: t('demoVideo'),
                  close: t('closeVideo'),
                }}
              />
            ) : demoUrl ? (
              <a
                href={demoUrl}
                className="inline-flex items-center justify-center gap-2 rounded-[14px] border border-surface-sunk bg-surface px-5 py-3 text-base font-medium text-ink transition hover:bg-surface-raised lg:text-[15px]"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <polygon points="6 4 20 12 6 20 6 4" fill="currentColor" />
                </svg>
                {t('watchDemo')}
              </a>
            ) : null}
          </div>

          <p className="text-center text-sm text-ink-soft lg:text-left">{t('smallPrint')}</p>
        </div>

        <div className="relative flex justify-center lg:justify-start">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-y-8 -left-4 -right-12 hidden rounded-full bg-surface-raised opacity-70 blur-2xl lg:block"
          />
          <div className="relative z-10 w-full max-w-[560px]">
            <HomeExampleCard locale={locale} />
          </div>
        </div>
      </main>

      <SiteFooter locale={locale} />
    </div>
  );
}
