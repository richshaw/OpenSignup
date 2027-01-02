// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getTestTranslator } from '@/i18n/testing/translator';
import type { CatalogLocale } from '@/i18n/config';
import { OTHER_LANGUAGE, OTHER_LOCALE, TEST_LOCALES } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { getTranslator, messagesFor, type Namespace } from '@/i18n/translator';
import { formatSlotDate } from '@/lib/slot-label';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import { COMMIT_DIALOG_NAMESPACES } from './client-namespaces';
import CommitDialog from './commit-dialog';
import { ACTION_SIZING } from './slot-format';
import { toSignupViewSignup, toSignupViewSlots } from './public-signup';
import { SignupViewBody, type SignupViewField, type SignupViewSlot } from './signup-view';
import type { SignupViewSignup } from './signup-view-types';

// Only the 'live' tests mount the real CommitDialog, which calls useRouter().
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
// English from the catalog; any other language answers with the key it was
// asked for and the language (`getTestServerTranslator`), so a test sees
// which text the page asks for in it. That answer leaves out the values
// the page gave with the key, so each call is noted here, values and all.
const asked = vi.hoisted(() => [] as { locale: string; key: string; values: unknown }[]);
vi.mock('@/i18n/server', async () => {
  const { getTestServerTranslator } = await import('@/i18n/testing/translator');
  return {
    getServerTranslator: (locale: string, namespace: Namespace) => {
      const t = getTestServerTranslator(locale, namespace);
      const answer = t as unknown as (key: string, values?: unknown) => string;
      const noted = (key: string, values?: unknown) => {
        asked.push({ locale, key: `${namespace}.${key}`, values });
        return answer(key, values);
      };
      return Object.assign(noted, t);
    },
  };
});
// A site with words for its own refusals gives its pages those too
// (src/i18n/site-words.test.ts). These tests are of a site with none.
vi.mock('@/messages/extensions/en.json', () => ({ default: {} }));
// The real provider, noting what each render gives it.
const provided = vi.hoisted(() => [] as { locale: string; messages: unknown }[]);
vi.mock('@/i18n/ClientMessages', async (importOriginal) => {
  const { ClientMessages } = await importOriginal<typeof import('@/i18n/ClientMessages')>();
  return {
    ClientMessages: (props: Parameters<typeof ClientMessages>[0]) => {
      provided.push({ locale: props.locale, messages: props.messages });
      return ClientMessages(props);
    },
  };
});

const FIELDS: SignupViewField[] = [
  { ref: 'date', label: 'Date', fieldType: 'date' },
  { ref: 'team', label: 'Team', fieldType: 'text' },
];

const SLOTS: SignupViewSlot[] = [
  {
    id: 's1',
    ref: 's1',
    values: { date: '2026-05-17', team: 'Hawks' },
    slotAt: null,
    hasTime: false,
    endAt: null,
    capacity: 2,
    status: 'open',
    committed: 0,
  },
];

const SIGNUP = {
  title: 'Snack duty',
  description: '',
  status: 'open' as const,
  requireEmail: true,
  sendReminders: true,
};

describe('<SignupViewBody mode="showcase" />', () => {
  it("shows an amount in its field's currency", () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={[
          ...FIELDS,
          {
            ref: 'price',
            label: 'Price',
            fieldType: 'money',
            config: { fieldType: 'money', currency: 'USD' },
          },
        ]}
        groupByRef={null}
        slots={SLOTS.map((slot) => ({ ...slot, values: { ...slot.values, price: 22.5 } }))}
        slug="example"
        mode="showcase"
      />,
    );
    expect(screen.getByText(/\$22\.50/)).toBeTruthy();
  });

  it('renders the row action as an inert span styled like the active button', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="showcase"
      />,
    );

    const labels = screen.getAllByText('Sign up');
    expect(labels).toHaveLength(1);
    const pill = labels[0]!;
    expect(pill.tagName).toBe('SPAN');
    expect(pill).not.toHaveAttribute('aria-hidden');
    expect(pill).toHaveClass('bg-brand');
    expect(pill).not.toHaveClass('opacity-60');
    expect(pill).not.toHaveClass('cursor-not-allowed');
  });

  it('does not render the preview banner in showcase mode', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="showcase"
      />,
    );
    expect(screen.queryByText('Preview')).toBeNull();
    expect(screen.queryByText(/The page below shows what visitors see\./)).toBeNull();
  });

  it('preview mode still renders a disabled Sign-up button (regression guard)', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status: 'draft' }}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    const button = screen.getByRole('button', { name: 'Sign up for Sun, May 17, Hawks' });
    expect(button).toBeDisabled();
    expect(button).toHaveClass('opacity-60');
  });

  it("shows a site's own notice under the Preview banner, in the organizer's language", () => {
    const { container } = render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status: 'draft' }}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="preview"
        organizerLocale={OTHER_LOCALE}
        notice={<p>The hall is locked</p>}
      />,
    );
    const notice = screen.getByText('The hall is locked');
    const banner = screen.getByRole('status');
    expect(banner.compareDocumentPosition(notice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(notice.closest('[lang]')).toHaveAttribute('lang', OTHER_LOCALE);
    expect(container.querySelector('h1')!.compareDocumentPosition(notice)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });

  it('demotes the title to h2 so an embedding page keeps a single h1', () => {
    // Showcase mode is embedded in a page that already has its own h1 (the
    // landing hero). Two h1s on one page is an SEO defect.
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="showcase"
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Snack duty' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });
});

describe('<SignupViewBody /> language', () => {
  it('reads slot dates in the language it is given', () => {
    // The dates come from Intl.
    const inOther = formatSlotDate('2026-05-17', OTHER_LOCALE);
    expect(inOther).not.toBe(formatSlotDate('2026-05-17', 'en'));
    render(
      <SignupViewBody
        locale={OTHER_LOCALE}
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef="date"
        slots={SLOTS}
        slug="example"
        mode="showcase"
      />,
    );
    // The group heading, in that language.
    expect(screen.getByRole('heading', { level: 2, name: inOther! })).toBeInTheDocument();
    expect(screen.queryByText(/May/)).toBeNull();
  });
});

describe('the sign-up dialog’s messages', () => {
  const props = {
    signup: SIGNUP,
    fields: FIELDS,
    groupByRef: null,
    slots: SLOTS,
    slug: 'example',
  };

  it('come with the live page, in its language, and only the dialog’s', async () => {
    provided.length = 0;
    render(<SignupViewBody {...props} locale={OTHER_LOCALE} mode="live" Sheet={CommitDialog} />);
    // The sections the dialog reads, and no others: not the page's own, which
    // the server renders. The page's language, with English under it.
    expect(provided.at(-1)).toEqual({
      locale: OTHER_LOCALE,
      messages: messagesFor(OTHER_LOCALE, COMMIT_DIALOG_NAMESPACES),
    });
    const given = provided.at(-1)?.messages as { participant: Record<string, unknown> };
    expect(Object.keys(given.participant).sort()).toEqual([
      'dialog',
      'errors',
      'fields',
      'saveSpot',
      'slot',
    ]);
    const strict = {
      onError: (error: Error) => {
        throw error;
      },
    };
    const dialog = getTranslator(OTHER_LOCALE, 'participant.dialog', strict);
    const fields = getTranslator(OTHER_LOCALE, 'participant.fields', strict);
    // Its Sign up button, named for its slot in the language.
    const [before, after] = dialog('signUpFor', { slot: '\u0000' }).split('\u0000');
    fireEvent.click(
      screen.getByRole('button', {
        name: (name) => name.startsWith(before!) && name.endsWith(after!),
      }),
    );
    expect(await screen.findByLabelText(fields('name'), {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('stay out of the Preview and the showcase, which have no dialog', () => {
    provided.length = 0;
    render(<SignupViewBody {...props} locale="en" mode="preview" organizerLocale="en" />);
    cleanup();
    render(<SignupViewBody {...props} locale="en" mode="showcase" />);
    expect(provided).toEqual([]);
  });
});

describe('<SignupViewBody /> text, from the catalog in the signup’s language', () => {
  // The mocked translator answers each key in a language other than English
  // with where it was asked for: "participant.signupView.full in sv".
  const view = (key: string) => `participant.signupView.${key} in ${OTHER_LOCALE}`;
  const slot = (key: string) => `participant.slot.${key} in ${OTHER_LOCALE}`;
  // The live row's Sign up is the dialog's, and its stand-ins say the same.
  const dialog = (key: string) => `participant.dialog.${key} in ${OTHER_LOCALE}`;
  const OWN = { slotId: 's1', editUrl: '/s/example/c/com_1?t=tok' };

  it('asks for the Closed banner and a returning participant’s bar in it', () => {
    render(
      <SignupViewBody
        locale={OTHER_LOCALE}
        signup={{ ...SIGNUP, status: 'closed' }}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
        ownCommitments={[OWN]}
      />,
    );
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent(view('closedBanner.title'));
    expect(banner).toHaveTextContent(view('closedBanner.keepsYours'));
    expect(banner.closest('[lang]')).toBeNull();
    expect(screen.getByText(view('signedUp'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: view('editOrCancel') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: view('editFor') })).toHaveTextContent(view('edit'));
  });

  it('asks for the Closed banner’s plain line and Manage in it', () => {
    render(
      <SignupViewBody
        locale={OTHER_LOCALE}
        signup={{ ...SIGNUP, status: 'closed' }}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(view('closedBanner.body'));
    cleanup();
    render(
      <SignupViewBody
        locale={OTHER_LOCALE}
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={[...SLOTS, { ...SLOTS[0]!, id: 's2', ref: 's2' }]}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
        ownCommitments={[OWN, { ...OWN, slotId: 's2' }]}
      />,
    );
    expect(screen.getByRole('link', { name: view('manage') })).toBeInTheDocument();
  });

  it('asks for every row’s words in it', () => {
    render(
      <SignupViewBody
        locale={OTHER_LOCALE}
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef="date"
        slots={[
          { ...SLOTS[0]!, id: 'left', capacity: 12, committed: 10 },
          { ...SLOTS[0]!, id: 'uncapped', capacity: null, committed: 3 },
          { ...SLOTS[0]!, id: 'full', capacity: 1, committed: 1 },
          { ...SLOTS[0]!, id: 'shut', status: 'closed' },
          { ...SLOTS[0]!, id: 'undated', values: {}, capacity: 1 },
        ]}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    expect(screen.getByText(slot('left'))).toBeInTheDocument();
    expect(screen.getByText(slot('leftOf'))).toHaveClass('sr-only');
    expect(screen.getByText(slot('signedUp'))).toHaveClass('sr-only');
    expect(screen.getByText(view('full'))).toBeInTheDocument();
    expect(screen.getByText(view('closed'))).toBeInTheDocument();
    // The slot with no date: its group's heading, and its title, which has no
    // team to show.
    expect(screen.getByRole('heading', { level: 2, name: slot('noValue') })).toBeInTheDocument();
    expect(screen.getByText(view('untitledSlot'))).toBeInTheDocument();
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAccessibleName(dialog('signUpFor'));
      expect(button).toHaveTextContent(dialog('signUp'));
    }
  });

  it('asks for the showcase’s Sign up in it', () => {
    render(
      <SignupViewBody
        locale={OTHER_LOCALE}
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="showcase"
      />,
    );
    expect(screen.getByText(dialog('signUp'))).toHaveClass('bg-brand');
    // The Preview's tip is only the Preview's.
    expect(document.querySelector('[aria-describedby], [hidden]')).toBeNull();
  });

  it('keeps the Preview banner and the disabled button’s tip in an English organizer’s language, marked so', () => {
    render(
      <SignupViewBody
        locale={OTHER_LOCALE}
        signup={{ ...SIGNUP, status: 'draft' }}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    const banner = screen.getByRole('status');
    expect(banner.closest('[lang]')).toHaveAttribute('lang', 'en');
    expect(banner).toHaveTextContent(
      'PreviewThis is what people will see once you publish. No signups will be saved.',
    );
    const button = screen.getByRole('button', { name: dialog('signUpFor') });
    expect(button).toHaveAttribute('title', 'Preview: publish to let people sign up');
    // The same tip as its description, from text marked with the organizer's language.
    expect(button).toHaveAccessibleDescription('Preview: publish to let people sign up');
    const tip = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(tip).toHaveAttribute('lang', 'en');
    expect(tip).not.toBeVisible();
  });

  // The organizer's, whatever the signup's: the stand-in translator answers
  // with where each text was asked for.
  it.each(TEST_LOCALES)(
    'puts the Preview banner and the disabled button’s tip in the organizer’s language, %s',
    (other) => {
      render(
        <SignupViewBody
          locale="en"
          signup={{ ...SIGNUP, status: 'draft' }}
          fields={FIELDS}
          groupByRef={null}
          slots={SLOTS}
          slug="example"
          mode="preview"
          organizerLocale={other}
        />,
      );
      const ask = (key: string) => `organizer.preview.${key} in ${other}`;
      const banner = screen.getByRole('status');
      expect(banner.closest('[lang]')).toHaveAttribute('lang', other);
      expect(banner).toHaveTextContent(`${ask('title')}${ask('body')}`);
      // The button itself is the participants', in the signup's language.
      const button = screen.getByRole('button');
      expect(button).toHaveAttribute('title', ask('signUpDisabled'));
      expect(button).toHaveTextContent(getTestTranslator('participant.dialog')('signUp'));
      // Its description is the tip, marked with the organizer's language,
      // which the title can't be.
      expect(button).toHaveAccessibleDescription(ask('signUpDisabled'));
      const tip = document.getElementById(button.getAttribute('aria-describedby') ?? '');
      expect(tip).toHaveAttribute('lang', other);
      expect(tip).not.toBeVisible();
    },
  );

  // The stand-in answers the same whatever it's given, so the test above
  // can't tell a draft's tip from an open signup's. What each call was given
  // can: the button's title and its description both pass the signup's
  // status, which picks the words (#888).
  it.each(
    TEST_LOCALES.flatMap((other) =>
      (['draft', 'open'] as const).map((status) => [other, status] as const),
    ),
  )('gives the disabled button’s tip in %s the status of a signup that is %s', (other, status) => {
    asked.length = 0;
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status }}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="preview"
        organizerLocale={other}
      />,
    );
    const tip = { locale: other, key: 'organizer.preview.signUpDisabled', values: { status } };
    expect(asked.filter(({ key }) => key === tip.key)).toEqual([tip, tip]);
  });

  // Open and closed, the words of the status beside the signup's title, read
  // as a pair; "published" is only for leaving draft (docs/writing-help.md).
  it.each([
    ['draft', 'This is what people will see once you publish. No signups will be saved.'],
    ['open', 'This signup is open. The page below shows what visitors see.'],
    ['closed', 'This signup is closed. The page below shows what visitors see.'],
    ['archived', 'This signup is archived and is not visible to participants.'],
  ] as const)('words the Preview banner of a signup that is %s', (status, body) => {
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status }}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(`Preview${body}`);
    expect(screen.queryByText(/\blive\b/i)).toBeNull();
  });

  it('sends an open signup’s preview to its public link, which is already taking sign-ups', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    const button = screen.getByRole('button', { name: 'Sign up for Sun, May 17, Hawks' });
    expect(button).toHaveAttribute('title', 'Preview: people sign up at the public link');
    expect(button).toHaveAccessibleDescription('Preview: people sign up at the public link');
  });
});

describe('the signed-up bar’s and the Closed banner’s messages', () => {
  const t = getTestTranslator('participant.signupView');
  const tags = { b: (chunks: string) => `[${chunks}]`, slot: (chunks: string) => `<${chunks}>` };

  it('name the one slot someone holds, or count several', () => {
    const bar = (count: number) => t.markup('signedUp', { count, name: 'Sat · Cookies', ...tags });
    expect(bar(1)).toBe("[You're signed up] for <Sat · Cookies>.");
    expect(bar(0)).toBe("[You're signed up] for <0 slots>.");
    expect(bar(2)).toBe("[You're signed up] for <2 slots>.");
    // As `${n} slots` wrote it, with no thousands separator.
    expect(bar(1234)).toBe("[You're signed up] for <1234 slots>.");
  });

  it('say whether one spot or several are still theirs', () => {
    const line = (count: number) => t('closedBanner.keepsYours', { count });
    expect(line(1)).toBe('No one new can sign up, but your spot is still yours.');
    expect(line(0)).toBe('No one new can sign up, but your spots are still yours.');
    expect(line(3)).toBe('No one new can sign up, but your spots are still yours.');
  });
});

describe('<SignupViewBody /> heading level', () => {
  // Only 'preview' is exercised here: 'live' mounts the whole CommitDialog.
  // Both take the same non-showcase branch, so preview is a faithful stand-in.
  it('keeps the title as the h1 outside showcase mode, where it is the page heading', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Snack duty' })).toBeInTheDocument();
  });
});

describe('<SignupViewBody /> slot row', () => {
  // Distinct dates: the primary field is what each button is named after, so
  // sharing one would hide the very collision this guards against.
  const MULTI: SignupViewSlot[] = [
    {
      ...SLOTS[0]!,
      id: 'cap1',
      values: { date: '2026-05-17', team: 'Hawks' },
      capacity: 1,
      committed: 0,
    },
    {
      ...SLOTS[0]!,
      id: 'cap12',
      values: { date: '2026-05-18', team: 'Hawks' },
      capacity: 12,
      committed: 10,
    },
    {
      ...SLOTS[0]!,
      id: 'uncapped',
      values: { date: '2026-05-19', team: 'Hawks' },
      capacity: null,
      committed: 0,
    },
    {
      ...SLOTS[0]!,
      id: 'full4',
      values: { date: '2026-05-20', team: 'Hawks' },
      capacity: 4,
      committed: 4,
    },
  ];

  function renderRows() {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={MULTI}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
  }

  it('drops the count on a one-spot slot but counts spots left on a bigger one', () => {
    renderRows();
    expect(screen.queryByText(/of 1 spots left/)).toBeNull();
    expect(screen.getByText('2 left', { exact: true })).toBeInTheDocument();
  });

  it('leaves a full slot to say "Full" rather than "0 left"', () => {
    renderRows();
    expect(screen.getByText('Full')).toBeInTheDocument();
    expect(screen.queryByText(/^0 left$|of 4 spots left/)).toBeNull();
  });

  it('says "Held", and that it may open again, on a full slot where a spot is only held', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={[{ ...MULTI[3]!, held: 1 }]}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
    const held = screen.getByText('Held');
    for (const cls of ACTION_SIZING.split(' ')) expect(held).toHaveClass(cls);
    expect(screen.getByText('It may open again.')).toBeInTheDocument();
    expect(screen.queryByText('Full')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Sign up for / })).toBeNull();
  });

  it('says only "Full" on a closed signup, where a held spot can’t open again', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status: 'closed' }}
        fields={FIELDS}
        groupByRef={null}
        slots={[{ ...MULTI[3]!, held: 1 }]}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
    expect(screen.getByText('Full')).toBeInTheDocument();
    expect(screen.queryByText('It may open again.')).toBeNull();
  });

  it('counts a held spot as taken on a slot with room, and says nothing more', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={[{ ...MULTI[1]!, held: 3 }]}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
    expect(screen.getByText('2 left', { exact: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sign up for / })).toBeInTheDocument();
    expect(screen.queryByText('It may open again.')).toBeNull();
  });

  it('says "Closed", not "Full", on a slot that is closed and has no spots left', () => {
    // Closed wins, as the printed sheet and the server have it: a closed slot
    // won't take a sign-up when someone cancels, which "Full" suggests.
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={[{ ...SLOTS[0]!, id: 'closed-full', status: 'closed', capacity: 2, committed: 2 }]}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
    expect(screen.getByText('Closed', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByText('Full')).toBeNull();
  });

  it('counts nothing on a closed signup, where every row says "Closed"', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status: 'closed' }}
        fields={FIELDS}
        groupByRef={null}
        slots={MULTI}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
    // The Closed banner says it once more; count the rows' own.
    const banner = screen.getByRole('status');
    const rowLabels = screen.getAllByText('Closed').filter((label) => !banner.contains(label));
    expect(rowLabels).toHaveLength(3);
    expect(screen.queryByText(/\d+ left|spots left|signed up/)).toBeNull();
  });

  it('does not render a bare "0" for an uncapped slot', () => {
    renderRows();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('gives a counter a screen-reader sentence', () => {
    renderRows();
    expect(screen.getByText('2 of 12 spots left')).toHaveClass('sr-only');
  });

  it('lets the meta line wrap instead of clamping the last segment away', () => {
    // The location was being truncated off every row on a 390px screen.
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={[...FIELDS, { ref: 'where', label: 'Where', fieldType: 'text' }]}
        groupByRef={null}
        slots={[
          {
            ...SLOTS[0]!,
            values: { date: '2026-05-17', team: 'Hawks', where: 'Sunnyvale Sports Complex' },
          },
        ]}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    const meta = screen.getByText('Hawks · Sunnyvale Sports Complex');
    expect(meta).toHaveClass('line-clamp-3');
    expect(meta).toHaveClass('sm:line-clamp-2');
    expect(meta).not.toHaveClass('truncate');
  });

  it('lets a long slot name wrap to two lines instead of cutting it off', () => {
    // "Cupcakes or muffins (a d…" hid the amount on a 390px screen.
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={[{ ref: 'what', label: 'What', fieldType: 'text' }]}
        groupByRef={null}
        slots={[{ ...SLOTS[0]!, values: { what: 'Cupcakes or muffins (a dozen)' } }]}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    const title = screen.getByText('Cupcakes or muffins (a dozen)', { selector: 'p' });
    expect(title).toHaveClass('line-clamp-2');
    expect(title).not.toHaveClass('truncate');
  });

  it('disambiguates rows on a grouped signup, where the title is only the time', () => {
    // pickPrimaryField skips the group field, so every row's title here is its
    // time: without the group label in the name, both buttons are "9:00 AM".
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={[
          { ref: 'date', label: 'Date', fieldType: 'date' },
          { ref: 'time', label: 'Time', fieldType: 'time' },
        ]}
        groupByRef="date"
        slots={[
          { ...SLOTS[0]!, id: 'g1', values: { date: '2026-05-17', time: '09:00' } },
          { ...SLOTS[0]!, id: 'g2', values: { date: '2026-05-18', time: '09:00' } },
        ]}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Sign up for Sun, May 17, 9:00\u00a0AM' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign up for Mon, May 18, 9:00\u00a0AM' }),
    ).toBeInTheDocument();
  });

  it('names each button after its own slot, not a bare "Sign up"', () => {
    // Sixteen identically-named buttons give a screen-reader user no way to
    // tell which slot they are committing to.
    renderRows();
    expect(
      screen.getByRole('button', { name: 'Sign up for Sun, May 17, Hawks' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign up for Mon, May 18, Hawks' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign up for Tue, May 19, Hawks' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign up' })).toBeNull();
  });

  it('gives Full, Closed and Sign up the same box, not a narrow label beside a pill', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={[
          { ...MULTI[0]!, id: 'open' },
          { ...MULTI[0]!, id: 'full', committed: 1 },
          { ...MULTI[0]!, id: 'shut', status: 'closed' },
        ]}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    // Assert against ACTION_SIZING rather than naming a class: the invariant
    // is "every state carries the same geometry", which survives a token
    // change (w-24 -> w-[96px]) and still fails if one call site drifts.
    const actions = [
      screen.getByText('Full'),
      screen.getByText('Closed'),
      screen.getByRole('button', { name: /^Sign up for / }),
    ];
    for (const el of actions) {
      for (const cls of ACTION_SIZING.split(' ')) expect(el).toHaveClass(cls);
    }
  });

  it('keeps every row action at a 44px minimum touch target on mobile', () => {
    renderRows();
    for (const button of screen.getAllByRole('button', { name: /^Sign up for / })) {
      expect(ACTION_SIZING).toContain('min-h-11');
      for (const cls of ACTION_SIZING.split(' ')) expect(button).toHaveClass(cls);
    }
  });
});

describe('<SignupViewBody mode="live" /> quantity', () => {
  // Places left is capacity less what is taken, so one row has a single place
  // open and the other two. Only the second has a quantity worth asking for.
  const LIVE: SignupViewSlot[] = [
    {
      ...SLOTS[0]!,
      id: 'one-left',
      values: { date: '2026-05-17', team: 'Hawks' },
      capacity: 12,
      committed: 11,
    },
    {
      ...SLOTS[0]!,
      id: 'two-left',
      values: { date: '2026-05-24', team: 'Owls' },
      capacity: 12,
      committed: 10,
    },
  ];

  function openRow(team: RegExp) {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={FIELDS}
        groupByRef={null}
        slots={LIVE}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: team }));
  }

  it('leaves the quantity out when one place is left', async () => {
    openRow(/^Sign up for .*Hawks/);
    await screen.findByLabelText('Your name', {}, { timeout: 5000 });
    expect(screen.queryByLabelText('Spots')).not.toBeInTheDocument();
  });

  it('asks for a quantity when more than one place is left', async () => {
    openRow(/^Sign up for .*Owls/);
    expect(await screen.findByLabelText('Spots', {}, { timeout: 5000 })).toBeInTheDocument();
  });
});

describe('"Add to calendar" on a signup with several time fields', () => {
  // A trip whose reminders come from the departure date, so the departure time
  // is the one paired with it. The return time says nothing about when the
  // slot starts.
  const field = (
    ref: string,
    fieldType: 'date' | 'time',
    sortOrder: number,
  ): SlotFieldDefinition => ({
    id: `fld_${ref}`,
    ref,
    label: ref,
    fieldType,
    sortOrder,
    config: { fieldType },
  });
  const slot = (id: string, values: Record<string, string>, slotAt: string | null) => ({
    id,
    ref: id,
    values,
    slotAt: slotAt === null ? null : new Date(slotAt),
    capacity: null,
    status: 'open',
  });
  const TRIP = {
    settings: { reminderFromFieldRef: 'depart-date' },
    fields: [
      field('depart-date', 'date', 0),
      field('depart-time', 'time', 1),
      field('return-date', 'date', 2),
      field('return-time', 'time', 3),
    ],
    slots: [
      // No departure time, so the server stored the date-only noon anchor.
      slot(
        'no-depart-time',
        { 'depart-date': '2026-11-18', 'return-time': '17:00' },
        '2026-11-18T12:00:00.000Z',
      ),
      slot(
        'depart-time',
        { 'depart-date': '2026-11-18', 'depart-time': '09:30', 'return-time': '17:00' },
        '2026-11-18T09:30:00.000Z',
      ),
      // No departure date, so the server stored no instant at all.
      slot('no-depart-date', { 'depart-time': '09:30' }, null),
    ],
  };

  it('says a slot has a time only when its paired time is filled in', () => {
    const bySlot = new Map(toSignupViewSlots(TRIP).map((s) => [s.id, s.hasTime]));
    expect(bySlot.get('no-depart-time')).toBe(false);
    expect(bySlot.get('depart-time')).toBe(true);
    expect(bySlot.get('no-depart-date')).toBe(false);
  });

  // jsdom's Blob has no text().
  function readBlob(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
  }

  /** Signs up for one slot and returns the calendar file it offers. */
  async function downloadIcs(slotId: string): Promise<string> {
    const settle = { timeout: 5000 };
    const blobs: Blob[] = [];
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (blob: Blob) => {
      blobs.push(blob);
      return 'blob:ics';
    };
    URL.revokeObjectURL = () => {};
    // jsdom does not implement navigation, which a download link's click is.
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: { commitment: { id: 'com_1' }, editUrl: 'https://example.test/s/trip/c/com_1' },
        }),
      })),
    );
    try {
      render(
        <SignupViewBody
          locale="en"
          signup={{ ...SIGNUP, title: 'Trip' }}
          fields={TRIP.fields}
          groupByRef={null}
          slots={toSignupViewSlots(TRIP).filter((s) => s.id === slotId)}
          slug="trip"
          mode="live"
          Sheet={CommitDialog}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /^Sign up for / }));
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat Example' } });
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'pat@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Add to calendar' }, settle));
      expect(blobs).toHaveLength(1);
      return await readBlob(blobs[0]!);
    } finally {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  }

  it('exports an all-day event when the paired time is blank, whatever other time is filled in', async () => {
    const ics = await downloadIcs('no-depart-time');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261118');
    expect(ics).toContain('DTEND;VALUE=DATE:20261119');
    // No timed start or end. Not a search for "T120000": DTSTAMP carries the
    // current time, so that would fail a run at 12:00:00 UTC.
    expect(ics).not.toMatch(/^DT(START|END):/m);
  });

  it('exports a timed event when the paired time is filled in', async () => {
    const ics = await downloadIcs('depart-time');
    expect(ics).toContain('DTSTART:20261118T093000');
    expect(ics).toContain('DTEND:20261118T103000');
  });
});

describe('the optional email box on the live page', () => {
  const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

  /** Opens the one slot's form and returns the email box's description. */
  async function emailHelp(sendReminders: boolean, slotAt: string | null) {
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, requireEmail: false, sendReminders }}
        fields={FIELDS}
        groupByRef={null}
        slots={[{ ...SLOTS[0]!, slotAt }]}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Sign up for / }));
    const email = await screen.findByLabelText('Email (optional)', {}, { timeout: 5000 });
    return document.getElementById(email.getAttribute('aria-describedby') ?? '')?.textContent;
  }

  it('promises a reminder where reminders are on and the slot is dated ahead', async () => {
    expect(await emailHelp(true, inHours(72))).toContain(', and a reminder before your slot.');
  });

  // The rule the confirmation email follows: src/lib/reminder-eligibility.ts.
  for (const [why, sendReminders, slotAt] of [
    ['reminders are off', false, inHours(72)],
    ['the slot has no date', true, null],
    ['the slot is less than an hour away', true, inHours(0.5)],
    ['the slot is less than a day away', true, inHours(6)],
  ] as const) {
    it(`promises none where ${why}`, async () => {
      const help = await emailHelp(sendReminders, slotAt);
      expect(help).toContain("We'll email you your link to change or cancel.");
      expect(help).not.toContain('reminder');
    });
  }
});

describe('the live page past its closing time', () => {
  const NOW = Date.parse('2030-04-06T12:00:00Z');
  const ROW = { title: 'Snack duty', description: '', settings: {}, status: 'open' as const };

  function renderLive(closesAt: Date | null) {
    render(
      <SignupViewBody
        locale="en"
        signup={toSignupViewSignup({ ...ROW, closesAt }, NOW)}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
  }

  it('shows an open signup whose closing time has passed as closed, with no Sign up button', () => {
    renderLive(new Date(NOW - 60_000));
    expect(screen.getByText('This signup is no longer collecting responses.')).toBeInTheDocument();
    expect(screen.getByText('Closed', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Sign up/ })).toBeNull();
  });

  it('still offers Sign up before the closing time', () => {
    renderLive(new Date(NOW + 60_000));
    expect(screen.queryByText('This signup is no longer collecting responses.')).toBeNull();
    expect(screen.getByRole('button', { name: /^Sign up for / })).toBeInTheDocument();
  });
});

describe("the signup's description", () => {
  const ROW = { title: 'Snack duty', settings: {}, status: 'open' as const, closesAt: null };

  function renderWith(description: string) {
    const { container } = render(
      <SignupViewBody
        locale="en"
        signup={toSignupViewSignup({ ...ROW, description })}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="preview"
        organizerLocale="en"
      />,
    );
    return container.querySelector('header p');
  }

  it('shows under the title, trimmed, keeping the line breaks inside', () => {
    expect(renderWith('  Bring a plate.\nNut-free, please.\n')?.textContent).toBe(
      'Bring a plate.\nNut-free, please.',
    );
  });

  // A description saved before the schema trimmed it can still be only spaces.
  it.each(['', '   ', ' \n '])('shows nothing for %j', (description) => {
    expect(renderWith(description)).toBeNull();
  });
});

describe('the live page inside the lockout before a slot', () => {
  const NOW = Date.parse('2030-04-06T12:00:00Z');
  const HOUR = 3600 * 1000;
  const slot = (id: string, team: string, slotAt: number) => ({
    id,
    ref: id,
    values: { team },
    slotAt: new Date(slotAt),
    capacity: 2,
    status: 'open',
  });
  const SIGNUP_ROW = {
    settings: { lockoutHoursBeforeSlot: 24 },
    fields: [] as SlotFieldDefinition[],
    slots: [slot('soon', 'Hawks', NOW + 2 * HOUR), slot('later', 'Owls', NOW + 72 * HOUR)],
  };

  it('shows a slot that starts within the lockout as closed, with no Sign up button or count', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={[{ ref: 'team', label: 'Team', fieldType: 'text' }]}
        groupByRef={null}
        slots={toSignupViewSlots(SIGNUP_ROW, {}, NOW)}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
    expect(screen.queryByRole('button', { name: /^Sign up for Hawks/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Sign up for Owls/ })).toBeEnabled();
    expect(screen.getAllByText('Closed', { selector: 'span' })).toHaveLength(1);
    expect(screen.getAllByText('2 left')).toHaveLength(1);
  });

  it('closes no slot when the signup sets no lockout', () => {
    const slots = toSignupViewSlots({ ...SIGNUP_ROW, settings: {} }, {}, NOW);
    expect(slots.map((s) => s.status)).toEqual(['open', 'open']);
  });
});

describe('<SignupViewBody /> for a returning participant', () => {
  const OWN = [{ slotId: 's1', editUrl: '/s/example/c/com_1?t=tok' }];

  function renderOwn(status: 'open' | 'closed', mode: 'live' | 'preview' = 'live') {
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status }}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        {...(mode === 'preview'
          ? { mode, organizerLocale: 'en' as const }
          : { mode, Sheet: CommitDialog })}
        ownCommitments={OWN}
      />,
    );
  }

  it('opens the newest of several on one slot, which it counts as one slot', () => {
    const newest = '/s/example/c/com_2?t=tok';
    const twice = [...OWN, { slotId: 's1', editUrl: newest }];
    const view = (status: 'open' | 'closed') => (
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status }}
        fields={FIELDS}
        groupByRef={null}
        slots={SLOTS}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
        ownCommitments={twice}
      />
    );
    const { rerender } = render(view('open'));
    expect(screen.getByRole('link', { name: /^Edit your spot for/ })).toHaveAttribute(
      'href',
      newest,
    );
    expect(screen.getByRole('link', { name: 'Edit or cancel' })).toHaveAttribute('href', newest);
    expect(screen.getByText("You're signed up").parentElement).toHaveTextContent(/Hawks/);
    // Closing keeps every one of them.
    rerender(view('closed'));
    expect(
      screen.getByText('No one new can sign up, but your spots are still yours.'),
    ).toBeInTheDocument();
  });

  it('shows the signed-up bar and its edit link on an open signup', () => {
    renderOwn('open');
    expect(screen.getByText("You're signed up")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit or cancel' })).toHaveAttribute(
      'href',
      OWN[0]!.editUrl,
    );
    expect(screen.queryByText('Closed', { selector: 'p' })).toBeNull();
  });

  it('keeps the signed-up bar under the Closed banner, and says their spot is still theirs', () => {
    renderOwn('closed');
    expect(screen.getByText('Closed', { selector: 'p' })).toBeInTheDocument();
    expect(
      screen.getByText('No one new can sign up, but your spot is still yours.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('This signup is no longer collecting responses.')).toBeNull();
    expect(screen.getByText("You're signed up")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit or cancel' })).toHaveAttribute(
      'href',
      OWN[0]!.editUrl,
    );
  });

  it('says "spots" for someone with more than one slot on a closed signup', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status: 'closed' }}
        fields={FIELDS}
        groupByRef={null}
        slots={[...SLOTS, { ...SLOTS[0]!, id: 's2', ref: 's2' }]}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
        ownCommitments={[...OWN, { ...OWN[0]!, slotId: 's2' }]}
      />,
    );
    expect(
      screen.getByText('No one new can sign up, but your spots are still yours.'),
    ).toBeInTheDocument();
    expect(screen.getByText('2 slots', { selector: 'span.text-ink' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage' })).toBeInTheDocument();
  });

  describe('with a spot that is only held', () => {
    const [s1] = SLOTS as [SignupViewSlot];
    const ROWS = [
      { ...s1, values: { date: '2026-05-17', team: 'Hawks' } },
      { ...s1, id: 's2', ref: 's2', values: { date: '2026-05-24', team: 'Owls' } },
      {
        ...s1,
        id: 's3',
        ref: 's3',
        values: { date: '2026-05-31', team: 'Wrens' },
        capacity: 1,
        committed: 1,
        held: 1,
      },
    ];
    const own = (slotId: string, held: boolean, next: string | null = null) => ({
      slotId,
      editUrl: `/s/example/c/${slotId}?t=tok`,
      held,
      next,
    });

    function renderHeld(
      ownCommitments: ReturnType<typeof own>[],
      status: 'open' | 'closed' = 'open',
      locale: CatalogLocale = 'en',
    ) {
      render(
        <SignupViewBody
          locale={locale}
          signup={{ ...SIGNUP, status }}
          fields={FIELDS}
          groupByRef={null}
          slots={ROWS}
          slug="example"
          mode="live"
          Sheet={CommitDialog}
          ownCommitments={ownCommitments}
        />,
      );
    }

    it('gives each held one a bar of its own above the bar for the final ones', () => {
      renderHeld([own('s1', false), own('s2', true), own('s3', true)]);
      const holding = (slot: string) =>
        screen.getByText(
          (_, el) =>
            el?.textContent === `We're holding your spot for ${slot}. It isn't final yet.` &&
            el.id !== '',
        );
      const first = holding('Sun, May 24 · Owls');
      const second = holding('Sun, May 31 · Wrens');
      const final = screen.getByText("You're signed up").closest('div')!;
      // The final bar names the one final slot, not all three.
      expect(final).toHaveTextContent("You're signed up for Sun, May 17 · Hawks.");
      expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(second.compareDocumentPosition(final) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // Each bar's link goes to its own edit page, and says which slot it is.
      const links = screen.getAllByRole('link', { name: 'Edit or cancel' });
      expect(links.map((a) => a.getAttribute('href'))).toEqual([
        own('s2', true).editUrl,
        own('s3', true).editUrl,
        own('s1', false).editUrl,
      ]);
      expect(links[0]).toHaveAccessibleDescription(/Owls/);
      expect(links[1]).toHaveAccessibleDescription(/Wrens/);
    });

    it("links each held one to the site's own page for it, where there is one", () => {
      renderHeld([own('s1', false), own('s2', true, '/s/example/waiver/a'), own('s3', true)]);
      const finish = screen.getByRole('link', { name: 'Finish' });
      expect(finish).toHaveAttribute('href', '/s/example/waiver/a');
      expect(finish).toHaveAccessibleDescription(/Owls/);
      // Beside the link to its edit page, which stays.
      expect(screen.getAllByRole('link', { name: 'Edit or cancel' })).toHaveLength(3);
    });

    it('never says they are signed up when all they have is held', () => {
      renderHeld([own('s2', true)]);
      expect(screen.getByText("We're holding your spot")).toBeInTheDocument();
      expect(screen.queryByText("You're signed up")).toBeNull();
    });

    it('does not promise a held spot is theirs once the signup has closed', () => {
      renderHeld([own('s2', true)], 'closed');
      expect(
        screen.getByText('This signup is no longer collecting responses.'),
      ).toBeInTheDocument();
      expect(screen.getByText("We're holding your spot")).toBeInTheDocument();
      cleanup();
      // Only the final one is still theirs.
      renderHeld([own('s1', false), own('s2', true)], 'closed');
      expect(
        screen.getByText('No one new can sign up, but your spot is still yours.'),
      ).toBeInTheDocument();
    });

    it('offers Edit on their own held slot, not "Held"', () => {
      renderHeld([own('s3', true)]);
      expect(screen.getByRole('link', { name: /^Edit your spot for .*Wrens/ })).toBeInTheDocument();
      expect(screen.queryByText('Held')).toBeNull();
      expect(screen.queryByText('It may open again.')).toBeNull();
    });

    it('tells a held one from the final ones on the same slot', () => {
      const newest = { ...own('s1', true), editUrl: '/s/example/c/newest?t=tok' };
      const mine = [own('s1', false), own('s1', false), own('s2', false), newest];
      renderHeld(mine, 'closed');
      expect(screen.getByText("We're holding your spot").parentElement).toHaveTextContent(/Hawks/);
      // Two final ones on one slot and one on another are two slots.
      expect(screen.getByText("You're signed up").parentElement).toHaveTextContent('2 slots');
      expect(screen.getByRole('link', { name: 'Manage' })).toHaveAttribute(
        'href',
        mine[0]!.editUrl,
      );
      expect(
        screen.getByText('No one new can sign up, but your spots are still yours.'),
      ).toBeInTheDocument();
      cleanup();
      // The held one isn't among the spots a closed signup says are theirs.
      renderHeld([mine[0]!, newest], 'closed');
      expect(
        screen.getByText('No one new can sign up, but your spot is still yours.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Edit your spot for .*Hawks/ })).toHaveAttribute(
        'href',
        newest.editUrl,
      );
    });

    it('asks for its words in the signup’s language', () => {
      renderHeld([own('s2', true, '/s/example/waiver/a')], 'open', OTHER_LOCALE);
      const view = (key: string) => `participant.signupView.${key} in ${OTHER_LOCALE}`;
      expect(screen.getByText(view('holding'))).toBeInTheDocument();
      expect(screen.getByRole('link', { name: view('finish') })).toBeInTheDocument();
      expect(screen.getByText(view('held'))).toBeInTheDocument();
      expect(screen.getByText(view('mayOpen'))).toBeInTheDocument();
    });
  });

  it('shows only the Preview banner in the organizer preview of a closed signup', () => {
    renderOwn('closed', 'preview');
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(screen.queryByText('Closed', { selector: 'p' })).toBeNull();
    expect(screen.queryByText("You're signed up")).toBeNull();
  });
});

describe('naming the slot once its row is out of sight', () => {
  const settle = { timeout: 5000 };
  // Three shifts with the same name on one Saturday, grouped by date, so the
  // time is what tells them apart.
  const SHIFT_FIELDS: SignupViewField[] = [
    { ref: 'date', label: 'Date', fieldType: 'date' },
    { ref: 'task', label: 'Task', fieldType: 'text' },
    { ref: 'start', label: 'Start', fieldType: 'time' },
  ];
  const SHIFTS: SignupViewSlot[] = [
    {
      ...SLOTS[0]!,
      id: 'am',
      values: { date: '2026-11-07', task: 'Sort and pack food', start: '09:00' },
    },
    {
      ...SLOTS[0]!,
      id: 'pm',
      values: { date: '2026-11-07', task: 'Sort and pack food', start: '12:00' },
    },
  ];
  // Not grouped: the same dish on two dates, with the date in the row's
  // second line.
  const DISH_FIELDS: SignupViewField[] = [
    { ref: 'item', label: 'Item', fieldType: 'text' },
    { ref: 'date', label: 'Date', fieldType: 'date' },
  ];
  const DISHES: SignupViewSlot[] = [
    { ...SLOTS[0]!, id: 'd1', values: { item: 'Bring a dish', date: '2026-11-07' } },
    { ...SLOTS[0]!, id: 'd2', values: { item: 'Bring a dish', date: '2026-11-14' } },
  ];

  function renderLive(
    fields: SignupViewField[],
    groupByRef: string | null,
    slots: SignupViewSlot[],
  ) {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={fields}
        groupByRef={groupByRef}
        slots={slots}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
      />,
    );
  }

  async function signUp(button: RegExp) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: { commitment: { id: 'com_1' }, editUrl: 'https://example.test/s/example/c/com_1' },
        }),
      })),
    );
    try {
      fireEvent.click(screen.getByRole('button', { name: button }));
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat Example' } });
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'pat@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await screen.findByRole('heading', { name: "You're in." }, settle);
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it("shows a grouped slot's date and time above its name in the sheet", async () => {
    renderLive(SHIFT_FIELDS, 'date', SHIFTS);
    fireEvent.click(screen.getByRole('button', { name: /^Sign up for .*12:00/ }));
    const dialog = await screen.findByRole('dialog', {}, settle);
    expect(within(dialog).getByText(/^Sat, Nov 7 · 12:00\sPM$/)).toBeInTheDocument();
    expect(within(dialog).getByText('Sort and pack food')).toBeInTheDocument();
  });

  it('announces the sheet with the group named once', async () => {
    renderLive(SHIFT_FIELDS, 'date', SHIFTS);
    fireEvent.click(screen.getByRole('button', { name: /^Sign up for .*12:00/ }));
    expect(await screen.findByRole('dialog', {}, settle)).toHaveAccessibleName(
      /^Sign up for Sat, Nov 7, Sort and pack food, 12:00\sPM$/,
    );
  });

  it('names a grouped slot\'s date and time in "You\'re in."', async () => {
    renderLive(SHIFT_FIELDS, 'date', SHIFTS);
    await signUp(/^Sign up for .*12:00/);
    expect(
      screen.getByText(/^Sat, Nov 7 · Sort and pack food · 12:00\sPM$/, { selector: 'strong' }),
    ).toBeInTheDocument();
  });

  it('shows an ungrouped slot\'s date in the sheet and in "You\'re in."', async () => {
    renderLive(DISH_FIELDS, null, DISHES);
    fireEvent.click(screen.getByRole('button', { name: /^Sign up for .*Nov 14/ }));
    const dialog = await screen.findByRole('dialog', {}, settle);
    expect(within(dialog).getByText('Sat, Nov 14')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await signUp(/^Sign up for .*Nov 14/);
    expect(
      screen.getByText('Bring a dish · Sat, Nov 14', { selector: 'strong' }),
    ).toBeInTheDocument();
  });

  it('shows no line above the name of a slot with nothing but its title', async () => {
    renderLive([{ ref: 'item', label: 'Item', fieldType: 'text' }], null, [
      { ...SLOTS[0]!, id: 'only', values: { item: 'Cookies' } },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Sign up for Cookies' }));
    const dialog = await screen.findByRole('dialog', {}, settle);
    expect(within(dialog).getByRole('heading')).toHaveTextContent(/^Sign up for CookiesCookies$/);
    expect(dialog.querySelector('p[aria-hidden="true"]')).toBeNull();
  });

  it('leaves "(no date)" out of the name of a slot in the no-date group', async () => {
    renderLive(SHIFT_FIELDS, 'date', [
      { ...SLOTS[0]!, id: 'undated', values: { task: 'Sort and pack food', start: '09:00' } },
    ]);
    await signUp(/^Sign up for /);
    expect(
      screen.getByText(/^Sort and pack food · 9:00\sAM$/, { selector: 'strong' }),
    ).toBeInTheDocument();
  });

  it('names the group and time in the signed-up bar', () => {
    render(
      <SignupViewBody
        locale="en"
        signup={SIGNUP}
        fields={SHIFT_FIELDS}
        groupByRef="date"
        slots={SHIFTS}
        slug="example"
        mode="live"
        Sheet={CommitDialog}
        ownCommitments={[{ slotId: 'pm', editUrl: '/s/example/c/com_1?t=tok' }]}
      />,
    );
    expect(
      screen.getByText(/^Sat, Nov 7 · Sort and pack food · 12:00\sPM$/, {
        selector: 'span.text-ink',
      }),
    ).toBeInTheDocument();
  });
});

describe('"You\'re in." and the address the link went to', () => {
  const settle = { timeout: 5000 };

  async function signUpWith(email: string, requireEmail: boolean) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: { commitment: { id: 'com_1' }, editUrl: 'https://example.test/s/example/c/com_1' },
        }),
      })),
    );
    try {
      render(
        <SignupViewBody
          locale="en"
          signup={{ ...SIGNUP, requireEmail }}
          fields={FIELDS}
          groupByRef={null}
          slots={[SLOTS[0]!]}
          slug="example"
          mode="live"
          Sheet={CommitDialog}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /^Sign up for / }));
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat Example' } });
      fireEvent.change(screen.getByLabelText(requireEmail ? 'Email' : 'Email (optional)'), {
        target: { value: email },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      return await screen.findByRole('heading', { name: "You're in." }, settle);
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it('names the address the link was emailed to', async () => {
    await signUpWith('  pat@exmaple.com ', true);
    const address = screen.getByText('pat@exmaple.com', { selector: 'strong' });
    expect(address).toHaveClass('break-words');
    expect(address.closest('p')).toHaveTextContent(
      /^We've saved your spot for .+ and emailed this link to pat@exmaple\.com\. Bookmark it to edit or cancel later:$/,
    );
  });

  it('reads as before when an optional email is left blank', async () => {
    await signUpWith('', false);
    expect(screen.queryByText(/emailed this link/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Save this link now: we won't email it, and only this browser remembers it.",
      ),
    ).toBeInTheDocument();
  });
});

// The sign-up sheet's line under Done leads to the home page, which is in the
// site's languages only, so the page gives it only to a signup in one of them.
describe('the sign-up sheet’s line under Done', () => {
  const settle = { timeout: 5000 };
  const strict = {
    onError: (error: Error) => {
      throw error;
    },
  };

  /** Signs up on a live signup in `locale`, and returns the line's link, or null. */
  async function signUpIn(locale: CatalogLocale) {
    const dialog = getTranslator(locale, 'participant.dialog', strict);
    const fields = getTranslator(locale, 'participant.fields', strict);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: { commitment: { id: 'com_1' }, editUrl: 'https://example.test/s/example/c/com_1' },
        }),
      })),
    );
    try {
      render(
        <SignupViewBody
          locale={locale}
          signup={SIGNUP}
          fields={FIELDS}
          groupByRef={null}
          slots={[SLOTS[0]!]}
          slug="example"
          mode="live"
          Sheet={CommitDialog}
        />,
      );
      const [before, after] = dialog('signUpFor', { slot: '\u0000' }).split('\u0000');
      fireEvent.click(
        screen.getByRole('button', {
          name: (name) => name.startsWith(before!) && name.endsWith(after!),
        }),
      );
      fireEvent.change(await screen.findByLabelText(fields('name'), {}, settle), {
        target: { value: 'Pat Example' },
      });
      fireEvent.change(screen.getByLabelText(fields('email')), {
        target: { value: 'pat@example.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: dialog('confirm') }));
      const done = await screen.findByRole('dialog', { name: dialog('youreIn') }, settle);
      return done.querySelector('a[href="/?ref=dialog_done"]');
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it('is on an English signup', async () => {
    shipOnlyEnglish();
    expect(await signUpIn('en')).toHaveTextContent('Make a free signup');
  });

  it(`is left off a ${OTHER_LANGUAGE} signup while the site’s pages aren’t in ${OTHER_LANGUAGE}`, async () => {
    shipOnlyEnglish();
    expect(await signUpIn(OTHER_LOCALE)).toBeNull();
  });

  it(`is on a ${OTHER_LANGUAGE} signup once the site’s pages are in ${OTHER_LANGUAGE}`, async () => {
    shipOnlyEnglish();
    ship('site', ['en', OTHER_LOCALE]);
    const link = await signUpIn(OTHER_LOCALE);
    const dialog = getTranslator(OTHER_LOCALE, 'participant.dialog', strict);
    expect(link?.closest('p')).toHaveTextContent(
      dialog.markup('invite', { link: (chunks) => chunks }),
    );
  });
});

describe('<SignupViewBody mode="embed" />, shown inside another website', () => {
  const ROWS: SignupViewSlot[] = [
    { ...SLOTS[0]!, id: 'slot_open', values: { date: '2026-05-17', team: 'Hawks' } },
    {
      ...SLOTS[0]!,
      id: 'slot_full',
      values: { date: '2026-05-24', team: 'Owls' },
      capacity: 1,
      committed: 1,
    },
    {
      ...SLOTS[0]!,
      id: 'slot_closed',
      values: { date: '2026-05-31', team: 'Wrens' },
      status: 'closed',
    },
  ];

  const HINT = 'Pick a slot to sign up for it in a new tab.';

  function renderEmbed(over: Partial<SignupViewSignup> = {}, slots = ROWS) {
    provided.length = 0;
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, ...over }}
        fields={FIELDS}
        groupByRef={null}
        slots={slots}
        slug="snack-duty"
        mode="embed"
      />,
    );
  }

  it('makes Sign up a link to the signup’s page, opening that slot’s form in a new tab', () => {
    renderEmbed();
    const link = screen.getByRole('link', { name: /^Sign up for .*Hawks/ });
    expect(link).toHaveAttribute('href', '/s/snack-duty?slot=slot_open');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener');
    expect(link).toHaveAccessibleDescription('Opens in a new tab');
    expect(link).toHaveTextContent('Sign up');
  });

  it('makes the whole row the link, and a link to look at, not the sheet’s button', () => {
    renderEmbed();
    const link = screen.getByRole('link', { name: /^Sign up for .*Hawks/ });
    // Stretched over its row, which it's positioned against.
    expect(link).toHaveClass('after:absolute', 'after:inset-0', 'text-brand');
    expect(link).not.toHaveClass('bg-brand');
    expect(link.closest('li')).toHaveClass('relative');
    // Its arrow is drawn, not read: the name and description say it all.
    expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('says above the list, for everyone, that signing up opens a new tab', () => {
    renderEmbed();
    const hint = screen.getByText(HINT);
    const list = screen.getAllByRole('list')[0]!;
    expect(hint.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says nothing of new tabs when there’s nothing to sign up for', () => {
    renderEmbed({}, [ROWS[1]!, ROWS[2]!]);
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it('has no form to fill in, so it sends the page no sign-up messages', () => {
    renderEmbed();
    expect(screen.queryByRole('button')).toBeNull();
    expect(provided).toEqual([]);
  });

  it('says Full and Closed where nobody can sign up, with no link', () => {
    renderEmbed();
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByText('Full')).toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
  });

  it('links nowhere on a closed signup, under its Closed banner', () => {
    renderEmbed({ status: 'closed' });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText(HINT)).toBeNull();
    expect(screen.getByText('This signup is no longer collecting responses.')).toBeInTheDocument();
  });

  it('keeps the title as the frame’s own h1', () => {
    renderEmbed();
    expect(screen.getByRole('heading', { level: 1, name: 'Snack duty' })).toBeInTheDocument();
  });
});

describe('<SignupViewBody mode="live" /> opening a slot’s form from the address', () => {
  const ROWS: SignupViewSlot[] = [
    { ...SLOTS[0]!, id: 'slot_hawks', values: { date: '2026-05-17', team: 'Hawks' } },
    { ...SLOTS[0]!, id: 'slot_owls', values: { date: '2026-05-24', team: 'Owls' } },
  ];

  function renderLive(
    openSlotId: string | null,
    ownCommitments?: { slotId: string; editUrl: string; held?: boolean }[],
    live: {
      another?: boolean;
      knownAs?: { name: string; email: string };
      slots?: SignupViewSlot[];
      status?: 'open' | 'closed';
    } = {},
  ) {
    const { slots = ROWS, status = 'open', ...again } = live;
    render(
      <SignupViewBody
        locale="en"
        signup={{ ...SIGNUP, status }}
        fields={FIELDS}
        groupByRef={null}
        slots={slots}
        slug="snack-duty"
        mode="live"
        Sheet={CommitDialog}
        openSlotId={openSlotId}
        {...again}
        {...(ownCommitments ? { ownCommitments } : {})}
      />,
    );
  }

  it('opens the named slot’s form as the page loads', async () => {
    renderLive('slot_owls');
    const sheet = await screen.findByRole('dialog', {}, { timeout: 5000 });
    expect(sheet).toHaveAccessibleName(/^Sign up for .*Owls/);
  });

  it('opens nothing for an id that isn’t one of its slots', async () => {
    renderLive('slot_other');
    // Give an effect the chance to open it before saying it didn't.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens nothing for a slot this browser already holds, which shows Edit', async () => {
    renderLive('slot_owls', [{ slotId: 'slot_owls', editUrl: '/s/snack-duty/c/com_1?token=t' }]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('for another sign-up', () => {
    const own = ROWS.map((row) => ({
      slotId: row.id,
      editUrl: `/s/snack-duty/c/com_${row.id}?token=t`,
    }));
    const pat = { name: 'Pat Example', email: 'pat@example.com' };

    it('opens the form for a slot this browser already holds, as that person', async () => {
      renderLive('slot_owls', own, { another: true, knownAs: pat });
      const sheet = await screen.findByRole('dialog', {}, { timeout: 5000 });
      expect(sheet).toHaveAccessibleName(/^Sign up for .*Owls/);
      expect(within(sheet).getByLabelText('Your name')).toHaveValue(pat.name);
      expect(within(sheet).getByLabelText('Email')).toHaveValue(pat.email);
      // Only that row: the other one still shows Edit.
      expect(
        screen.getAllByRole('link', { name: /^Edit your spot for/, hidden: true }),
      ).toHaveLength(1);
      expect(
        screen.getByRole('link', { name: /^Edit your spot for .*Hawks/, hidden: true }),
      ).toBeInTheDocument();
    });

    it.each([
      ['a full slot', { slots: ROWS.map((r) => ({ ...r, committed: 2 })) }],
      ['a closed slot', { slots: ROWS.map((r) => ({ ...r, status: 'closed' as const })) }],
      ['a closed signup', { status: 'closed' as const }],
    ])('leaves the row on Edit for %s', async (_, live) => {
      renderLive('slot_owls', own, { another: true, knownAs: pat, ...live });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getAllByRole('link', { name: /^Edit your spot for/ })).toHaveLength(2);
    });

    // The server refuses another until that one is settled.
    it('leaves the row on Edit while their newest there is only held', async () => {
      const [hawks, owls] = own as [(typeof own)[0], (typeof own)[0]];
      renderLive('slot_owls', [hawks, owls, { ...owls, editUrl: '/s/x/c/newest', held: true }], {
        another: true,
        knownAs: pat,
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('link', { name: /^Edit your spot for .*Owls/ })).toHaveAttribute(
        'href',
        '/s/x/c/newest',
      );
    });

    it('changes nothing when the address names no slot', async () => {
      renderLive(null, own, { another: true });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getAllByRole('link', { name: /^Edit your spot for/ })).toHaveLength(2);
    });
  });
});
