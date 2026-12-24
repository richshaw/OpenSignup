// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SignupWithSlots } from '@/services/signups';
import type {
  SheetButtonLabelProps,
  SheetExtras,
  SheetLinesProps,
  SignupPage,
} from '@/services/site-rules';
import type { SignupViewField, SignupViewSlot } from './signup-view';

// A site that fills in both files: a members-only club, whose `load` names
// the slots kept for members and the visitor's held sign-up it is checking.
type ClubData = { membersOnly: string[]; checking: string | null };
const site = vi.hoisted(() => ({
  page: null as SignupPage<ClubData> | null,
  sheet: null as SheetExtras<ClubData> | null,
}));
vi.mock('@/site/signup-page', () => ({
  get signupPage() {
    return site.page;
  },
}));
vi.mock('@/site/sheet-extras', () => ({
  get sheetExtras() {
    return site.sheet;
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/messages/extensions/en.json', () => ({ default: {} }));
const db = vi.hoisted(() => ({ handle: {} }));
vi.mock('@/db/client', () => ({ getDb: () => db.handle }));
const logged = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('@/lib/log', () => ({ log: logged }));

const { SignupViewBody } = await import('./signup-view');
const { loadSitePage } = await import('./site-page');

const DATA: ClubData = { membersOnly: ['s2'], checking: 'com_1' };

const CLUB: SignupPage<ClubData> = {
  load: async () => DATA,
  underTitle: () => 'Members of the chess club sign up first.',
  bar: (data, commitmentId) =>
    data.checking === commitmentId
      ? { text: "We're checking your member number.", link: { href: '/club', label: 'Why?' } }
      : null,
  onSlot: (data, slotId) => (data.membersOnly.includes(slotId) ? 'Members only' : null),
};

const SHEET: SheetExtras<ClubData> = {
  Lines: ({ quantity }: SheetLinesProps<ClubData>) => <p>Bring {quantity} boards</p>,
  ButtonLabel: ({ data, slotId, children }: SheetButtonLabelProps<ClubData>) =>
    data.membersOnly.includes(slotId) ? <>Ask for a spot</> : <>{children}</>,
};

const FIELDS: SignupViewField[] = [{ ref: 'what', label: 'What', fieldType: 'text' }];
const slot = (id: string, what: string, extra: Partial<SignupViewSlot> = {}): SignupViewSlot => ({
  id,
  ref: id,
  values: { what },
  slotAt: null,
  hasTime: false,
  endAt: null,
  capacity: 4,
  status: 'open',
  committed: 0,
  ...extra,
});
const SLOTS = [slot('s1', 'Openers'), slot('s2', 'Endgames'), slot('s3', 'Blitz')];
const SIGNUP = {
  title: 'Chess night',
  description: '',
  status: 'open' as const,
  requireEmail: true,
  sendReminders: true,
};

const SIGNUP_ROW = {
  id: 'sig_1',
  title: 'Chess night',
  slots: [],
  fields: [],
  committedBySlot: { s1: 1 },
  heldBySlot: {},
} as unknown as SignupWithSlots;

/** The page's content as a page shows it: with the site's lines, read for first. */
async function view(
  mode: 'live' | 'embed' | 'preview',
  props: Partial<Parameters<typeof SignupViewBody>[0]> = {},
) {
  const modeProps =
    mode === 'preview' ? { mode, organizerLocale: 'en' as const } : ({ mode } as const);
  return render(
    <SignupViewBody
      locale="en"
      signup={SIGNUP}
      fields={FIELDS}
      groupByRef={null}
      slots={SLOTS}
      slug="chess-night"
      site={await loadSitePage(SIGNUP_ROW)}
      {...props}
      {...modeProps}
    />,
  );
}

afterEach(() => {
  cleanup();
  site.page = null;
  site.sheet = null;
  logged.error.mockClear();
});

describe("a site's own lines on a signup's page", () => {
  it.each(['live', 'preview', 'embed'] as const)(
    'show under the title and under a slot, in %s',
    async (mode) => {
      site.page = CLUB;
      await view(mode);
      expect(screen.getByText('Members of the chess club sign up first.')).toBeInTheDocument();
      const rows = screen.getAllByRole('listitem');
      expect(within(rows[1]!).getByText('Members only')).toBeInTheDocument();
      expect(within(rows[0]!).queryByText('Members only')).not.toBeInTheDocument();
    },
  );

  it('take the place of "It may open again." on a held slot', async () => {
    site.page = CLUB;
    await view('live', { slots: [slot('s2', 'Endgames', { capacity: 1, committed: 1, held: 1 })] });
    expect(screen.getByText('Held')).toBeInTheDocument();
    expect(screen.getByText('Members only')).toBeInTheDocument();
    expect(screen.queryByText('It may open again.')).not.toBeInTheDocument();
  });

  it('leave "It may open again." where the site has nothing to say about the slot', async () => {
    site.page = CLUB;
    await view('live', { slots: [slot('s1', 'Openers', { capacity: 1, committed: 1, held: 1 })] });
    expect(screen.getByText('It may open again.')).toBeInTheDocument();
  });

  it('count false as nothing to say, in both places', async () => {
    site.page = {
      ...CLUB,
      underTitle: () => false,
      onSlot: (data, slotId) => data.membersOnly.includes(slotId) && 'Members only',
    };
    const held = { capacity: 1, committed: 1, held: 1 };
    const { container } = await view('live', {
      slots: [slot('s1', 'Openers', held), slot('s2', 'Endgames', held)],
    });
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]!).getByText('It may open again.')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Members only')).toBeInTheDocument();
    expect(within(rows[1]!).queryByText('It may open again.')).not.toBeInTheDocument();
    // Nor is an empty line left under the title.
    expect(container.querySelector('div:empty')).toBeNull();
  });

  it("word a held sign-up's bar, with the site's link in place of Finish", async () => {
    site.page = CLUB;
    await view('live', {
      ownCommitments: [
        { id: 'com_1', slotId: 's1', editUrl: '/s/chess-night/c/com_1?token=t1', held: true },
        {
          id: 'com_2',
          slotId: 's3',
          editUrl: '/s/chess-night/c/com_2?token=t2',
          held: true,
          next: '/s/chess-night/waiver/com_2',
        },
      ],
    });
    expect(screen.getByText("We're checking your member number.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Why?' })).toHaveAttribute('href', '/club');
    // The other bar, which the site has nothing to say about, keeps ours.
    expect(screen.getByText(/holding your spot/i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Finish' })).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: 'Edit or cancel' })).toHaveLength(2);
  });

  it('show nothing without data from the page, or without the site file', async () => {
    site.page = CLUB;
    await view('live', { site: null });
    expect(screen.queryByText('Members only')).not.toBeInTheDocument();
    cleanup();
    site.page = null;
    await view('live');
    expect(screen.queryByText('Members only')).not.toBeInTheDocument();
    expect(screen.queryByText(/chess club/)).not.toBeInTheDocument();
  });
});

describe("a site's own lines in the sign-up sheet", () => {
  async function open(name: RegExp) {
    fireEvent.click(screen.getByRole('button', { name }));
    return screen.findByRole('dialog', {}, { timeout: 5000 });
  }

  it('follow the quantity as it is typed, above the buttons', async () => {
    site.page = CLUB;
    site.sheet = SHEET;
    await view('live');
    const sheet = await open(/^Sign up for Openers/);
    expect(within(sheet).getByText('Bring 1 boards')).toBeInTheDocument();
    fireEvent.input(within(sheet).getByLabelText('Spots'), { target: { value: '3' } });
    expect(within(sheet).getByText('Bring 3 boards')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
  });

  it("word the button for the site's slots, and keep ours on the rest", async () => {
    site.page = CLUB;
    site.sheet = SHEET;
    await view('live');
    const sheet = await open(/^Sign up for Endgames/);
    expect(within(sheet).getByRole('button', { name: 'Ask for a spot' })).toBeInTheDocument();
  });

  it('show nothing when the page read nothing for them', async () => {
    site.page = CLUB;
    site.sheet = SHEET;
    await view('live', { site: null });
    const sheet = await open(/^Sign up for Openers/);
    expect(within(sheet).queryByText(/boards/)).not.toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
  });
});

describe('loadSitePage', () => {
  it('reads nothing when the site has no lines', async () => {
    expect(await loadSitePage(SIGNUP_ROW)).toBeNull();
  });

  it('tells the site the signup row, its fields and slots, and the sign-ups given', async () => {
    const load = vi.fn(async () => DATA);
    site.page = { load };
    const own = [{ id: 'com_1' }] as never;
    expect(await loadSitePage(SIGNUP_ROW, own)).toMatchObject({ data: DATA, messages: [] });
    expect(load).toHaveBeenCalledWith(db.handle, {
      signup: { id: 'sig_1', title: 'Chess night' },
      fields: [],
      slots: [],
      own,
      now: expect.any(Date),
    });
  });

  it('logs an error in load and leaves the lines out, so the page still shows', async () => {
    site.page = {
      load: async () => {
        throw new Error('club service down');
      },
    };
    expect(await loadSitePage(SIGNUP_ROW)).toBeNull();
    expect(logged.error).toHaveBeenCalledWith(
      expect.objectContaining({ signupId: 'sig_1' }),
      expect.stringContaining("site's own lines"),
    );
  });
});
