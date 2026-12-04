import Link from 'next/link';
import { SiteFooter } from '@/components/site-footer';
import { inviteRef, newSignupPath } from '@/lib/landing-cta';
import { buildLandingJsonLd, pageMetadata, serializeJsonLd } from '@/lib/seo';
import { APP_ORIGIN, INSTANCE_NAME } from '@/lib/site-config';
import { recordLandingView, trackAfterResponse } from '@/lib/view-tracker';
import { DemoVideoCta } from './_components/DemoVideoCta';
import { HomeExampleCard } from './_components/HomeExampleCard';
import { StartSignupCta } from './_components/StartSignupCta';

const PAGE_TITLE = `${INSTANCE_NAME} — free, ad-free sign-up sheets`;
// Under 160 characters — see the note on DESCRIPTION in src/app/root-shell.tsx.
const PAGE_DESCRIPTION =
  'Coordinate snack rotations, potlucks, volunteer shifts, and carpools. Ad-free, open-source, and no accounts for participants — just share a link.';

export const metadata = pageMetadata({
  path: '/',
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  siteName: INSTANCE_NAME,
  absoluteTitle: true,
});

type PageProps = { searchParams: Promise<{ ref?: string | string[] }> };

export default async function LandingPage({ searchParams }: PageProps) {
  const demoUrl = process.env.NEXT_PUBLIC_DEMO_URL;
  const demoVideoUrl = process.env.NEXT_PUBLIC_DEMO_VIDEO_URL;
  const demoVideoPoster = process.env.NEXT_PUBLIC_DEMO_VIDEO_POSTER;

  // Which of this site's own links led here (`INVITE_REFS`), or none: any
  // other value is dropped. Recorded on the view, and carried on Start a
  // signup to New signup, through sign-in, which records it again on the
  // draft. The page was already dynamic (the view reads the request's
  // headers), so reading the query costs nothing more, and its canonical URL
  // has no query, so a ref makes no second page for search engines.
  const ref = inviteRef((await searchParams).ref);
  await trackAfterResponse(recordLandingView, { ref });

  // JSON-LD payload is composed entirely of trusted, build-time values
  // (INSTANCE_NAME from NEXT_PUBLIC_*, APP_ORIGIN derived via `new URL().origin`,
  // a hardcoded description) — no runtime/user input. `serializeJsonLd` also
  // escapes `<` to `\u003c` so a literal `</script>` cannot break the tag.
  const jsonLd = serializeJsonLd(buildLandingJsonLd(APP_ORIGIN, INSTANCE_NAME, PAGE_DESCRIPTION));

  return (
    <div className="flex min-h-[100svh] flex-col bg-surface text-ink">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <header className="flex items-center justify-between px-5 py-5 lg:px-12 lg:py-6">
        <span className="text-lg font-semibold tracking-tight lg:text-xl">{INSTANCE_NAME}</span>
        <Link href="/login" className="text-sm font-medium hover:underline">
          Organizer sign in
        </Link>
      </header>

      <main className="mx-auto grid w-full max-w-[1280px] flex-1 grid-cols-1 items-center gap-10 px-5 pb-12 pt-2 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:px-12 lg:pb-16 lg:pt-4">
        <div className="flex flex-col gap-6 lg:gap-7">
          <span className="inline-flex items-center gap-2 self-start rounded-full border border-surface-sunk px-3 py-1.5 text-xs font-medium text-ink-muted">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success" />
            Ad-free · No accounts for participants
          </span>

          <h1 className="text-4xl font-semibold leading-[1.05] tracking-tight lg:text-[3.5rem]">
            Sign-up sheets,
            <br />
            <span className="text-ink-muted">redone.</span>
          </h1>

          <p className="max-w-[520px] text-base leading-normal text-ink-muted lg:text-lg">
            Coordinate snack rotations, potlucks, volunteer shifts, and carpools. Made for school
            parents, coaches, and community organizers.
          </p>

          <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap">
            <StartSignupCta
              href={newSignupPath(ref)}
              className="inline-flex items-center justify-center gap-2 rounded-[14px] bg-brand px-5 py-3 text-base font-semibold text-white transition hover:bg-brand-hover lg:text-[15px]"
            >
              Start a signup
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
              <DemoVideoCta videoUrl={demoVideoUrl} posterUrl={demoVideoPoster} />
            ) : demoUrl ? (
              <a
                href={demoUrl}
                className="inline-flex items-center justify-center gap-2 rounded-[14px] border border-surface-sunk bg-surface px-5 py-3 text-base font-medium text-ink transition hover:bg-surface-raised lg:text-[15px]"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <polygon points="6 4 20 12 6 20 6 4" fill="currentColor" />
                </svg>
                Watch demo
              </a>
            ) : null}
          </div>

          <p className="text-center text-sm text-ink-soft lg:text-left">
            Free · publish in minutes · no credit card.
          </p>
        </div>

        <div className="relative flex justify-center lg:justify-start">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-y-8 -left-4 -right-12 hidden rounded-full bg-surface-raised opacity-70 blur-2xl lg:block"
          />
          <div className="relative z-10 w-full max-w-[560px]">
            <HomeExampleCard />
          </div>
        </div>
      </main>

      <SiteFooter locale="en" />
    </div>
  );
}
