// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { OTHER_LANGUAGE, OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship } from '@/i18n/testing/ship';
import { serviceError } from '@/lib/errors';
import { err, ok } from '@/lib/result';
import { INSTANCE_NAME } from '@/lib/site-config';
import { findDraftForOrganizer } from '@/services/signups';

// The signup at the slug as stored, or null for none, its slots unless a test
// gives others than `SLOTS`, its sign-ups per slot, and who is looking (a
// visitor unless a test signs an organizer in).
const request = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  slots: null as Record<string, unknown>[] | null,
  committedBySlot: {} as Record<string, number>,
  heldBySlot: {} as Record<string, number>,
  actor: { kind: 'anonymous' } as Record<string, unknown>,
}));
// English from the catalog; any other language answers each key with where
// it was asked for ("participant.print.scan in sv").
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => undefined,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

// The cached loaders, answering as `getSignupRowBySlug` and `getPublicSignup`
// do: a draft or an archived signup is `not_found` with `received`, and only
// a signup that isn't comes with its fields and slots.
const FIELDS = [
  { id: 'fld_1', ref: 'day', label: 'Day', fieldType: 'text', sortOrder: 0 },
  { id: 'fld_2', ref: 'job', label: 'Job', fieldType: 'text', sortOrder: 1 },
];
const slot = (id: string, day: string, job: string, capacity: number | null, status = 'open') => ({
  id,
  ref: id,
  values: { day, job },
  slotAt: null,
  capacity,
  status,
});
const SLOTS = [
  slot('slot_1', 'Saturday', 'Set up tables', 4),
  slot('slot_2', 'Saturday', 'Bake bread', 1),
  slot('slot_3', 'Sunday', 'Sweep up', null),
  slot('slot_4', 'Sunday', 'Count the till', 2, 'closed'),
];
vi.mock('@/services/signups.cached', () => ({
  loadSignupRowBySlug: async () => request.row,
  loadPublicSignup: async () => {
    const row = request.row;
    if (!row) return err(serviceError('not_found', 'signup not found'));
    if (row.status === 'draft' || row.status === 'archived') {
      return err(serviceError('not_found', 'not shown', { received: row.status }));
    }
    return ok({
      ...row,
      fields: FIELDS,
      slots: request.slots ?? SLOTS,
      committedBySlot: request.committedBySlot,
      heldBySlot: request.heldBySlot,
    });
  },
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/auth/session', () => ({
  getOrganizerSession: async () => (request.actor.kind === 'organizer' ? { locale: null } : null),
  toActor: () => request.actor,
}));
vi.mock('@/db/client', () => ({ getDb: () => ({}) }));
vi.mock('@/services/signups', () => ({ findDraftForOrganizer: vi.fn() }));
// The site's address.
vi.mock('@/lib/links', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/links')>()),
  publicSignupUrl: (slug: string) => `https://signup.example/s/${slug}`,
}));

const { default: PrintSheetPage, generateMetadata } = await import('./page');

const params = { params: Promise.resolve({ slug: 'bake-sale' }) };

function storeSignup(over: Record<string, unknown>) {
  request.row = {
    id: 'sig_1',
    slug: 'bake-sale',
    workspaceId: 'ws_1',
    title: 'Bake sale helpers',
    description: 'Two days at the school gate',
    status: 'open',
    closesAt: null,
    deletedAt: null,
    settings: {},
    ...over,
  };
}

async function renderPage() {
  render(await PrintSheetPage(params));
}

/** Where the mocked translator says text in the other language was asked for. */
const inOther = (key: string) => `${key} in ${OTHER_LOCALE}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-14T09:30:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  request.row = null;
  request.slots = null;
  request.committedBySlot = {};
  request.heldBySlot = {};
  request.actor = { kind: 'anonymous' };
  vi.mocked(findDraftForOrganizer).mockReset();
});

describe('the printed sheet of an open signup', () => {
  it('has its title, its description, and Print', async () => {
    storeSignup({});
    await renderPage();
    expect(screen.getByRole('main')).toHaveAttribute('lang', 'en');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Bake sale helpers');
    expect(screen.getByText('Two days at the school gate')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
  });

  it('lists each slot with its spots left, as numbers', async () => {
    storeSignup({});
    request.committedBySlot = { slot_1: 1, slot_3: 2, slot_4: 1 };
    await renderPage();
    // Each row's title, its other fields, and its spots, as the page lays them out.
    const rows = screen
      .getAllByRole('listitem')
      .map((row) => [...row.querySelectorAll('p')].map((line) => line.textContent));
    expect(rows).toEqual([
      ['Saturday', 'Set up tables', '3 of 4 spots left'],
      ['Saturday', 'Bake bread', '1 left'],
      ['Sunday', 'Sweep up', '2 signed up'],
      ['Sunday', 'Count the till', 'Closed'],
    ]);
  });

  it('says Full once a slot is taken', async () => {
    storeSignup({});
    request.committedBySlot = { slot_2: 1 };
    await renderPage();
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent(/Bake bread\s*Full$/);
  });

  it('says Held, and that it may open again, once every spot is taken and one is only held', async () => {
    storeSignup({});
    request.committedBySlot = { slot_1: 1, slot_2: 1 };
    request.heldBySlot = { slot_1: 1, slot_2: 1 };
    await renderPage();
    const rows = screen
      .getAllByRole('listitem')
      .slice(0, 2)
      .map((row) => [...row.querySelectorAll('p')].map((line) => line.textContent));
    expect(rows).toEqual([
      ['Saturday', 'Set up tables', '3 of 4 spots left'],
      ['Saturday', 'Bake bread', 'It may open again.', 'Held'],
    ]);
  });

  it('groups the slots as the signup’s page does', async () => {
    storeSignup({ settings: { groupByFieldRefs: ['day'] } });
    await renderPage();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Saturday',
      'Sunday',
    ]);
    const saturday = screen.getByRole('heading', { name: 'Saturday' }).parentElement!;
    expect(
      within(saturday)
        .getAllByRole('listitem')
        .map((row) => row.firstElementChild?.textContent),
    ).toEqual(['Set up tables', 'Bake bread']);
  });

  it('has a code to scan, with the link it opens printed under it, without https://', async () => {
    storeSignup({});
    await renderPage();
    const figure = screen.getByRole('figure');
    expect(figure).toHaveTextContent("Scan to sign up, or to see what's still open");
    expect(figure.querySelector('svg path')?.getAttribute('d')).toBeTruthy();
    const link = within(figure).getByRole('link');
    expect(link).toHaveAttribute('href', 'https://signup.example/s/bake-sale');
    expect(link).toHaveTextContent(/^signup\.example\/s\/bake-sale$/);
  });

  it('dates its counts, and names the site that made it', async () => {
    storeSignup({});
    await renderPage();
    const line = document.querySelector('article footer');
    expect(line?.textContent).toBe(`Spots left on May 14, 2026. Made with ${INSTANCE_NAME}.`);
    // The instant the counts were read, which the browser dates in its own zone.
    expect(line?.querySelector('time')).toHaveAttribute('datetime', '2026-05-14T09:30:00.000Z');
  });

  // On paper the line goes with the last slots, never on a page of its own:
  // it sits in a block kept whole with them, as every browser keeps a block.
  it('keeps the dated line with the last group, when that group is kept whole', async () => {
    storeSignup({ settings: { groupByFieldRefs: ['day'] } });
    await renderPage();
    const line = document.querySelector<HTMLElement>('article footer')!;
    const sunday = screen.getByRole('heading', { name: 'Sunday' }).parentElement!;
    expect(sunday).toHaveClass('break-inside-avoid');
    expect(sunday).toContainElement(line);
    // Its rows stay one list, kept whole with the line.
    const kept = line.parentElement!;
    expect(kept).toHaveClass('break-inside-avoid');
    expect(within(kept).getAllByRole('list')).toHaveLength(1);
    expect(
      within(kept)
        .getAllByRole('listitem')
        .map((row) => row.firstElementChild?.textContent),
    ).toEqual(['Sweep up', 'Count the till']);
    expect(screen.getByRole('heading', { name: 'Saturday' }).parentElement).not.toContainElement(
      line,
    );
  });

  it('keeps the dated line with the last two rows of a last group too long to keep whole', async () => {
    storeSignup({ settings: { groupByFieldRefs: ['day'] } });
    request.slots = [
      slot('slot_1', 'Saturday', 'Set up tables', 4),
      ...Array.from({ length: 11 }, (_, i) => slot(`slot_${i + 2}`, 'Sunday', `Shift ${i + 1}`, 2)),
    ];
    await renderPage();
    const line = document.querySelector<HTMLElement>('article footer')!;
    const sunday = screen.getByRole('heading', { name: 'Sunday' }).parentElement!;
    expect(sunday).not.toHaveClass('break-inside-avoid');
    const titles = (rows: HTMLElement[]) => rows.map((row) => row.firstElementChild?.textContent);
    // Every row in order, the last two in a list of their own, kept whole with the line.
    expect(titles(within(sunday).getAllByRole('listitem'))).toEqual(
      Array.from({ length: 11 }, (_, i) => `Shift ${i + 1}`),
    );
    expect(within(sunday).getAllByRole('list')).toHaveLength(2);
    const kept = line.parentElement!;
    expect(kept).toHaveClass('break-inside-avoid');
    expect(titles(within(within(kept).getByRole('list')).getAllByRole('listitem'))).toEqual([
      'Shift 10',
      'Shift 11',
    ]);
  });

  it(`is in a ${OTHER_LANGUAGE} signup’s language, and marked so`, async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    storeSignup({ settings: { locale: OTHER_LOCALE } });
    await renderPage();
    expect(screen.getByRole('main')).toHaveAttribute('lang', OTHER_LOCALE);
    expect(screen.getByRole('button', { name: inOther('participant.print.print') })).toBeVisible();
    expect(screen.getByRole('figure')).toHaveTextContent(inOther('participant.print.scan'));
    expect(screen.getByText(inOther('participant.print.asOf'))).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent(
      inOther('participant.slot.leftOf'),
    );
  });
});

describe('the printed sheet of a signup that isn’t open', () => {
  it.each([
    ['closed', { status: 'closed' }],
    ['past its closing time', { closesAt: new Date('2026-05-01T00:00:00Z') }],
  ])('gives a signup %s the Closed banner’s words, and no sheet', async (_, over) => {
    storeSignup(over);
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Closed');
    expect(screen.getByText('This signup is no longer collecting responses.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
    expect(screen.queryByRole('figure')).toBeNull();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it.each([
    ['a draft', 'draft'],
    ['an archived signup', 'archived'],
  ])(
    'tells a visitor about %s in its language, as its page does, and nothing else of it',
    async (_, status) => {
      ship('participant', ['en', OTHER_LOCALE]);
      storeSignup({
        status,
        title: 'Secret plans',
        description: 'Not for visitors',
        settings: { locale: OTHER_LOCALE },
      });
      await renderPage();
      expect(screen.getByRole('main')).toHaveAttribute('lang', OTHER_LOCALE);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
        inOther(`participant.signupPage.${status}.title`),
      );
      expect(document.body).not.toHaveTextContent(/Secret plans|Not for visitors/);
      expect(screen.queryByRole('figure')).toBeNull();
    },
  );

  it('tells a draft’s own organizer about it, with the way back to it, as its page does', async () => {
    request.actor = {
      kind: 'organizer',
      id: 'org_1',
      email: 'pat@example.com',
      workspaceIds: ['ws_1'],
      workspaceRoles: { ws_1: 'owner' },
    };
    vi.mocked(findDraftForOrganizer).mockResolvedValue(ok({ id: 'sig_1' }) as never);
    storeSignup({ status: 'draft' });
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Only you can see this draft',
    );
    expect(screen.getByRole('link', { name: 'Open your draft' })).toHaveAttribute(
      'href',
      '/app/signups/sig_1/build',
    );
  });

  it('says a signup it can’t find is gone', async () => {
    await expect(PrintSheetPage(params)).rejects.toThrow('NEXT_NOT_FOUND');
  });
});

describe('the printed sheet’s metadata', () => {
  it('is titled with the signup, and leaves robots to the layout', async () => {
    storeSignup({});
    expect(await generateMetadata(params)).toEqual({ title: 'Bake sale helpers' });
  });

  it('gives a draft only the plain title, in its language', async () => {
    storeSignup({ status: 'draft' });
    expect(await generateMetadata(params)).toEqual({ title: 'Sign up' });
    ship('participant', ['en', OTHER_LOCALE]);
    storeSignup({ status: 'draft', settings: { locale: OTHER_LOCALE } });
    expect(await generateMetadata(params)).toEqual({
      title: inOther('participant.signupPage.title'),
    });
  });
});
