// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CatalogLocale } from '@/i18n/config';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { getTranslator } from '@/i18n/translator';
import { ok } from '@/lib/result';
import { formatSlotDate } from '@/lib/slot-label';
import type { EditPage, HeldNext } from '@/services/site-rules';

// The sign-up the edit link's token opens, as `getOwnCommitment` gives it,
// the instance's DEFAULT_LOCALE (none unless a test sets one), and the
// language of the signup the path names, which the tab's title reads.
const request = vi.hoisted(() => ({
  status: 'confirmed',
  participantEmail: 'pat@example.com' as string | null,
  signupLocale: null as string | null,
  instanceDefault: undefined as string | undefined,
  pathLocale: 'en',
  closed: false,
  state: { movedTo: null as string | null, removed: false, released: false, slot: 'open' },
  /** This browser's other sign-ups on the signup, as its cookie finds them. */
  remembered: [] as Record<string, unknown>[],
}));
vi.mock('../../remembered-sign-ups', () => ({
  rememberedSignUps: async () => request.remembered,
}));

// The site's own page for a held sign-up, and what the site adds to this page,
// null but where a test sets them, and what is logged when either fails.
const site = vi.hoisted(() => ({
  next: null as HeldNext | null,
  editPage: null as EditPage | null,
}));
vi.mock('@/site/held-next', () => ({
  get heldNext() {
    return site.next;
  },
}));
vi.mock('@/site/edit-page', () => ({
  get editPage() {
    return site.editPage;
  },
}));
const log = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('@/lib/log', () => ({ log }));

/** The slot's name as the services give it: its date read in `locale`. */
const slotNameIn = (locale: CatalogLocale) => `Juice · ${formatSlotDate('2027-05-03', locale)}`;

const services = vi.hoisted(() => ({
  editLimitsForCommitment: vi.fn(),
  cancelledCommitmentState: vi.fn(),
  getSlotAndSignupRows: vi.fn(),
}));
vi.mock('@/services/commitments', () => ({
  ACTIVE_COMMITMENT_STATUSES: ['confirmed', 'tentative', 'waitlist'],
  getOwnCommitment: async () =>
    ok({
      id: 'com_1',
      signupId: 'sig_1',
      slotId: 'slot_1',
      workspaceId: 'ws_1',
      participantId: 'par_1',
      position: 5,
      status: request.status,
      quantity: 1,
      notes: '',
      participantName: 'Pat Example',
      participantEmail: request.participantEmail,
      signupSlug: 'snack-duty',
      signupLocale: request.signupLocale,
    }),
  editLimitsForCommitment: services.editLimitsForCommitment,
  cancelledCommitmentState: services.cancelledCommitmentState,
  getSlotAndSignupRows: services.getSlotAndSignupRows,
}));
// English from the catalog; any other language answers with the key it was
// asked for and the language (`getTestServerTranslator`).
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => request.instanceDefault,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));
vi.mock('../../signup-locale', () => ({ requestedSignupLocale: async () => request.pathLocale }));
vi.mock('@/db/client', () => ({ getDb: () => ({}) }));
// A moved sign-up's link: its token, and the site's address.
vi.mock('@/lib/token', () => ({ editTokenFor: (id: string) => `token-for-${id}` }));
vi.mock('@/lib/links', async (importOriginal) => {
  const links = await importOriginal<typeof import('@/lib/links')>();
  return {
    ...links,
    commitmentEditUrl: (slug: string, id: string, token: string) =>
      `https://signup.example${links.commitmentEditPath(slug, id, token)}`,
  };
});
vi.mock('@/lib/view-tracker', () => ({
  recordEditLinkFollowed: vi.fn(),
  trackAfterResponse: async () => {},
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: () => {
    throw new Error('NEXT_REDIRECT');
  },
  // The edit form's.
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

services.editLimitsForCommitment.mockImplementation(
  async (_db: unknown, _c: unknown, locale: CatalogLocale) => ({
    maxQuantity: 4,
    closed: request.closed,
    slotName: slotNameIn(locale),
  }),
);
services.cancelledCommitmentState.mockImplementation(
  async (_db: unknown, _c: unknown, locale: CatalogLocale) => ({
    ...request.state,
    slotName: slotNameIn(locale),
  }),
);

const ROWS = { slot: { id: 'slot_1' }, signup: { id: 'sig_1', title: 'Snack duty' } };
services.getSlotAndSignupRows.mockImplementation(async () => ROWS);

const { default: CommitmentEditPage, generateMetadata } = await import('./page');

async function renderPage() {
  render(
    await CommitmentEditPage({
      params: Promise.resolve({ slug: 'snack-duty', id: 'com_1' }),
      searchParams: Promise.resolve({ token: 'tok' }),
    }),
  );
}

/** Whether the page loads again when the browser's Back button restores it. */
function reloadsWhenRestored() {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  return reload.mock.calls.length > 0;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  request.status = 'confirmed';
  request.participantEmail = 'pat@example.com';
  request.signupLocale = null;
  request.instanceDefault = undefined;
  request.pathLocale = 'en';
  request.closed = false;
  request.state = { movedTo: null, removed: false, released: false, slot: 'open' };
  request.remembered = [];
  site.next = null;
  site.editPage = null;
  vi.unstubAllGlobals();
});

// The language comes from the signup the token was checked against, by the
// rule the signup's own page uses (`localeOfSignup`), so the edit page reads a
// slot's date as that page does, and its words are that language's.
describe("the edit page in its signup's language", () => {
  it("reads the slot's date in the signup's language, and marks the page with it", async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    request.signupLocale = OTHER_LOCALE;
    await renderPage();
    expect(services.editLimitsForCommitment).toHaveBeenCalledWith(
      {},
      expect.anything(),
      OTHER_LOCALE,
    );
    expect(screen.getByText(slotNameIn(OTHER_LOCALE))).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('lang', OTHER_LOCALE);
  });

  it("stays English for a stored language that hasn't shipped", async () => {
    shipOnlyEnglish();
    request.signupLocale = OTHER_LOCALE;
    await renderPage();
    expect(services.editLimitsForCommitment).toHaveBeenCalledWith({}, expect.anything(), 'en');
    expect(screen.getByText(slotNameIn('en'))).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('lang', 'en');
  });

  it("takes the instance's language for a signup with none, once it has shipped", async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    request.instanceDefault = OTHER_LOCALE;
    await renderPage();
    expect(services.editLimitsForCommitment).toHaveBeenCalledWith(
      {},
      expect.anything(),
      OTHER_LOCALE,
    );
    expect(screen.getByRole('main')).toHaveAttribute('lang', OTHER_LOCALE);
  });

  it("names a cancelled sign-up's slot in the signup's language", async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    request.signupLocale = OTHER_LOCALE;
    request.status = 'cancelled';
    await renderPage();
    expect(services.cancelledCommitmentState).toHaveBeenCalledWith(
      {},
      expect.anything(),
      OTHER_LOCALE,
    );
    expect(screen.getByText(slotNameIn(OTHER_LOCALE))).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('lang', OTHER_LOCALE);
  });
});

describe('the edit page’s words', () => {
  it('reads as before in English', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Your spot$/);
    expect(screen.getByRole('link', { name: '← Back to signup' })).toHaveAttribute(
      'href',
      '/s/snack-duty',
    );
    expect(
      screen.getByText("You're editing this as Pat Example (pat@example.com)."),
    ).toBeInTheDocument();
    // The form, in the page's language.
    expect(screen.getByLabelText('Your name')).toHaveValue('Pat Example');
    expect(screen.getByText('You can have up to 4 spots on this slot.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel signup' })).toBeInTheDocument();
  });

  it('leaves the address out when the sign-up has none', async () => {
    request.participantEmail = null;
    await renderPage();
    expect(screen.getByText("You're editing this as Pat Example.")).toBeInTheDocument();
  });

  it('says what still works once sign-ups have closed', async () => {
    request.closed = true;
    await renderPage();
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent(
      "ClosedYou can't add more spots now, but you can still change your details, give spots back, or cancel.",
    );
  });

  it('says a held spot isn’t final yet, over the same form without its quantity', async () => {
    request.status = 'tentative';
    await renderPage();
    expect(screen.getByRole('status')).toHaveTextContent(
      /^This spot is held for youIt isn't final yet\.$/,
    );
    expect(screen.getByLabelText('Your name')).toHaveValue('Pat Example');
    expect(screen.queryByLabelText('Spots')).toBeNull();
    expect(screen.queryByText(/You can have up to/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel signup' })).toBeInTheDocument();
  });

  it('links a held spot to the site’s own page for it, where there is one', async () => {
    site.next = ({ slug, commitmentId, editToken }) =>
      `/s/${slug}/waiver/${commitmentId}?token=${editToken}`;
    request.status = 'tentative';
    await renderPage();
    const notice = screen.getByRole('status');
    expect(within(notice).getByRole('link', { name: 'Finish' })).toHaveAttribute(
      'href',
      '/s/snack-duty/waiver/com_1?token=tok',
    );
    // The form under it still works.
    expect(screen.getByRole('button', { name: 'Cancel signup' })).toBeInTheDocument();

    // Back from there, the notice may be out of date.
    expect(reloadsWhenRestored()).toBe(true);
  });

  it('has no such link for a sign-up that is final, and the site isn’t asked for one', async () => {
    const asked = vi.fn(() => '/waiver');
    site.next = asked;
    await renderPage();
    expect(screen.queryByRole('link', { name: 'Finish' })).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  // The Closed banner says spots can be given back, which a held one can't.
  it('says only that it’s held once sign-ups have closed', async () => {
    request.status = 'tentative';
    request.closed = true;
    await renderPage();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('This spot is held for you');
  });

  it('takes the held notice from the catalog in the signup’s language', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    request.signupLocale = OTHER_LOCALE;
    request.status = 'tentative';
    site.next = () => '/waiver';
    await renderPage();
    expect(screen.getByRole('status')).toHaveTextContent(
      `participant.editPage.heldBanner.title in ${OTHER_LOCALE}participant.editPage.heldBanner.body in ${OTHER_LOCALE}`,
    );
    expect(
      screen.getByRole('link', {
        name: `participant.editPage.heldBanner.finish in ${OTHER_LOCALE}`,
      }),
    ).toBeInTheDocument();
  });

  it('takes every line from the catalog in the signup’s language', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    request.signupLocale = OTHER_LOCALE;
    request.closed = true;
    await renderPage();
    const main = screen.getByRole('main');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      `participant.editPage.title in ${OTHER_LOCALE}`,
    );
    expect(
      screen.getByRole('link', { name: `participant.editPage.back in ${OTHER_LOCALE}` }),
    ).toBeVisible();
    expect(
      screen.getByText(`participant.editPage.editingAsWithEmail in ${OTHER_LOCALE}`),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      `participant.editPage.closedBanner.title in ${OTHER_LOCALE}participant.editPage.closedBanner.body in ${OTHER_LOCALE}`,
    );
    // The form's messages are the signup's language's, from its catalog.
    const strict = {
      onError: (error: Error) => {
        throw error;
      },
    };
    const fields = getTranslator(OTHER_LOCALE, 'participant.fields', strict);
    const form = getTranslator(OTHER_LOCALE, 'participant.editForm', strict);
    expect(screen.getByLabelText(fields('name'))).toHaveValue('Pat Example');
    expect(screen.getByText(form('spotsMax', { max: 4 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: form('save') })).toBeInTheDocument();
    expect(main).not.toHaveTextContent(
      /Your spot|Back to|You're editing|Closed|You can|Save|Cancel/,
    );
  });

  it('names the sign-up without an address in the signup’s language too', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    request.signupLocale = OTHER_LOCALE;
    request.participantEmail = null;
    await renderPage();
    expect(
      screen.getByText(`participant.editPage.editingAs in ${OTHER_LOCALE}`),
    ).toBeInTheDocument();
  });
});

describe('the other sign-ups this browser has on the slot', () => {
  const signUp = (id: string, position: number, over: Record<string, unknown> = {}) => ({
    id,
    slotId: 'slot_1',
    position,
    quantity: 1,
    participantName: 'Pat Example',
    editUrl: `/s/snack-duty/c/${id}?token=${id}`,
    ...over,
  });

  it('links each one, numbered in the order they were made', async () => {
    request.remembered = [
      signUp('com_0', 2),
      signUp('com_1', 5),
      signUp('com_2', 9, { quantity: 2, participantName: 'Robin Example' }),
      signUp('com_3', 1, { slotId: 'slot_2' }),
    ];
    await renderPage();
    expect(
      screen.getByText(
        'This is number 2 of your 3 sign-ups for this slot. To change or cancel another, open it:',
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Number 1: Pat Example, 1 spot' })).toHaveAttribute(
      'href',
      '/s/snack-duty/c/com_0?token=com_0',
    );
    expect(screen.getByRole('link', { name: 'Number 3: Robin Example, 2 spots' })).toHaveAttribute(
      'href',
      '/s/snack-duty/c/com_2?token=com_2',
    );
  });

  it('says nothing when there are none', async () => {
    request.remembered = [signUp('com_1', 5), signUp('com_3', 1, { slotId: 'slot_2' })];
    await renderPage();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByText(/sign-ups for this slot/)).toBeNull();
  });
});

describe('the cancelled page’s words', () => {
  it.each([
    ['open', "There's still room if you want to sign up again."],
    ['full', 'The slot has filled up since.'],
    ['slotClosed', 'The slot has closed.'],
    ['signupClosed', 'The signup has closed.'],
  ])('reads as before in English for a slot that is %s', async (slot, body) => {
    request.status = 'cancelled';
    request.state = { movedTo: null, removed: false, released: false, slot };
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Your spot was cancelled');
    expect(screen.getByText(body)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the signup' })).toHaveAttribute(
      'href',
      '/s/snack-duty',
    );
  });

  it('says the spot is no longer held when the site let it go, and whether it’s open', async () => {
    request.status = 'cancelled';
    request.state = { movedTo: null, removed: false, released: true, slot: 'open' };
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      "We're no longer holding this spot",
    );
    expect(
      screen.getByText("There's still room if you want to sign up again."),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your spot was cancelled')).toBeNull();
  });

  it('reads as before in English when the organizer took them off', async () => {
    request.status = 'cancelled';
    request.state = { movedTo: null, removed: true, released: false, slot: 'open' };
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'The organizer took you off this slot',
    );
    expect(
      screen.getByText('If you think this is a mistake, contact the organizer.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the signup' })).toBeVisible();
  });

  it('reads as before in English when the sign-up moved, and links to the new one', async () => {
    request.status = 'cancelled';
    request.state = { movedTo: 'com_2', removed: false, released: false, slot: 'open' };
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Your spot moved to another slot',
    );
    expect(
      screen.getByText("You're still signed up. Use the link below to see or change it."),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See your new spot' })).toHaveAttribute(
      'href',
      'https://signup.example/s/snack-duty/c/com_2?token=token-for-com_2',
    );
  });

  it('takes its words from the catalog in the signup’s language', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    request.signupLocale = OTHER_LOCALE;
    request.status = 'cancelled';
    request.state = { movedTo: null, removed: false, released: false, slot: 'full' };
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      `participant.cancelledPage.title in ${OTHER_LOCALE}`,
    );
    expect(
      screen.getByText(`participant.cancelledPage.full in ${OTHER_LOCALE}`),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: `participant.cancelledPage.back in ${OTHER_LOCALE}` }),
    ).toBeVisible();

    cleanup();
    request.state = { movedTo: 'com_2', removed: false, released: false, slot: 'open' };
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      `participant.cancelledPage.moved.title in ${OTHER_LOCALE}`,
    );
    expect(
      screen.getByRole('link', { name: `participant.cancelledPage.moved.link in ${OTHER_LOCALE}` }),
    ).toBeVisible();
  });
});

describe('what a site adds to the page', () => {
  /** One of each part, so a test sees where each shows, and where it doesn't. */
  const everyPart = vi.fn<EditPage>(async () => ({
    above: <p>Bring your signed waiver.</p>,
    beforeCancel: 'Your locker goes to someone else.',
    cancelLabel: 'Give up my place',
    lockQuantity: true,
    below: <a href="/waiver/com_1">See your waiver</a>,
    cancelled: 'Your locker is free again.',
  }));

  /** Whether `first` comes before `second` on the page. */
  const isBefore = (first: Element, second: Element) =>
    (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  it('reads nothing for it on a site that adds nothing', async () => {
    await renderPage();
    expect(services.getSlotAndSignupRows).not.toHaveBeenCalled();
    expect(reloadsWhenRestored()).toBe(false);
  });

  it('is asked with the sign-up, its token, its slot and signup, and the language', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    request.signupLocale = OTHER_LOCALE;
    site.editPage = everyPart;
    await renderPage();
    expect(everyPart).toHaveBeenCalledExactlyOnceWith(
      {},
      {
        commitment: expect.objectContaining({ id: 'com_1', status: 'confirmed', quantity: 1 }),
        editToken: 'tok',
        ...ROWS,
        locale: OTHER_LOCALE,
      },
    );
  });

  it('shows each part in its place around the form, and leaves out the quantity', async () => {
    site.editPage = everyPart;
    await renderPage();
    const above = screen.getByText('Bring your signed waiver.');
    const name = screen.getByLabelText('Your name');
    const cancel = screen.getByRole('button', { name: 'Give up my place' });
    const below = screen.getByRole('link', { name: 'See your waiver' });
    expect(isBefore(above, name)).toBe(true);
    expect(isBefore(name, cancel)).toBe(true);
    expect(isBefore(cancel, below)).toBe(true);
    expect(cancel).toHaveAccessibleDescription('Your locker goes to someone else.');
    expect(screen.queryByRole('button', { name: 'Cancel signup' })).toBeNull();
    expect(screen.queryByLabelText('Spots')).toBeNull();
    expect(screen.queryByText(/You can have up to/)).toBeNull();
    expect(screen.queryByText('Your locker is free again.')).toBeNull();
  });

  it('keeps its line, and OpenSignup’s own question, once Cancel is pressed', async () => {
    site.editPage = everyPart;
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Give up my place' }));
    const question = screen.getByRole('alertdialog', { name: 'Confirm cancellation' });
    expect(question).toHaveTextContent('Cancel this signup?');
    expect(question).toHaveAccessibleDescription('Your locker goes to someone else.');
    expect(screen.getByText('Your locker goes to someone else.')).toBeInTheDocument();
  });

  it('shows its words above the form in place of the held notice', async () => {
    request.status = 'tentative';
    site.next = () => '/waiver';
    site.editPage = everyPart;
    await renderPage();
    expect(screen.getByText('Bring your signed waiver.')).toBeInTheDocument();
    expect(screen.queryByText('This spot is held for you')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Finish' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Give up my place' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See your waiver' })).toBeInTheDocument();
  });

  // Its words can link to a page of the site's, where a held sign-up may be
  // confirmed or its line come to say something else.
  it.each(['tentative', 'confirmed'])(
    'loads again when Back restores it, for a %s sign-up',
    async (status) => {
      request.status = status;
      site.editPage = async () => ({ above: <a href="/waiver/com_1">Sign your waiver</a> });
      await renderPage();
      expect(screen.getByRole('link', { name: 'Sign your waiver' })).toBeInTheDocument();
      expect(reloadsWhenRestored()).toBe(true);
    },
  );

  it('keeps the held notice when it has nothing to show above the form', async () => {
    request.status = 'tentative';
    site.editPage = async () => ({ below: 'See you there.' });
    await renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('This spot is held for you');
    expect(screen.getByText('See you there.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel signup' })).toBeInTheDocument();
  });

  it('shows its words with the Closed notice, unless the quantity is locked', async () => {
    request.closed = true;
    site.editPage = async () => ({ above: 'Bring your signed waiver.' });
    await renderPage();
    expect(screen.getByText('Bring your signed waiver.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Closed');

    // It says spots can be given back, which they then can't.
    cleanup();
    site.editPage = async () => ({ lockQuantity: true });
    await renderPage();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each([
    ['cancelled', { removed: false, released: false }],
    ['removed by an organizer', { removed: true, released: false }],
    ['no longer held', { removed: false, released: true }],
  ])('shows only its line for that on the page of a sign-up that is %s', async (_, how) => {
    request.status = 'cancelled';
    request.state = { movedTo: null, slot: 'open', ...how };
    site.editPage = everyPart;
    await renderPage();
    expect(everyPart.mock.calls[0]![1].commitment.status).toBe('cancelled');
    const line = screen.getByText('Your locker is free again.');
    expect(isBefore(line, screen.getByRole('link', { name: 'Back to the signup' }))).toBe(true);
    expect(screen.queryByText('Bring your signed waiver.')).toBeNull();
    expect(screen.queryByRole('link', { name: 'See your waiver' })).toBeNull();
  });

  it('isn’t asked about a sign-up that moved, which isn’t cancelled to its person', async () => {
    request.status = 'cancelled';
    request.state = { movedTo: 'com_2', removed: false, released: false, slot: 'open' };
    site.editPage = everyPart;
    await renderPage();
    expect(everyPart).not.toHaveBeenCalled();
  });

  it('is the page as it was when the site answers null', async () => {
    site.editPage = async () => null;
    await renderPage();
    expect(screen.getByLabelText('Spots')).toHaveValue(1);
    expect(screen.getByRole('button', { name: 'Cancel signup' })).toBeInTheDocument();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('logs an error of the site’s, and lets the person cancel all the same', async () => {
    const fetch = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    const failure = new Error('the waiver table is gone');
    site.editPage = async () => {
      throw failure;
    };
    await renderPage();
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      { err: failure, commitmentId: 'com_1' },
      expect.stringContaining('edit page'),
    );
    expect(screen.getByLabelText('Spots')).toHaveValue(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel signup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('com_1'),
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );

    // The cancelled page does without its line too.
    cleanup();
    request.status = 'cancelled';
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Your spot was cancelled');
  });

  it('does without it when its own reading fails', async () => {
    services.getSlotAndSignupRows.mockRejectedValueOnce(new Error('connection lost'));
    site.editPage = everyPart;
    await renderPage();
    expect(everyPart).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Cancel signup' })).toBeInTheDocument();
  });

  it.each([
    ['message', (editToken: string) => new Error(`no page at /waiver?token=${editToken}`)],
    [
      'cause',
      (editToken: string) => new Error('no page', { cause: { url: `?token=${editToken}` } }),
    ],
  ])('never logs the edit token from an error’s %s', async (_, failure) => {
    site.editPage = async (_db, { editToken }) => {
      throw failure(editToken);
    };
    render(
      await CommitmentEditPage({
        params: Promise.resolve({ slug: 'snack-duty', id: 'com_1' }),
        searchParams: Promise.resolve({ token: 'secret-edit-token' }),
      }),
    );
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      { err: 'left out: the edit token is in it', commitmentId: 'com_1' },
      expect.any(String),
    );
  });
});

// The tab's title: from the path's signup, which is the token's whenever the
// page shows (a wrong slug is redirected), without a statement of its own.
describe('the edit page’s title', () => {
  it('is “Your spot” in English', async () => {
    expect(await generateMetadata()).toEqual({ title: 'Your spot' });
  });

  it('is the catalog’s in the language of the signup the path names', async () => {
    request.pathLocale = OTHER_LOCALE;
    expect((await generateMetadata()).title).toBe(`participant.editPage.title in ${OTHER_LOCALE}`);
  });
});
