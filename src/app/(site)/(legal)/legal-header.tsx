import { isCalendarDate } from '@/lib/reminder-fields';

/**
 * "19 November 2026" for `2026-11-19`. Throws on anything but a day that
 * exists, in that form. The legal pages are rendered during the build, so a
 * slip in a date fails the build instead of showing on the site. `source` is
 * where the date is written, for whoever has to go and fix it.
 */
export function formatDay(iso: string, source = "PAGE_UPDATED in the page's file"): string {
  if (!isCalendarDate(iso)) {
    throw new Error(
      `A legal page date must be a real day written YYYY-MM-DD (${source}), not "${iso}"`,
    );
  }
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(iso));
}

/** The top of a legal page. `updated` is the day its words last changed, as YYYY-MM-DD. */
export function LegalHeader({ title, updated }: { title: string; updated: string }) {
  return (
    <header className="space-y-2">
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      <p className="text-sm text-ink-muted">Last updated: {formatDay(updated)}</p>
    </header>
  );
}
