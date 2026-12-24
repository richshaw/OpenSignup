// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { CatalogLocale } from '@/i18n/config';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { getTranslator } from '@/i18n/translator';
import { ok } from '@/lib/result';
import { formatSlotDate } from '@/lib/slot-label';
import type { HeldNext } from '@/services/site-rules';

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

// The site's own page for a held sign-up, null but where a test sets one.
const site = vi.hoisted(() => ({ next: null as HeldNext | null }));
vi.mock('@/site/held-next', () => ({
  get heldNext() {
    return site.next;
  },
}));

/** The slot's name as the services give it: its date read in `locale`. */
const slotNameIn = (locale: CatalogLocale) => `Juice · ${formatSlotDate('2027-05-03', locale)}`;

const services = vi.hoisted(() => ({
  editLimitsForCommitment: vi.fn(),
  cancelledCommitmentState: vi.fn(),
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

const { default: CommitmentEditPage, generateMetadata } = await import('./page');

async function renderPage() {
  render(
    await CommitmentEditPage({
      params: Promise.resolve({ slug: 'snack-duty', id: 'com_1' }),
      searchParams: Promise.resolve({ token: 'tok' }),
    }),
  );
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
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(reload).toHaveBeenCalledOnce();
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
