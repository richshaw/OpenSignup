import Link from 'next/link';
import { SiteFooter } from '@/components/site-footer';
import { StateCard } from '@/components/state-card';
import { NOT_FOUND_PAGE } from './not-found-message';

/**
 * The site's 404, inside a root layout's `<html>`: for an address no page
 * matches (`./global-not-found.tsx`), and for a home page address in a
 * language that has none (`./(home)/localized-home.tsx`). English.
 */
export function SiteNotFound() {
  return (
    <div className="flex min-h-[100svh] flex-col bg-surface text-ink">
      <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
        <StateCard
          title={NOT_FOUND_PAGE.title}
          body={NOT_FOUND_PAGE.body}
          className="container-tight"
        >
          <Link
            href={NOT_FOUND_PAGE.action.href}
            className="inline-block text-sm text-brand underline"
          >
            {NOT_FOUND_PAGE.action.label}
          </Link>
        </StateCard>
      </main>
      <SiteFooter locale="en" />
    </div>
  );
}
