// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

import type { CommitmentStatus } from '@/db/schema/commitments';
import { CATALOG_LOCALES } from '@/i18n/config';
import { OTHER_LOCALE, TEST_LOCALES } from '@/i18n/testing/locales';
import { ship } from '@/i18n/testing/ship';
import type { Actor, WorkspaceRole } from '@/lib/policy';
import { formatSlotDate, formatSlotTime } from '@/lib/slot-label';
import type { CommitmentEnding } from '@/services/commitments';
import type { SiteResponses } from '@/services/site-rules';

// Unit tests have no server environment. The instance sets no language.
// English comes from the catalog; any other language answers with the key it
// was asked for and the language.
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => undefined,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

type Commitment = {
  id: string;
  slotId: string;
  participantName: string;
  participantEmail: string | null;
  status: CommitmentStatus;
  quantity: number;
  /** What they wrote in Notes; none when left out. */
  notes?: string;
};

// The signup and its sign-ups as the page loads them, and what the page needs
// around it: a session, the view it records and the server action, which
// need a database.
const stored = vi.hoisted(() => ({
  status: 'open',
  commitments: [] as Commitment[],
  ended: new Map<string, CommitmentEnding>(),
  /** The language stored on the organizer's account. */
  organizerLocale: null as string | null,
  /** The language stored on the signup, its participants'. */
  signupLocale: undefined as string | undefined,
  /** The signup's fields, beyond What. */
  moreFields: [] as { ref: string; label: string; fieldType: string }[],
  /** Values the Fruit and water slot holds, beyond What. */
  moreValues: {} as Record<string, string>,
  /** The organizer's role in the signup's workspace. */
  role: 'owner' as WorkspaceRole,
}));
vi.mock('@/auth/session', () => ({
  requireOrganizerSession: async () => ({ locale: stored.organizerLocale }),
  toActor: (): Actor => ({
    kind: 'organizer',
    id: 'org_1',
    email: 'olive@example.com',
    workspaceIds: ['ws_1'],
    workspaceRoles: { ws_1: stored.role },
  }),
}));
vi.mock('@/services/signups.cached', () => ({
  loadResponsesForOrganizer: async () => ({
    ok: true,
    value: {
      signup: {
        id: 'sig_1',
        workspaceId: 'ws_1',
        status: stored.status,
        settings: stored.signupLocale ? { locale: stored.signupLocale } : {},
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }, ...stored.moreFields],
        slots: [
          {
            id: 'slot_fruit',
            ref: 'fruit',
            values: { what: 'Fruit and water', ...stored.moreValues },
          },
          // Nothing written in it yet, so it goes by its ref.
          { id: 'slot_blank', ref: 'slot-2', values: {} },
        ],
      },
      commitments: stored.commitments.map((c) => ({ notes: '', ...c })),
      ended: stored.ended,
    },
  }),
}));
// What a site adds: nothing unless a test sets some, whatever the copy of
// OpenSignup this runs in has filled in. Reaching for the database without it
// fails the test.
const site = vi.hoisted(() => ({ responses: null as SiteResponses<string> | null }));
vi.mock('@/site/responses', () => ({
  get responses() {
    return site.responses;
  },
}));
const DB = vi.hoisted(() => ({ name: 'a database handle' }));
vi.mock('@/db/client', () => ({
  getDb: () => {
    if (!site.responses) throw new Error('the tab asked for the database itself');
    return DB;
  },
}));
vi.mock('@/lib/view-tracker', () => ({ trackOrganizerView: async () => {} }));
vi.mock('../actions', () => ({ removeCommitmentAction: vi.fn() }));
// A submit button shows its loading label only while its form is pending,
// which a test can't hold. This one shows it as an attribute instead.
vi.mock('@/components/ui/async-submit-button', async () => {
  const { createElement } = await import('react');
  type Props = { loadingLabel: string; children: ReactNode };
  return {
    AsyncSubmitButton: ({ loadingLabel, children }: Props) =>
      createElement('button', { type: 'submit', 'data-loading-label': loadingLabel }, children),
  };
});

const { default: ResponsesTab } = await import('./page');

async function renderTab() {
  return render(await ResponsesTab({ params: Promise.resolve({ id: 'sig_1' }) }));
}

/**
 * Pat holds one spot, Sam two on the slot with nothing written in it, Kim one
 * on a slot that's gone. Ann was taken off, Bo cancelled.
 */
const SIGN_UPS: Commitment[] = [
  {
    id: 'com_pat',
    slotId: 'slot_fruit',
    participantName: 'Pat Example',
    participantEmail: 'pat@example.com',
    status: 'confirmed',
    quantity: 1,
  },
  {
    id: 'com_sam',
    slotId: 'slot_blank',
    participantName: 'Sam Example',
    participantEmail: null,
    status: 'confirmed',
    quantity: 2,
  },
  {
    id: 'com_kim',
    slotId: 'slot_gone',
    participantName: 'Kim Example',
    participantEmail: 'kim@example.com',
    status: 'confirmed',
    quantity: 1,
  },
  {
    id: 'com_ann',
    slotId: 'slot_fruit',
    participantName: 'Ann Example',
    participantEmail: 'ann@example.com',
    status: 'cancelled',
    quantity: 1,
  },
  {
    id: 'com_bo',
    slotId: 'slot_fruit',
    participantName: 'Bo Example',
    participantEmail: 'bo@example.com',
    status: 'cancelled',
    quantity: 1,
  },
];

afterEach(() => {
  cleanup();
  stored.status = 'open';
  stored.commitments = [];
  stored.ended = new Map();
  stored.organizerLocale = null;
  stored.signupLocale = undefined;
  stored.moreFields = [];
  stored.moreValues = {};
  stored.role = 'owner';
  site.responses = null;
});

/** What the tab should say, by part, in the language under test. */
interface Words {
  headers: readonly string[];
  summary: string;
  download: string;
  noEmail: string;
  /** The words after a row's spots on a phone, for 1 and for 2. */
  spot: string;
  spots: string;
  confirmed: string;
  removed: string;
  cancelled: string;
  removePat: string;
  removeSam: string;
  removeKim: string;
  questionPat: string;
  questionSam: string;
  remove: string;
  dialogLabel: string;
  keep: string;
  confirm: string;
  removing: string;
}

async function expectTab(words: Words) {
  stored.commitments = SIGN_UPS;
  stored.ended = new Map([['com_ann', 'removed']]);
  await renderTab();

  expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(words.headers);
  expect(screen.getByText(words.summary.split(' · ')[0]!).parentElement).toHaveTextContent(
    words.summary,
  );
  expect(screen.getByRole('link', { name: words.download })).toHaveAttribute(
    'href',
    '/api/signups/sig_1/export.csv',
  );

  const row = (name: string) => within(screen.getByRole('row', { name: new RegExp(name) }));
  const pat = row('Pat Example');
  expect(pat.getByRole('cell', { name: words.confirmed })).toBeInTheDocument();
  expect(pat.getByRole('cell', { name: `1 ${words.spot}` })).toBeInTheDocument();
  const removePat = pat.getByRole('button', { name: words.removePat });
  expect(removePat).toHaveTextContent(words.remove);
  // The question is in the page, though the dialog is closed.
  const dialog = pat.getByRole('alertdialog', { hidden: true });
  expect(dialog).toHaveAttribute('aria-label', words.dialogLabel);
  expect(within(dialog).getByText(words.questionPat)).toBeInTheDocument();
  expect(
    within(dialog).getByRole('button', { name: words.keep, hidden: true }),
  ).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: words.confirm, hidden: true })).toHaveAttribute(
    'data-loading-label',
    words.removing,
  );

  const sam = row('Sam Example');
  expect(sam.getByRole('cell', { name: words.noEmail })).toBeInTheDocument();
  expect(sam.getByRole('cell', { name: 'slot-2' })).toBeInTheDocument();
  expect(sam.getByRole('cell', { name: `2 ${words.spots}` })).toBeInTheDocument();
  expect(sam.getByRole('button', { name: words.removeSam })).toBeInTheDocument();
  expect(
    within(sam.getByRole('alertdialog', { hidden: true })).getByText(words.questionSam),
  ).toBeInTheDocument();

  const kim = row('Kim Example');
  expect(kim.getByRole('cell', { name: '—' })).toBeInTheDocument();
  expect(kim.getByRole('button', { name: words.removeKim })).toBeInTheDocument();

  // Off the slot: no Remove, and the status says how they left.
  const ann = row('Ann Example');
  expect(ann.getByRole('cell', { name: words.removed })).toBeInTheDocument();
  expect(ann.queryByRole('button')).not.toBeInTheDocument();
  expect(row('Bo Example').getByRole('cell', { name: words.cancelled })).toBeInTheDocument();
}

describe('Responses tab: its words', () => {
  it('reads as before in English, with no language stored', async () => {
    const after = "up for someone else. They won't get an email about it.";
    await expectTab({
      headers: ['Name', 'Email', 'Slot', 'Spots', 'Status', 'Actions'],
      summary: '3 sign-ups · 1 cancelled · 1 removed',
      download: 'Download CSV',
      noEmail: 'No email',
      spot: 'spot',
      spots: 'spots',
      confirmed: 'confirmed',
      removed: 'removed',
      cancelled: 'cancelled',
      removePat: 'Remove Pat Example from Fruit and water',
      removeSam: 'Remove Sam Example from slot-2',
      removeKim: 'Remove Kim Example from this slot',
      questionPat: `Remove Pat Example from Fruit and water? Their spot opens ${after}`,
      questionSam: `Remove Sam Example from slot-2? Their 2 spots open ${after}`,
      remove: 'Remove',
      dialogLabel: 'Confirm removal',
      keep: 'Keep',
      confirm: 'Yes, remove',
      removing: 'Removing…',
    });
  });

  it.each(TEST_LOCALES)('is in the organizer’s language, %s', async (other) => {
    ship('organizer', ['en', other]);
    stored.organizerLocale = other;
    const say = (key: string) => `organizer.responses.${key} in ${other}`;
    await expectTab({
      headers: ['name', 'email', 'slot', 'spots', 'status', 'actions'].map((h) =>
        say(`table.${h}`),
      ),
      summary: ['summary.signUps', 'summary.cancelled', 'summary.removed'].map(say).join(' · '),
      download: say('downloadCsv'),
      noEmail: say('table.noEmail'),
      spot: say('table.spotsAfterCount'),
      spots: say('table.spotsAfterCount'),
      confirmed: say('status.confirmed'),
      removed: say('status.removed'),
      cancelled: say('status.cancelled'),
      removePat: say('remove.label'),
      removeSam: say('remove.label'),
      removeKim: say('remove.labelNoSlot'),
      questionPat: say('remove.question'),
      questionSam: say('remove.question'),
      remove: say('remove.button'),
      dialogLabel: say('remove.dialogLabel'),
      keep: say('remove.keep'),
      confirm: say('remove.confirm'),
      removing: say('remove.removing'),
    });
    // What participants gave and the signup holds stays as written.
    expect(screen.getByRole('cell', { name: 'pat@example.com' })).toBeInTheDocument();
    expect(screen.getAllByRole('cell', { name: 'Fruit and water' })).toHaveLength(3);
  });
});

describe('Responses tab: the slots’ values', () => {
  /** Fruit and water on a day, at a time. */
  function dated() {
    stored.moreFields = [
      { ref: 'date', label: 'Date', fieldType: 'date' },
      { ref: 'time', label: 'Time', fieldType: 'time' },
    ];
    stored.moreValues = { date: '2026-05-02', time: '18:30' };
    stored.commitments = SIGN_UPS;
  }

  it('reads as before in English, and marks nothing', async () => {
    dated();
    const { container } = await renderTab();
    expect(
      screen.getAllByRole('cell', { name: 'Fruit and water · Sat, May 2 · 6:30\u00a0PM' }),
    ).toHaveLength(3);
    expect(container.querySelector('[lang]')).toBeNull();
  });

  // Each language with a catalog, inside the organizer app in another one.
  it.each(CATALOG_LOCALES)(
    'are formatted in the signup’s language, %s, and marked with it',
    async (signupLocale) => {
      const organizerLocale = CATALOG_LOCALES.find((other) => other !== signupLocale)!;
      ship('participant', CATALOG_LOCALES);
      ship('organizer', CATALOG_LOCALES);
      stored.signupLocale = signupLocale;
      stored.organizerLocale = organizerLocale;
      dated();
      await renderTab();

      const summary = [
        'Fruit and water',
        formatSlotDate('2026-05-02', signupLocale),
        formatSlotTime('18:30', signupLocale),
      ].join(' · ');
      const cells = screen.getAllByRole('cell', { name: summary });
      expect(cells).toHaveLength(3);
      for (const cell of cells) expect(cell).toHaveAttribute('lang', signupLocale);
      // A slot with nothing written in it goes by its ref, which is the
      // signup's too.
      expect(screen.getByRole('cell', { name: 'slot-2' })).toHaveAttribute('lang', signupLocale);
      // A slot that's gone, and what participants gave, aren't the signup's.
      expect(screen.getByRole('cell', { name: '—' })).not.toHaveAttribute('lang');
      expect(screen.getByRole('cell', { name: 'Pat Example' })).not.toHaveAttribute('lang');
      expect(screen.getByRole('cell', { name: 'pat@example.com' })).not.toHaveAttribute('lang');
    },
  );

  it.each(CATALOG_LOCALES)(
    'aren’t marked when the signup is in the organizer’s language, %s',
    async (locale) => {
      ship('participant', CATALOG_LOCALES);
      ship('organizer', CATALOG_LOCALES);
      stored.signupLocale = locale;
      stored.organizerLocale = locale;
      dated();
      const { container } = await renderTab();
      expect(
        screen.getAllByRole('cell', {
          name: `Fruit and water · ${formatSlotDate('2026-05-02', locale)} · ${formatSlotTime('18:30', locale)}`,
        }),
      ).toHaveLength(3);
      expect(container.querySelector('[lang]')).toBeNull();
    },
  );
});

describe('Responses tab: notes', () => {
  const headers = () => screen.getAllByRole('columnheader').map((th) => th.textContent);
  const row = (name: string) => screen.getByRole('row', { name: new RegExp(name) });

  /** The sign-ups above, Pat and Ann with a note, Sam's only spaces. */
  function withNotes() {
    stored.commitments = SIGN_UPS.map((c) =>
      c.id === 'com_pat'
        ? { ...c, notes: '  Chicken noodle soup ' }
        : c.id === 'com_ann'
          ? { ...c, notes: 'Vegan, contains celery' }
          : c.id === 'com_sam'
            ? { ...c, notes: '   ' }
            : c,
    );
  }

  it('has no column while nobody has written one, spaces included', async () => {
    stored.commitments = SIGN_UPS.map((c) => (c.id === 'com_sam' ? { ...c, notes: '   ' } : c));
    await renderTab();
    expect(headers()).toEqual(['Name', 'Email', 'Slot', 'Spots', 'Status', 'Actions']);
    expect(screen.queryByText('Notes')).not.toBeInTheDocument();
  });

  it('shows each note after the slot, as written, a cancelled row’s too', async () => {
    withNotes();
    await renderTab();
    expect(headers()).toEqual(['Name', 'Email', 'Slot', 'Spots', 'Notes', 'Status', 'Actions']);
    // The heading a phone shows over the note is hidden from screen readers,
    // which hear the column's, so the cell is named by the note alone.
    const pat = within(row('Pat Example')).getAllByRole('cell');
    expect(pat[4]).toHaveAccessibleName('Chicken noodle soup');
    expect(within(pat[4]!).getByText('Notes')).toHaveAttribute('aria-hidden', 'true');
    expect(within(row('Ann Example')).getAllByRole('cell')[4]).toHaveAccessibleName(
      'Vegan, contains celery',
    );
    // A row without a note keeps its place in the column, empty, so a phone
    // can leave it out.
    for (const name of ['Sam Example', 'Kim Example', 'Bo Example']) {
      const cells = within(row(name)).getAllByRole('cell');
      expect(cells).toHaveLength(7);
      expect(cells[4]).toBeEmptyDOMElement();
    }
  });

  it('isn’t marked with the signup’s language, like the rest of what people gave', async () => {
    ship('participant', CATALOG_LOCALES);
    ship('organizer', CATALOG_LOCALES);
    stored.signupLocale = OTHER_LOCALE;
    withNotes();
    await renderTab();
    expect(screen.getByRole('cell', { name: 'Chicken noodle soup' })).not.toHaveAttribute('lang');
  });

  it.each(TEST_LOCALES)('is headed in the organizer’s language, %s', async (other) => {
    ship('organizer', ['en', other]);
    stored.organizerLocale = other;
    withNotes();
    await renderTab();
    const notes = `organizer.responses.table.notes in ${other}`;
    expect(headers()).toContain(notes);
    expect(within(row('Pat Example')).getByText(notes)).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('Responses tab: nobody signed up', () => {
  const english = {
    draft: 'Nobody has signed up yet. People can sign up once you publish and share it.',
    open: 'Nobody has signed up yet. Share the public link to start collecting.',
    closed: 'Nobody signed up.',
    archived: "Nobody signed up. People can't sign up now.",
  };

  it.each(Object.entries(english))('says so for a %s signup, as before', async (status, line) => {
    stored.status = status;
    await renderTab();
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it.each(TEST_LOCALES)('says so in the organizer’s language, %s', async (other) => {
    ship('organizer', ['en', other]);
    stored.organizerLocale = other;
    for (const status of Object.keys(english)) {
      stored.status = status;
      await renderTab();
      expect(
        screen.getByText(`organizer.responses.empty.${status} in ${other}`),
      ).toBeInTheDocument();
      cleanup();
    }
  });
});

describe('Responses tab: what a site adds', () => {
  const headers = () => screen.getAllByRole('columnheader').map((th) => th.textContent);
  const row = (name: string) => within(screen.getByRole('row', { name: new RegExp(name) }));

  /**
   * A training course's own answers: who has sent in a waiver. Pat has, Sam
   * hasn't, and it says nothing about Kim. Only someone who may change the
   * signup is offered to chase Sam's.
   */
  const waivers: SiteResponses<string> = {
    load: async (_db, { canWrite }) => (canWrite ? 'may change' : 'may look'),
    above: (_data, locale) => <p>1 waiver missing ({locale})</p>,
    columns: (_data, locale) => [
      {
        header: `Waiver (${locale})`,
        cell: (c) => (c.id === 'com_pat' ? <b>Sent in</b> : c.id === 'com_sam' ? 0 : null),
      },
      { header: 'Badge', cell: (c) => c.id === 'com_kim' && 'B-12' },
    ],
    status: (_data, c, locale) =>
      c.id === 'com_sam' ? (
        <a href="/app/waivers">Waiver missing ({locale})</a>
      ) : c.id === 'com_ann' ? (
        'no waiver'
      ) : null,
    action: (data, c, locale) => {
      if (c.id === 'com_sam' && data === 'may change') return <button>Chase ({locale})</button>;
      if (c.id === 'com_ann') return <a href="/app/waivers/ann">Why</a>;
      // Not null: the site has an answer, which is no action at all.
      return c.id === 'com_kim' ? <></> : null;
    },
  };

  it.each(['owner', 'viewer'] as const)(
    'shows its summary, columns, statuses and actions to an %s',
    async (role) => {
      stored.role = role;
      stored.commitments = SIGN_UPS.map((c) => ({ ...c, notes: 'A note' }));
      site.responses = waivers;
      await renderTab();

      const summary = screen.getByText('1 waiver missing (en)');
      expect(summary.compareDocumentPosition(screen.getByRole('table'))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(headers()).toEqual([
        'Name',
        'Email',
        'Slot',
        'Spots',
        'Notes',
        'Waiver (en)',
        'Badge',
        'Status',
        'Actions',
      ]);

      // Named by what it holds alone: the heading a phone shows over it is
      // hidden from screen readers, which hear the column's.
      const pat = row('Pat Example');
      expect(pat.getAllByRole('cell')[5]).toHaveAccessibleName('Sent in');
      expect(pat.getByText('Waiver (en)')).toHaveAttribute('aria-hidden', 'true');
      // Nothing to say is an empty cell, which a phone leaves out. 0 is something.
      expect(pat.getAllByRole('cell')[6]).toBeEmptyDOMElement();
      expect(row('Kim Example').getAllByRole('cell')[5]).toBeEmptyDOMElement();
      expect(row('Kim Example').getAllByRole('cell')[6]).toHaveAccessibleName('B-12');
      expect(row('Sam Example').getAllByRole('cell')[5]).toHaveAccessibleName('0');

      // Its status in place of ours, or ours where it has none.
      expect(row('Sam Example').getByRole('link', { name: 'Waiver missing (en)' })).toBeVisible();
      expect(row('Sam Example').queryByText('confirmed')).not.toBeInTheDocument();
      expect(row('Ann Example').getByRole('cell', { name: 'no waiver' })).toBeInTheDocument();
      expect(row('Pat Example').getByRole('cell', { name: 'confirmed' })).toBeInTheDocument();
      expect(row('Bo Example').getByRole('cell', { name: 'cancelled' })).toBeInTheDocument();

      // Its action in place of Remove, on a cancelled row too, or ours.
      expect(pat.getByRole('button', { name: /^Remove Pat/ })).toBeInTheDocument();
      expect(row('Ann Example').getByRole('link', { name: 'Why' })).toBeInTheDocument();
      expect(row('Kim Example').getAllByRole('cell')[8]).toBeEmptyDOMElement();
      expect(row('Bo Example').getAllByRole('cell')[8]).toBeEmptyDOMElement();
      const chase = row('Sam Example').queryByRole('button', { name: 'Chase (en)' });
      const remove = row('Sam Example').queryByRole('button', { name: /^Remove Sam/ });
      if (role === 'owner') {
        expect(chase).toBeInTheDocument();
        expect(remove).not.toBeInTheDocument();
      } else {
        expect(chase).not.toBeInTheDocument();
        expect(remove).toBeInTheDocument();
      }
    },
  );

  it.each([
    ['owner', true],
    ['editor', true],
    ['viewer', false],
  ] as const)(
    'loads once, given the signup, the sign-ups and what an %s may do',
    async (role, canWrite) => {
      stored.role = role;
      stored.commitments = SIGN_UPS;
      const load = vi.fn<SiteResponses<string>['load']>(async () => 'loaded');
      site.responses = { ...waivers, load };
      await renderTab();
      expect(load).toHaveBeenCalledTimes(1);
      const [db, opening] = load.mock.calls[0]!;
      expect(db).toBe(DB);
      expect(opening.canWrite).toBe(canWrite);
      expect(opening.signup).toMatchObject({ id: 'sig_1', workspaceId: 'ws_1' });
      expect(opening.signup.slots.map((s) => s.id)).toEqual(['slot_fruit', 'slot_blank']);
      expect(opening.commitments.map((c) => c.id)).toEqual(SIGN_UPS.map((c) => c.id));
    },
  );

  it.each(TEST_LOCALES)('is told the organizer’s language, %s', async (other) => {
    ship('organizer', ['en', other]);
    stored.organizerLocale = other;
    stored.commitments = SIGN_UPS;
    site.responses = waivers;
    await renderTab();
    expect(screen.getByText(`1 waiver missing (${other})`)).toBeInTheDocument();
    expect(headers()).toContain(`Waiver (${other})`);
    expect(screen.getByRole('link', { name: `Waiver missing (${other})` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Chase (${other})` })).toBeInTheDocument();
  });

  it('shows its summary while nobody has signed up too', async () => {
    site.responses = waivers;
    await renderTab();
    const summary = screen.getByText('1 waiver missing (en)');
    const empty = screen.getByText(/^Nobody has signed up yet/);
    expect(summary.compareDocumentPosition(empty)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is the tab as it was when load answers null, and asks nothing more', async () => {
    stored.commitments = SIGN_UPS;
    const { container: before } = await renderTab();
    const html = before.innerHTML;
    cleanup();
    const rest = vi.fn(() => {
      throw new Error('asked without anything loaded');
    });
    site.responses = {
      load: async () => null,
      above: rest,
      columns: rest,
      status: rest,
      action: rest,
    };
    const { container: after } = await renderTab();
    expect(after.innerHTML).toBe(html);
    expect(rest).not.toHaveBeenCalled();
  });

  it('needs only load', async () => {
    stored.commitments = SIGN_UPS;
    const { container: before } = await renderTab();
    const html = before.innerHTML;
    cleanup();
    site.responses = { load: async () => 'loaded' };
    const { container: after } = await renderTab();
    expect(after.innerHTML).toBe(html);
  });
});
