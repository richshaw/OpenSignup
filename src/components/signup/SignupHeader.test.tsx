// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { CATALOG_LOCALES, type CatalogLocale } from '@/i18n/config';
import { TEST_LOCALES } from '@/i18n/testing/locales';
import { getTestServerTranslator } from '@/i18n/testing/translator';
import type { SpotCounts } from '@/lib/spot-counts';
import type { SignupStatus } from '@/schemas/signups';
import { signupHeaderText } from './header-text';
import { SignupHeader } from './SignupHeader';
import type { StatusChangeAction } from './StatusActionForm';

// English from the catalog; any other language answers with the key it was
// asked for and the language (`getTestServerTranslator`).
vi.mock('@/i18n/server', async () => ({
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

const LINK = 'https://your-site.example/s/bake-sale-k3x';
const SPOTS: SpotCounts = { taken: 3, total: 21, open: 18, allSlotsOpen: true };

/**
 * Both headers, as the layout renders them (a draft has no counts), without
 * the layout's `HeaderAnnouncer` around them, which nothing here reads. CSS
 * shows one or the other; here they're both in the page, phone first.
 */
function renderHeader(
  status: SignupStatus,
  spots: SpotCounts | null = SPOTS,
  reopenAction: StatusChangeAction = async () => null,
  locale: CatalogLocale = 'en',
  contentLocale: CatalogLocale = locale,
  runAgain = false,
) {
  const { container } = render(
    <SignupHeader
      locale={locale}
      contentLocale={contentLocale}
      text={signupHeaderText(getTestServerTranslator(locale, 'organizer.signup'))}
      signupId="sig_1"
      title="Bake sale helpers"
      status={status}
      publicUrl={LINK}
      spots={status === 'draft' ? null : spots}
      closeQuestionAction={async () => ({ question: '' })}
      shareMessage={`Bake sale helpers\n${LINK}`}
      publishAction={async () => null}
      closeAction={async () => null}
      reopenAction={reopenAction}
      runAgain={runAgain}
    />,
  );
  const [phone, computer] = Array.from(container.querySelectorAll('header'));
  if (!phone || !computer) throw new Error('expected both headers');
  const bar = container.querySelector<HTMLElement>('[data-phone-bar]');
  return { computer: within(computer), phone: within(phone), bar, computerHeader: computer };
}

/** Both headers on a signup that has run its course, for an organizer who can copy it. */
const renderFinished = (status: SignupStatus, locale: CatalogLocale = 'en') =>
  renderHeader(status, SPOTS, undefined, locale, locale, true);

/**
 * The buttons and links by the title on a computer, in order, by what a screen
 * reader reads: Publish and share holds its busy label too, hidden.
 */
function computerActions(computer: ReturnType<typeof within>) {
  return [...computer.queryAllByRole('button'), ...computer.queryAllByRole('link')]
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map((el) => {
      const read = el.cloneNode(true) as Element;
      read.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
      return el.getAttribute('aria-label') ?? read.textContent;
    });
}

beforeEach(() => {
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
});

afterEach(() => {
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('SignupHeader on a computer', () => {
  it('shows a draft Preview and Publish and share, and the draft line instead of the link', () => {
    const { computer } = renderHeader('draft');
    expect(computerActions(computer)).toEqual(['Preview', 'Publish and share']);
    expect(computer.getByRole('link', { name: 'Preview' })).toHaveAttribute(
      'href',
      '/app/signups/sig_1/preview',
    );
    expect(
      computer.getByText('Only you can see this draft until you publish it.'),
    ).toBeInTheDocument();
    expect(
      computer.getByText('Then people open its link, choose a slot and type their name.'),
    ).toBeInTheDocument();
    expect(computer.queryByText('Public link')).toBeNull();
    expect(computer.queryByText(/spots? taken/)).toBeNull();
  });

  it('shows an open signup Preview, Share and ⋯, and the link with the count beside it', () => {
    const { computer } = renderHeader('open');
    expect(computerActions(computer)).toEqual([
      'Copy public link',
      'Open public page',
      'Preview',
      'Share',
      'More actions',
    ]);
    expect(computer.getByText('3 of 21 spots taken')).toBeInTheDocument();
    expect(computer.queryByText(/Only you can see this draft/)).toBeNull();
  });

  it.each(['open', 'closed', 'archived'] as const)(
    'doesn’t say how people sign up once the signup is %s',
    (status) => {
      const { computer, phone } = renderHeader(status);
      for (const header of [computer, phone]) {
        expect(header.queryByText(/choose a slot and type their name/)).toBeNull();
      }
    },
  );

  it('counts only the spots taken when a slot has no limit', () => {
    const { computer } = renderHeader('open', {
      taken: 1,
      total: null,
      open: null,
      allSlotsOpen: true,
    });
    expect(computer.getByText('1 spot taken')).toBeInTheDocument();
  });

  it('shows a closed signup Preview and Reopen signup, and an archived one only Preview', () => {
    const closed = renderHeader('closed');
    expect(computerActions(closed.computer)).toEqual([
      'Copy public link',
      'Open public page',
      'Preview',
      'Reopen signup',
    ]);
    expect(closed.computer.getByText('Closed · 3 of 21 spots taken')).toBeInTheDocument();

    const archived = renderHeader('archived');
    expect(computerActions(archived.computer)).toEqual([
      'Copy public link',
      'Open public page',
      'Preview',
    ]);
    expect(archived.computer.getByText('Archived · 3 of 21 spots taken')).toBeInTheDocument();
  });
  // The layout offers it on a finished signup, to anyone who can copy it.
  // Before Preview, so Reopen signup stays next to Preview, as help says.
  it('puts Run it again before Preview on a finished signup, to the Run it again card', () => {
    const closed = renderFinished('closed');
    expect(computerActions(closed.computer)).toEqual([
      'Copy public link',
      'Open public page',
      'Run it again',
      'Preview',
      'Reopen signup',
    ]);
    expect(closed.computer.getByRole('link', { name: 'Run it again' })).toHaveAttribute(
      'href',
      '/app/signups/sig_1/settings?via=header#use-again',
    );
    cleanup();

    expect(computerActions(renderFinished('archived').computer)).toEqual([
      'Copy public link',
      'Open public page',
      'Run it again',
      'Preview',
    ]);
    cleanup();

    // Open, with every slot past.
    expect(computerActions(renderFinished('open').computer)).toEqual([
      'Copy public link',
      'Open public page',
      'Run it again',
      'Preview',
      'Share',
      'More actions',
    ]);
  });

  it('says why Reopen signup was refused on a line under the header, not by the buttons', async () => {
    const { computer, computerHeader } = renderHeader('closed', SPOTS, async () => ({
      error: 'You don’t have edit access.',
    }));
    const reopen = computer.getByRole('button', { name: 'Reopen signup' });
    await act(async () => {
      fireEvent.click(reopen);
    });
    const refusal = await computer.findByRole('alert');
    expect(refusal).toHaveTextContent('You don’t have edit access.');
    // The row with the title and the buttons is the header's first child;
    // the refusal comes after it, so Preview stays beside Reopen signup.
    const row = computerHeader.firstElementChild;
    expect(row?.contains(reopen)).toBe(true);
    expect(row?.contains(refusal)).toBe(false);
  });
});

describe('SignupHeader on a phone', () => {
  it('puts a draft’s Publish and share in the bar, not the header', () => {
    const { phone, bar } = renderHeader('draft');
    expect(bar).not.toBeNull();
    expect(phone.queryByRole('button', { name: 'Publish and share' })).toBeNull();
    expect(within(bar!).getByRole('button', { name: 'Publish and share' })).toBeInTheDocument();
    expect(phone.getByRole('button', { name: 'More actions' })).toBeInTheDocument();
    expect(
      phone.getByText('Only you can see this draft until you publish it.'),
    ).toBeInTheDocument();
    expect(
      phone.getByText('Then people open its link, choose a slot and type their name.'),
    ).toBeInTheDocument();
  });

  it('puts an open signup’s count and Share in the bar, and the link in the header', () => {
    const { phone, bar } = renderHeader('open');
    expect(within(bar!).getByText('3 of 21 spots taken')).toBeInTheDocument();
    expect(within(bar!).getByRole('button', { name: 'Share' })).toBeInTheDocument();
    expect(phone.queryByRole('button', { name: 'Share' })).toBeNull();
    expect(phone.getByRole('button', { name: 'Copy public link' })).toBeInTheDocument();
    expect(phone.getByRole('button', { name: 'More actions' })).toBeInTheDocument();
  });

  it('has no bar once the signup is closed, and keeps ⋯ for Reopen signup', () => {
    const { phone, bar } = renderHeader('closed');
    expect(bar).toBeNull();
    expect(phone.getByRole('button', { name: 'More actions' })).toBeInTheDocument();
    expect(phone.queryByRole('button', { name: 'Reopen signup' })).toBeNull();
    expect(phone.getByText('Closed · 3 of 21 spots taken')).toBeInTheDocument();
  });

  it('has no bar once the signup is archived, and keeps ⋯ for Preview', () => {
    const { phone, bar } = renderHeader('archived');
    expect(bar).toBeNull();
    fireEvent.click(phone.getByRole('button', { name: 'More actions' }));
    const sheet = within(document.body).getByRole('dialog', { name: 'Bake sale helpers' });
    expect(sheetItems(sheet)).toEqual(['Preview']);
  });

  it('puts Run it again in ⋯ on a finished signup, before Preview', () => {
    const items = (status: SignupStatus) => {
      const { phone } = renderFinished(status);
      expect(phone.queryByRole('link', { name: 'Run it again' })).toBeNull();
      fireEvent.click(phone.getByRole('button', { name: 'More actions' }));
      const sheet = within(document.body).getByRole('dialog', { name: 'Bake sale helpers' });
      const read = sheetItems(sheet);
      expect(within(sheet).getByRole('link', { name: 'Run it again' })).toHaveAttribute(
        'href',
        '/app/signups/sig_1/settings?via=menu#use-again',
      );
      cleanup();
      return read;
    };
    expect(items('closed')).toEqual(['Run it again', 'Preview', 'Reopen signup']);
    expect(items('archived')).toEqual(['Run it again', 'Preview']);
    expect(items('open')).toEqual(['Run it again', 'Preview', 'Close signup']);
  });

  it('has no Run it again in ⋯ when the layout doesn’t offer it', () => {
    const { phone } = renderHeader('closed');
    fireEvent.click(phone.getByRole('button', { name: 'More actions' }));
    const sheet = within(document.body).getByRole('dialog', { name: 'Bake sale helpers' });
    expect(sheetItems(sheet)).toEqual(['Preview', 'Reopen signup']);
  });
});

/** The links and buttons in a More actions sheet, by their text, past its ✕. */
function sheetItems(sheet: HTMLElement) {
  return Array.from(sheet.querySelectorAll('a, button'))
    .map((item) => item.textContent?.trim() ?? '')
    .filter((text) => text !== '');
}

describe('SignupHeader’s status', () => {
  it.each(['draft', 'open', 'closed', 'archived'] as const)(
    'says %s on both headers, in the catalog’s words',
    (status) => {
      const { computer, phone } = renderHeader(status);
      expect(computer.getByText(status, { exact: true })).toBeInTheDocument();
      expect(phone.getByText(status, { exact: true })).toBeInTheDocument();
    },
  );
});

describe('SignupHeader’s title', () => {
  it('carries no mark of its own in the organizer’s language', () => {
    const { computer, phone } = renderHeader('open');
    for (const header of [computer, phone]) {
      expect(header.getByRole('heading', { level: 1 })).not.toHaveAttribute('lang');
    }
  });

  // Each pair of a language with a catalog and another: the title is in the
  // signup's, the header around it in the organizer's.
  it.each(
    CATALOG_LOCALES.flatMap((organizer) =>
      CATALOG_LOCALES.filter((signup) => signup !== organizer).map((signup) => [organizer, signup]),
    ),
  )(
    'is marked with the signup’s language on both headers, organizer %s, signup %s',
    (organizer, signup) => {
      const { computer, phone } = renderHeader('open', SPOTS, undefined, organizer, signup);
      for (const header of [computer, phone]) {
        const title = header.getByRole('heading', { level: 1 });
        expect(title).toHaveTextContent('Bake sale helpers');
        expect(title).toHaveAttribute('lang', signup);
      }
      // The header's own words stay unmarked, in the organizer's.
      expect(computer.getByRole('link', { name: /Preview|signup\.preview/ })).not.toHaveAttribute(
        'lang',
      );
    },
  );

  it('is marked in the phone’s More actions sheet too', () => {
    const other = CATALOG_LOCALES.find((locale) => locale !== 'en') ?? 'en';
    const { phone } = renderHeader('open', SPOTS, undefined, 'en', other);
    fireEvent.click(phone.getByRole('button', { name: 'More actions' }));
    const sheet = within(document.body).getByRole('dialog', { name: 'Bake sale helpers' });
    expect(within(sheet).getByText('Bake sale helpers')).toHaveAttribute('lang', other);
  });

  it('isn’t marked in the sheet in the organizer’s language', () => {
    const { phone } = renderHeader('open');
    fireEvent.click(phone.getByRole('button', { name: 'More actions' }));
    const sheet = within(document.body).getByRole('dialog', { name: 'Bake sale helpers' });
    expect(within(sheet).getByRole('heading', { name: 'Bake sale helpers' })).toBeInTheDocument();
    expect(sheet.querySelector('[lang]')).toBeNull();
  });
});

describe.each(TEST_LOCALES)('SignupHeader in %s', (locale) => {
  const words = (key: string) => `organizer.${key} in ${locale}`;

  it('takes a draft’s words from the catalog in that language', () => {
    const { computer, phone, bar } = renderHeader('draft', null, undefined, locale);
    expect(computer.getByText(words('status.draft'))).toBeInTheDocument();
    expect(computer.getByText(words('signup.draftLine'))).toBeInTheDocument();
    expect(computer.getByText(words('signup.draftHowPeopleSignUp'))).toBeInTheDocument();
    expect(computer.getByRole('link', { name: words('signup.preview') })).toBeInTheDocument();
    expect(
      computer.getByRole('button', { name: words('signup.publish.label') }),
    ).toBeInTheDocument();
    expect(phone.getByText(words('signup.draftLine'))).toBeInTheDocument();
    expect(phone.getByText(words('signup.draftHowPeopleSignUp'))).toBeInTheDocument();
    expect(phone.getByRole('button', { name: words('signup.moreActions') })).toBeInTheDocument();
    expect(
      within(bar!).getByRole('button', { name: words('signup.publish.label') }),
    ).toBeInTheDocument();
  });

  it('takes an open or closed signup’s words from the catalog in that language', () => {
    const open = renderHeader('open', SPOTS, undefined, locale);
    expect(open.computer.getByText(words('status.open'))).toBeInTheDocument();
    expect(open.computer.getByText(words('signup.spots.line'))).toBeInTheDocument();
    expect(
      open.computer.getByRole('button', { name: words('signup.moreActions') }),
    ).toBeInTheDocument();

    const closed = renderHeader('closed', SPOTS, undefined, locale);
    expect(
      closed.computer.getByRole('button', { name: words('signup.reopen.action') }),
    ).toBeInTheDocument();
  });

  it('takes Run it again’s words from the catalog in that language', () => {
    const { computer, phone } = renderFinished('closed', locale);
    expect(computer.getByRole('link', { name: words('signup.runAgain') })).toBeInTheDocument();
    fireEvent.click(phone.getByRole('button', { name: words('signup.moreActions') }));
    const sheet = within(document.body).getByRole('dialog');
    expect(within(sheet).getByRole('link', { name: words('signup.runAgain') })).toBeInTheDocument();
  });

  it('takes Share’s and the public link’s words from the catalog in that language', () => {
    const { computer, phone, bar } = renderHeader('open', SPOTS, undefined, locale);
    for (const header of [computer, phone]) {
      expect(header.getByText(words('share.chip.label'))).toBeInTheDocument();
      expect(header.getByRole('button', { name: words('share.chip.copy') })).toHaveAttribute(
        'title',
        words('share.chip.copyTip'),
      );
      expect(header.getByRole('link', { name: words('share.chip.open') })).toHaveAttribute(
        'title',
        words('share.chip.openTip'),
      );
    }
    expect(computer.getByRole('button', { name: words('share.button') })).toBeInTheDocument();
    expect(within(bar!).getByRole('button', { name: words('share.button') })).toBeInTheDocument();
  });
});
