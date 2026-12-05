// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { serviceError } from '@/lib/errors';
import { err, ok } from '@/lib/result';

const previewOrganizerEmailOptOut = vi.fn();
// The instance's DEFAULT_LOCALE: none unless a test sets one.
const request = vi.hoisted(() => ({ instanceDefault: undefined as string | undefined }));

vi.mock('@/db/client', () => ({ getDb: () => ({}) }));
vi.mock('@/services/organizer-email-optout', () => ({
  previewOrganizerEmailOptOut: (...args: unknown[]) => previewOrganizerEmailOptOut(...args),
}));
// English from the catalog; any other language answers with the key it was
// asked for and the language (`getTestServerTranslator`).
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => request.instanceDefault,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

const { default: OrganizerEmailsPage, generateMetadata } = await import('./page');

const optedIn = {
  organizerId: 'org_1',
  email: 'pat@example.com',
  locale: null as string | null,
  optedOut: false,
};
const optedOut = { ...optedIn, optedOut: true };

async function renderPage(searchParams: Record<string, string>) {
  return render(await OrganizerEmailsPage({ searchParams: Promise.resolve(searchParams) }));
}

/** The page's heading, its sentence, its alert if any, and its controls' names. */
function said() {
  return {
    heading: screen.getByRole('heading', { level: 1 }).textContent,
    sentence: document.querySelector('main p')?.textContent,
    alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    controls: [...document.querySelectorAll('main button, main a')]
      .map((control) => control.textContent)
      .join(' | '),
  };
}

afterEach(() => {
  cleanup();
  previewOrganizerEmailOptOut.mockReset();
  request.instanceDefault = undefined;
});

describe('the organizer emails page, in English', () => {
  it.each([
    [
      'asks before stopping',
      optedIn,
      {},
      {
        heading: 'Stop emails about your signups?',
        sentence:
          "We'll stop emailing pat@example.com about signups you start and don't publish, signups nobody has signed up for yet, and signups once they're over. This covers all your signups, and the signups themselves stay as they are.",
        alert: null,
        controls: 'Stop these emails | Keep them',
      },
    ],
    [
      'says why turning them off failed',
      optedIn,
      { error: 'off' },
      {
        heading: 'Stop emails about your signups?',
        sentence:
          "We'll stop emailing pat@example.com about signups you start and don't publish, signups nobody has signed up for yet, and signups once they're over. This covers all your signups, and the signups themselves stay as they are.",
        alert: "We couldn't turn off these emails. Please try again.",
        controls: 'Stop these emails | Keep them',
      },
    ],
    [
      'says they are back on',
      optedIn,
      { done: 'on' },
      {
        heading: 'Emails about your signups turned back on',
        sentence:
          "When you start a signup and don't publish it, we'll email pat@example.com once, 3 hours later, with a link back to it. If nobody has signed up 2 days after you publish a signup, we'll also email you its link, once. Once a signup people signed up for is over, we'll also email you once, with a link to run it again.",
        alert: null,
        controls: 'Go to your signups',
      },
    ],
    [
      'says they were just turned off',
      optedOut,
      { done: 'off' },
      {
        heading: 'Emails about your signups turned off',
        sentence:
          "We won't email pat@example.com about signups you start and don't publish, signups nobody has signed up for yet, or signups once they're over. Your signups are unchanged, and you'll still get sign-in emails.",
        alert: null,
        controls: 'Turn them back on | Go to your signups',
      },
    ],
    [
      'says they are off, from the row, whatever the query says',
      optedOut,
      { done: 'on' },
      {
        heading: 'Emails about your signups are off',
        sentence:
          "We won't email pat@example.com about signups you start and don't publish, signups nobody has signed up for yet, or signups once they're over. Your signups are unchanged, and you'll still get sign-in emails.",
        alert: null,
        controls: 'Turn them back on | Go to your signups',
      },
    ],
    [
      'says why turning them back on failed',
      optedOut,
      { error: 'on' },
      {
        heading: 'Emails about your signups are off',
        sentence:
          "We won't email pat@example.com about signups you start and don't publish, signups nobody has signed up for yet, or signups once they're over. Your signups are unchanged, and you'll still get sign-in emails.",
        alert: "We couldn't turn these emails back on. Please try again.",
        controls: 'Turn them back on | Go to your signups',
      },
    ],
  ])('%s', async (_name, target, query, expected) => {
    previewOrganizerEmailOptOut.mockResolvedValue(ok(target));
    await renderPage({ o: 'org_1', token: 'tok', ...query });
    expect(said()).toEqual(expected);
  });

  it('posts both choices to the opt-out route, marked as from the page', async () => {
    previewOrganizerEmailOptOut.mockResolvedValue(ok(optedOut));
    const { container } = await renderPage({ o: 'org_1', token: 'tok' });
    const form = container.querySelector('form');
    expect(form?.getAttribute('action')).toBe('/api/public/organizer-email-optout');
    expect(form?.getAttribute('method')).toBe('post');
    const fields = Object.fromEntries(new FormData(form!).entries());
    expect(fields).toEqual({ o: 'org_1', token: 'tok', page: '1', action: 'start' });
  });

  it('explains an incomplete link without reading anything', async () => {
    await renderPage({ o: 'org_1' });
    expect(previewOrganizerEmailOptOut).not.toHaveBeenCalled();
    expect(screen.getByText('This link is incomplete')).toBeInTheDocument();
  });

  it('refuses a link whose token is wrong, as the refusal’s code says, not its message', async () => {
    previewOrganizerEmailOptOut.mockResolvedValue(err(serviceError('forbidden', 'any words')));
    await renderPage({ o: 'org_1', token: 'bad' });
    expect(screen.getByText("This link isn't valid")).toBeInTheDocument();
    expect(screen.queryByText('any words')).toBeNull();
  });

  it('is hidden from search engines', async () => {
    expect(await generateMetadata()).toEqual({
      title: 'Emails about your signups',
      robots: { index: false, follow: false },
    });
  });
});

// The card is in the organizer's own language, from the account the token
// opened, by the rule their screens use (`localeOfOrganizer`).
describe('the organizer emails page, in the organizer’s language', () => {
  beforeEach(shipOnlyEnglish);

  async function mainLang(searchParams: Record<string, string>) {
    const { container } = await renderPage(searchParams);
    return container.querySelector('main')?.getAttribute('lang');
  }

  it.each([
    ['on', optedIn],
    ['off', optedOut],
  ])('marks the card with the language stored on the account, emails %s', async (_, target) => {
    ship('organizer', ['en', OTHER_LOCALE]);
    previewOrganizerEmailOptOut.mockResolvedValue(ok({ ...target, locale: OTHER_LOCALE }));
    expect(await mainLang({ o: 'org_1', token: 'tok' })).toBe(OTHER_LOCALE);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(`in ${OTHER_LOCALE}`);
  });

  it("stays English for a stored language that hasn't shipped", async () => {
    previewOrganizerEmailOptOut.mockResolvedValue(ok({ ...optedIn, locale: OTHER_LOCALE }));
    expect(await mainLang({ o: 'org_1', token: 'tok' })).toBe('en');
  });

  it("takes the instance's language for an account with none, once it has shipped", async () => {
    ship('organizer', ['en', OTHER_LOCALE]);
    request.instanceDefault = OTHER_LOCALE;
    previewOrganizerEmailOptOut.mockResolvedValue(ok(optedIn));
    expect(await mainLang({ o: 'org_1', token: 'tok' })).toBe(OTHER_LOCALE);
  });

  it('marks a link it can’t read with the site’s language, as its layout is', async () => {
    ship('organizer', ['en', OTHER_LOCALE]);
    request.instanceDefault = OTHER_LOCALE;
    previewOrganizerEmailOptOut.mockResolvedValue(err(serviceError('forbidden', 'not valid')));
    expect(await mainLang({ o: 'org_1', token: 'bad' })).toBe(OTHER_LOCALE);
    expect(await mainLang({ o: 'org_1' })).toBe(OTHER_LOCALE);
  });
});
