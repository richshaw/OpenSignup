// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { OTHER_LANGUAGE, OTHER_LOCALE, TEST_LOCALES } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { serviceError } from '@/lib/errors';
import { err, ok } from '@/lib/result';
import { INSTANCE_NAME } from '@/lib/site-config';
import { openGraphLocale } from '@/i18n/config';
import { serializeReturningCommits } from '@/lib/returning-participant';
import { formatSlotDate } from '@/lib/slot-label';
import type { HeldNext, SignupPage } from '@/services/site-rules';
import { findDraftForOrganizer } from '@/services/signups';

// The signup at the slug as stored, or null for none, the instance's
// DEFAULT_LOCALE (none unless a test sets one), and who is looking (a visitor
// unless a test signs an organizer in).
const request = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  instanceDefault: undefined as string | undefined,
  actor: { kind: 'anonymous' } as Record<string, unknown>,
  /** The language stored on the signed-in organizer's account. */
  organizerLocale: null as string | null,
}));
// The site's own page for a held sign-up and its own lines on this page, null
// but where a test sets one.
const site = vi.hoisted(() => ({
  next: null as HeldNext | null,
  page: null as SignupPage | null,
}));
vi.mock('@/site/signup-page', () => ({
  get signupPage() {
    return site.page;
  },
}));
vi.mock('@/site/held-next', () => ({
  get heldNext() {
    return site.next;
  },
}));
// English from the catalog; any other language answers each key with where
// it was asked for ("participant.signupPage.title in sv"), so a test sees which
// text is asked for in it.
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => request.instanceDefault,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

// The cached loaders, answering as `getSignupRowBySlug` and `getPublicSignup`
// do: a draft or an archived signup is `not_found` with `received`, and only
// an open one comes with its fields and slots.
const FIELDS = [{ id: 'fld_1', ref: 'date', label: 'Date', fieldType: 'date', sortOrder: 0 }];
const SLOTS = [
  {
    id: 'slot_1',
    ref: 'slot_1',
    values: { date: '2026-05-17' },
    slotAt: null,
    capacity: 2,
    status: 'open',
  },
];
vi.mock('@/services/signups.cached', () => ({
  loadSignupRowBySlug: async () => request.row,
  loadPublicSignup: async () => {
    const row = request.row;
    if (!row) return err(serviceError('not_found', 'signup not found'));
    if (row.status === 'draft' || row.status === 'archived') {
      return err(serviceError('not_found', 'not shown', { received: row.status }));
    }
    return ok({ ...row, fields: FIELDS, slots: SLOTS, committedBySlot: {}, heldBySlot: {} });
  },
}));

// The returning-participant cookie, and the sign-ups it finds: none unless a
// test remembers some.
const remembered = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  signUps: [] as Record<string, unknown>[],
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => (remembered.cookie === undefined ? undefined : { value: remembered.cookie }),
  }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  permanentRedirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
  // The commit dialog's.
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/auth/session', () => ({
  getOrganizerSession: async () =>
    request.actor.kind === 'organizer' ? { locale: request.organizerLocale } : null,
  toActor: () => request.actor,
}));
vi.mock('@/db/client', () => ({ getDb: () => ({}) }));
vi.mock('@/services/commitments', () => ({
  getOwnCommitmentsForSignup: async (
    _db: unknown,
    _signupId: string,
    items: { commitmentId: string }[],
  ) => remembered.signUps.filter((s) => items.some((i) => i.commitmentId === s.id)),
}));
vi.mock('@/lib/links', async (importOriginal) => {
  const links = await importOriginal<typeof import('@/lib/links')>();
  return { ...links, commitmentEditUrl: links.commitmentEditPath };
});
vi.mock('@/services/signups', () => ({ findDraftForOrganizer: vi.fn() }));
// What the page asked to record of the visit.
const tracked = vi.hoisted(() => vi.fn());
vi.mock('@/lib/view-tracker', () => ({
  recordPublicView: vi.fn(),
  trackAfterResponse: async (_record: unknown, args: unknown) => tracked(args),
}));

const { default: PublicSignupPage, generateMetadata } = await import('./page');

const params = {
  params: Promise.resolve({ slug: 'snack-duty' }),
  searchParams: Promise.resolve({}),
};

function storeSignup(over: Record<string, unknown>) {
  request.row = {
    id: 'sig_1',
    slug: 'snack-duty',
    workspaceId: 'ws_1',
    title: 'Snack duty',
    description: 'Fruit for the team',
    status: 'open',
    closesAt: null,
    deletedAt: null,
    settings: {},
    ...over,
  };
}

async function renderPage() {
  render(await PublicSignupPage(params));
}

const OTHER_DATE = formatSlotDate('2026-05-17', OTHER_LOCALE)!;
const ENGLISH_DATE = formatSlotDate('2026-05-17', 'en')!;

/** Signs in an organizer of the signup's workspace. */
function signInItsOrganizer() {
  request.actor = {
    kind: 'organizer',
    id: 'org_1',
    email: 'pat@example.com',
    workspaceIds: ['ws_1'],
    workspaceRoles: { ws_1: 'owner' },
  };
}

/** Where the mocked translator says text in the other language was asked for. */
const inOther = (key: string) => `participant.signupPage.${key} in ${OTHER_LOCALE}`;

afterEach(() => {
  cleanup();
  request.row = null;
  request.instanceDefault = undefined;
  request.actor = { kind: 'anonymous' };
  request.organizerLocale = null;
  site.next = null;
  site.page = null;
  vi.unstubAllGlobals();
  vi.mocked(findDraftForOrganizer).mockReset();
  tracked.mockReset();
  remembered.cookie = undefined;
  remembered.signUps = [];
});

describe('the public signup page, in its signup’s language', () => {
  it(`reads a ${OTHER_LANGUAGE} signup’s dates in ${OTHER_LANGUAGE}, and marks the page so`, async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    storeSignup({ settings: { locale: OTHER_LOCALE } });
    await renderPage();
    expect(screen.getByRole('main')).toHaveAttribute('lang', OTHER_LOCALE);
    expect(screen.getByText(OTHER_DATE)).toBeInTheDocument();
    expect(screen.queryByText(ENGLISH_DATE)).toBeNull();
  });

  it('leaves an English signup as it was', async () => {
    storeSignup({ settings: { locale: 'en' } });
    await renderPage();
    expect(screen.getByRole('main')).toHaveAttribute('lang', 'en');
    expect(screen.getByText(ENGLISH_DATE)).toBeInTheDocument();
  });

  // As the Settings tab shows it: the choice there is the language here.
  it('reads a stored language that hasn’t shipped as the instance’s', async () => {
    shipOnlyEnglish();
    storeSignup({ settings: { locale: OTHER_LOCALE } });
    await renderPage();
    expect(screen.getByRole('main')).toHaveAttribute('lang', 'en');
    expect(screen.getByText(ENGLISH_DATE)).toBeInTheDocument();

    cleanup();
    ship('participant', ['en', OTHER_LOCALE]);
    request.instanceDefault = OTHER_LOCALE;
    storeSignup({ settings: { locale: 'de' } });
    await renderPage();
    expect(screen.getByRole('main')).toHaveAttribute('lang', OTHER_LOCALE);
    expect(screen.getByText(OTHER_DATE)).toBeInTheDocument();
  });

  it.each([
    ['a draft', 'draft'],
    ['an archived signup', 'archived'],
  ])('tells a visitor about %s in its language, and nothing else of it', async (_, status) => {
    ship('participant', ['en', OTHER_LOCALE]);
    storeSignup({
      status,
      title: 'Secret plans',
      description: 'Not for visitors',
      settings: { locale: OTHER_LOCALE },
    });
    await renderPage();
    expect(screen.getByRole('main')).toHaveAttribute('lang', OTHER_LOCALE);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(inOther(`${status}.title`));
    expect(screen.getByText(inOther(`${status}.body`))).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Secret plans|Not for visitors/);
  });

  it.each([
    [
      'draft',
      "This signup isn't ready yet",
      "The organizer hasn't published it yet. This link will work once they do, so check back later.",
    ],
    [
      'archived',
      'This signup is no longer available',
      'The organizer has archived this signup. If you need to reach them, ask for a new link.',
    ],
  ])('words an English %s signup’s message as before', async (status, heading, body) => {
    storeSignup({ status });
    await renderPage();
    expect(screen.getByRole('main')).toHaveAttribute('lang', 'en');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(heading);
    expect(screen.getByText(body)).toBeInTheDocument();
  });
});

describe('the organizer’s own text on the public signup page', () => {
  it('tells a draft’s own organizer about it in English, quoting what visitors see', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    signInItsOrganizer();
    vi.mocked(findDraftForOrganizer).mockResolvedValue(ok({ id: 'sig_1' }) as never);
    storeSignup({ status: 'draft', settings: { locale: OTHER_LOCALE } });
    await renderPage();
    expect(screen.getByRole('main')).toHaveAttribute('lang', 'en');
    // The organizer's other pages say it with the same words: Your signups
    // and the signup's header (src/components/signup/header-text.test.ts).
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Only you can see this draft',
    );
    expect(
      screen.getByText(
        `People who open this link see “${inOther('draft.title')}” until you publish it. Renaming the draft gives it a new link, so share it after you publish.`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open your draft' })).toHaveAttribute(
      'href',
      '/app/signups/sig_1/build',
    );
  });

  it('words the own draft’s note as before on an English signup', async () => {
    signInItsOrganizer();
    vi.mocked(findDraftForOrganizer).mockResolvedValue(ok({ id: 'sig_1' }) as never);
    storeSignup({ status: 'draft' });
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Only you can see this draft',
    );
    expect(
      screen.getByText(
        "People who open this link see “This signup isn't ready yet” until you publish it. Renaming the draft gives it a new link, so share it after you publish.",
      ),
    ).toBeInTheDocument();
  });

  // The stand-in translator answers in any language but English with where
  // the text was asked for, so these see which text is in the organizer's.
  it.each(TEST_LOCALES)(
    'tells a draft’s own organizer about it in theirs, %s, marked so',
    async (other) => {
      ship('organizer', ['en', other]);
      signInItsOrganizer();
      request.organizerLocale = other;
      vi.mocked(findDraftForOrganizer).mockResolvedValue(ok({ id: 'sig_1' }) as never);
      storeSignup({ status: 'draft' });
      await renderPage();
      const own = (key: string) => `organizer.publicPage.ownDraft.${key} in ${other}`;
      expect(screen.getByRole('main')).toHaveAttribute('lang', other);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(own('title'));
      expect(screen.getByText(own('body'))).toBeInTheDocument();
      expect(screen.getByRole('link', { name: own('open') })).toHaveAttribute(
        'href',
        '/app/signups/sig_1/build',
      );
    },
  );

  it.each(TEST_LOCALES)(
    'puts the strip in its organizer’s language, %s, over an English signup',
    async (other) => {
      ship('organizer', ['en', other]);
      signInItsOrganizer();
      request.organizerLocale = other;
      storeSignup({});
      await renderPage();
      const strip = screen.getByRole('navigation', {
        name: `organizer.publicPage.strip.label in ${other}`,
      });
      expect(strip).toHaveAttribute('lang', other);
      expect(screen.getByRole('main')).toHaveAttribute('lang', 'en');
    },
  );

  it(`keeps the organizer strip in English over a ${OTHER_LANGUAGE} signup, marked so`, async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    signInItsOrganizer();
    storeSignup({ settings: { locale: OTHER_LOCALE } });
    await renderPage();
    const strip = screen.getByRole('navigation', { name: 'Organizer' });
    expect(strip).toHaveAttribute('lang', 'en');
    expect(strip).toHaveTextContent('Your signup. Only organizers see this bar.');
    expect(screen.getByRole('main')).toHaveAttribute('lang', OTHER_LOCALE);
  });
});

describe('the visit the public signup page records', () => {
  it('says a visitor is not one of its organizers', async () => {
    storeSignup({});
    await renderPage();
    expect(tracked).toHaveBeenCalledWith(
      expect.objectContaining({ signupId: 'sig_1', isOrganizer: false }),
    );
  });

  it('says a member of its workspace is one of its organizers', async () => {
    signInItsOrganizer();
    storeSignup({});
    await renderPage();
    expect(tracked).toHaveBeenCalledWith(
      expect.objectContaining({ signupId: 'sig_1', isOrganizer: true }),
    );
  });

  it("says an organizer of another workspace isn't one", async () => {
    signInItsOrganizer();
    storeSignup({ workspaceId: 'ws_other' });
    await renderPage();
    expect(tracked).toHaveBeenCalledWith(
      expect.objectContaining({ signupId: 'sig_1', isOrganizer: false }),
    );
  });
});

describe('the public signup page’s metadata', () => {
  // No robots here: the layout sets them for every page under it.
  // The page writes the site name into its tab title itself, since it shares
  // its segment with its root layout and so misses the layout's template.
  const tabTitle = (title: string) => ({ absolute: `${title} · ${INSTANCE_NAME}` });

  it('names an English signup’s language for link previews, and nothing else changes', async () => {
    storeSignup({});
    expect(await generateMetadata(params)).toEqual({
      title: tabTitle('Snack duty'),
      description: 'Fruit for the team',
      openGraph: {
        title: 'Snack duty',
        description: 'Fruit for the team',
        type: 'website',
        locale: 'en_US',
      },
      twitter: { card: 'summary', title: 'Snack duty', description: 'Fruit for the team' },
    });
  });

  it(`names a ${OTHER_LANGUAGE} signup’s language as link previews write it`, async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    storeSignup({ settings: { locale: OTHER_LOCALE } });
    const meta = await generateMetadata(params);
    expect(meta.openGraph).toMatchObject({ locale: openGraphLocale(OTHER_LOCALE) });
  });

  it('gives a draft only the plain title, as before', async () => {
    storeSignup({ status: 'draft' });
    expect(await generateMetadata(params)).toEqual({ title: tabTitle('Sign up') });
  });

  it(`gives a ${OTHER_LANGUAGE} draft the plain title in ${OTHER_LANGUAGE}`, async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    storeSignup({ status: 'draft', settings: { locale: OTHER_LOCALE } });
    expect(await generateMetadata(params)).toEqual({ title: tabTitle(inOther('title')) });
  });

  it('describes a signup with no description of its own in its language', async () => {
    storeSignup({ description: '' });
    expect((await generateMetadata(params)).description).toBe(`Sign up via ${INSTANCE_NAME}`);
    ship('participant', ['en', OTHER_LOCALE]);
    storeSignup({ description: '', settings: { locale: OTHER_LOCALE } });
    expect((await generateMetadata(params)).description).toBe(inOther('description'));
  });
});

describe('a signup link with punctuation after it', () => {
  const at = (slug: string) => ({
    params: Promise.resolve({ slug }),
    searchParams: Promise.resolve({}),
  });

  it.each(['snack-duty.', 'snack-duty,', 'snack-duty)', 'snack-duty%E2%80%A6', 'snack-duty…'])(
    'sends %s to the signup’s own address, page and metadata alike',
    async (slug) => {
      storeSignup({});
      await expect(PublicSignupPage(at(slug))).rejects.toThrow('NEXT_REDIRECT /s/snack-duty');
      await expect(generateMetadata(at(slug))).rejects.toThrow('NEXT_REDIRECT /s/snack-duty');
    },
  );

  it('still says an unknown slug is gone, punctuation and all', async () => {
    await expect(PublicSignupPage(at('...'))).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(PublicSignupPage(at('no-such-signup'))).rejects.toThrow('NEXT_NOT_FOUND');
  });
});

describe('a signup link naming a slot, as an embedded signup’s Sign up sends', () => {
  it('opens that slot’s sign-up form as the page loads', async () => {
    storeSignup({});
    render(
      await PublicSignupPage({
        params: Promise.resolve({ slug: 'snack-duty' }),
        searchParams: Promise.resolve({ slot: 'slot_1' }),
      }),
    );
    expect(await screen.findByRole('dialog', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('opens nothing when the parameter is repeated, rather than guess which', async () => {
    storeSignup({});
    render(
      await PublicSignupPage({
        params: Promise.resolve({ slug: 'snack-duty' }),
        searchParams: Promise.resolve({ slot: ['slot_1', 'slot_1'] }),
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('a held sign-up on a site with a page of its own for it (src/site/held-next.ts)', () => {
  const waiver: HeldNext = ({ slug, commitmentId, editToken }) =>
    `/s/${slug}/waiver/${commitmentId}?token=${editToken}`;

  /** The visitor holds one sign-up here, with this status. */
  function signedUp(status: string) {
    storeSignup({});
    remembered.signUps = [{ id: 'com_1', slotId: 'slot_1', status }];
    remembered.cookie = serializeReturningCommits([
      { commitmentId: 'com_1', token: 'tok-1', signupId: 'sig_1' },
    ]);
  }

  /** Whether the page loads again when the browser restores it. */
  function reloadsWhenRestored(persisted = true) {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }));
    return reload.mock.calls.length > 0;
  }

  it('is linked to that page from its bar', async () => {
    site.next = waiver;
    signedUp('tentative');
    await renderPage();
    expect(screen.getByRole('link', { name: 'Finish' })).toHaveAttribute(
      'href',
      '/s/snack-duty/waiver/com_1?token=tok-1',
    );
  });

  it('has no link when the site answers with an address elsewhere', async () => {
    site.next = () => '//example.com/waiver';
    signedUp('tentative');
    await renderPage();
    expect(screen.getByText(/holding your spot/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Finish' })).toBeNull();
  });

  it('is only held, with no link, on a site with no such page', async () => {
    signedUp('tentative');
    await renderPage();
    expect(screen.getByText(/holding your spot/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Finish' })).toBeNull();
  });

  it('has no link once it is final, and the site isn’t asked for one', async () => {
    const asked = vi.fn(waiver);
    site.next = asked;
    signedUp('confirmed');
    await renderPage();
    expect(screen.queryByRole('link', { name: 'Finish' })).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  // Back from the site's page: the sheet left from is still busy, and the bar
  // knows nothing of what happened there. Someone just signed up had no bar.
  it('loads the page again when the browser restores it, and only then', async () => {
    site.next = waiver;
    storeSignup({});
    await renderPage();
    expect(reloadsWhenRestored(false)).toBe(false);
    expect(reloadsWhenRestored()).toBe(true);
    cleanup();
    expect(reloadsWhenRestored()).toBe(false);
  });

  it("does so for a link of the site's own on the bar, with no such page", async () => {
    site.page = {
      load: async () => null,
      bar: () => ({ text: 'Read the waiver', link: { href: '/waiver', label: 'Read it' } }),
    };
    signedUp('tentative');
    await renderPage();
    expect(screen.getByRole('link', { name: 'Read it' })).toHaveAttribute('href', '/waiver');
    expect(reloadsWhenRestored()).toBe(true);
  });

  it('leaves a restored page alone on a site with no such page', async () => {
    signedUp('tentative');
    await renderPage();
    expect(reloadsWhenRestored()).toBe(false);
  });
});

describe('a signup link asking for another sign-up on a slot', () => {
  const visit = async (query: Record<string, string>) =>
    render(
      await PublicSignupPage({
        params: Promise.resolve({ slug: 'snack-duty' }),
        searchParams: Promise.resolve(query),
      }),
    );

  /** Two sign-ups on the slot, the older one under another name and email. */
  function rememberTwo() {
    remembered.cookie = 'com_1.tok1.sig_1,com_2.tok2.sig_1';
    remembered.signUps = [
      { id: 'com_1', participantName: 'Sam Example', participantEmail: 'sam@example.com' },
      { id: 'com_2', participantName: 'Pat Example', participantEmail: 'pat@example.com' },
    ].map((s) => ({ ...s, slotId: 'slot_1' }));
  }

  it('opens the form as the person their newest sign-up there is under', async () => {
    rememberTwo();
    storeSignup({});
    await visit({ slot: 'slot_1', another: '1', name: 'Not Them', email: 'not-them@example.com' });
    await screen.findByRole('dialog', {}, { timeout: 5000 });
    expect(screen.getByLabelText('Your name')).toHaveValue('Pat Example');
    expect(screen.getByLabelText('Email')).toHaveValue('pat@example.com');
  });

  it('opens it blank in a browser that knows no sign-up there', async () => {
    storeSignup({});
    await visit({ slot: 'slot_1', another: '1', name: 'Not Them', email: 'not-them@example.com' });
    await screen.findByRole('dialog', {}, { timeout: 5000 });
    expect(screen.getByLabelText('Your name')).toHaveValue('');
    expect(screen.getByLabelText('Email')).toHaveValue('');
  });

  it('keeps Edit, and says so, while their newest there is only held', async () => {
    rememberTwo();
    remembered.signUps[1]!.status = 'tentative';
    storeSignup({});
    await visit({ slot: 'slot_1', another: '1' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText("We're holding your spot")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Edit your spot for/ })).toHaveAttribute(
      'href',
      '/s/snack-duty/c/com_2?token=tok2',
    );
  });

  it.each<Record<string, string>>([
    {},
    { slot: 'slot_1' },
    { slot: 'slot_1', another: 'yes' },
    { another: '1' },
  ])('shows Edit for their newest at %o, as before', async (query) => {
    rememberTwo();
    storeSignup({});
    await visit(query);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('link', { name: /^Edit your spot for/ })).toHaveAttribute(
      'href',
      '/s/snack-duty/c/com_2?token=tok2',
    );
  });
});
