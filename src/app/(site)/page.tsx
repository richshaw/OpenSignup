import { inviteRef } from '@/lib/landing-cta';
import { recordLandingView, trackAfterResponse } from '@/lib/view-tracker';
import { HomePage, homeMetadata } from './_components/HomePage';

// English, at `/`. Each other language's is at `/<code>` (`src/app/(home)/<code>`).
export const metadata = homeMetadata('en');

type PageProps = { searchParams: Promise<{ ref?: string | string[] }> };

export default async function LandingPage({ searchParams }: PageProps) {
  // Which of this site's own links led here (`INVITE_REFS`), or none: any
  // other value is dropped. Recorded on the view, and carried on Start a
  // signup to New signup, through sign-in, which records it again on the
  // draft. The page was already dynamic (the view reads the request's
  // headers), so reading the query costs nothing more, and its canonical URL
  // has no query, so a ref makes no second page for search engines.
  const ref = inviteRef((await searchParams).ref);
  await trackAfterResponse(recordLandingView, { ref });
  return <HomePage locale="en" cameFrom={ref} />;
}
