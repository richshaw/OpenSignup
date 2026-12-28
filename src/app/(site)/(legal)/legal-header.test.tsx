// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CookiesPage from './cookies/page';
import { formatDay } from './legal-header';
import PrivacyPage from './privacy/page';
import TermsPage from './terms/page';

// A site's own additions can carry a later date than the privacy page's, which
// the page would then show.
vi.mock('@/lib/privacy-additions', () => ({ PRIVACY_ADDITIONS: null }));

const sourceOf = (folder: string) => readFileSync(path.join(__dirname, folder, 'page.tsx'), 'utf8');

/** The page's date, read from its file: Next.js lets a page export nothing of its own. */
function dateSetIn(folder: string): string {
  const date = /^const PAGE_UPDATED = '(.*)';$/m.exec(sourceOf(folder))?.[1];
  if (date === undefined) throw new Error(`${folder}/page.tsx has no const PAGE_UPDATED = '…'`);
  return date;
}

describe.each([
  ['privacy', PrivacyPage],
  ['cookies', CookiesPage],
  ['terms', TermsPage],
])('the top of the %s page', (folder, Page) => {
  it('gives the day its file says it last changed', () => {
    render(<Page />);
    const header = screen.getByRole('heading', { level: 1 }).closest('header');
    expect(header).not.toBeNull();
    expect(
      within(header!).getByText(`Last updated: ${formatDay(dateSetIn(folder))}`),
    ).toBeInTheDocument();
  });

  it('leaves the “Last updated” line to the shared header', () => {
    expect(sourceOf(folder)).not.toContain('Last updated:');
  });
});

describe('formatDay', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // A date alone is read as midnight UTC, when it is still the day before in
  // the Americas. CI's own zone is UTC, where that slip wouldn't show.
  it.each([
    ['2026-11-12', '12 November 2026'],
    ['2028-02-29', '29 February 2028'],
    ['2027-01-01', '1 January 2027'],
    ['2027-12-31', '31 December 2027'],
  ])('writes %s as %s, behind UTC too', (iso, words) => {
    expect(formatDay(iso)).toBe(words);

    vi.stubEnv('TZ', 'America/Los_Angeles');
    expect(new Date(iso).getDate(), 'the zone should have changed').not.toBe(Number(iso.slice(-2)));
    expect(formatDay(iso)).toBe(words);
  });

  it.each([
    ['a day its month lacks', '2026-04-31'],
    ['29 February in an ordinary year', '2027-02-29'],
    ['day 0', '2026-04-00'],
    ['month 13', '2026-13-04'],
    ['month 0', '2026-00-04'],
    ['slashes', '2026/11/12'],
    ['a one-digit month', '2026-4-12'],
    ['a time after the day', '2026-11-12T00:00'],
    ['nothing', ''],
  ])('refuses %s, quoting it and naming where to fix it', (_, date) => {
    expect(() => formatDay(date, 'the date in some-file.ts')).toThrow(
      `must be a real day written YYYY-MM-DD (the date in some-file.ts), not "${date}"`,
    );
  });
});
