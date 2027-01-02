// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  act,
  fireEvent,
  render as renderUi,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { BuildWysiwyg } from '@/components/build-wysiwyg/BuildWysiwyg';
import { shareText } from '@/components/share/share-text';
import { getTestTranslator } from '@/i18n/testing/translator';
import {
  publishCheckCopy,
  publishCheckTarget,
  sitePublishAnswer,
  type PublishCheck,
} from '@/lib/publish-check';
import { BuildBridge, useRegisterBuildTab } from './BuildBridge';
import { HeaderAnnouncer } from './HeaderAnnouncer';
import { signupHeaderText } from './header-text';
import { PublishButton, PublishRefusal } from './PublishButton';
import { ShareButton } from './ShareButton';
import { ShareScope } from './ShareScope';
import type { StatusAction } from './StatusActionForm';
import type { ReactElement } from 'react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { BUILD_TAB_NAMESPACES } from '@/components/build-wysiwyg/client-namespaces';

/** Renders `ui` with the Build tab's messages in English, as its page gives them. */
const wrapper = englishMessages(BUILD_TAB_NAMESPACES);
const render = (ui: ReactElement) => renderUi(ui, { wrapper });

vi.mock('@/components/share/ShareQrCode', () => ({ ShareQrCode: () => null }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/app/signups/sig_1/build',
}));
const loads = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/components/share/load-share-panel', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/components/share/load-share-panel')>();
  return {
    ...real,
    loadSharePanel: () => {
      loads.count += 1;
      return real.loadSharePanel();
    },
  };
});

/** The share panel's words in English, as `SignupHeader` passes them. */
const SHARE_TEXT = shareText(getTestTranslator('organizer.share'), 'Bake sale helpers');

const LINK = 'https://your-site.example/s/bake-sale-k3x';

/** The header's words in English, as the layout passes them. */
const TEXT = signupHeaderText(getTestTranslator('organizer.signup'));

const EMPTY: PublishCheck = { kind: 'all_blank', slotId: 'slot_a', slotCount: 1 };

/** What the action answers for `check`, with the words the server puts with it. */
const answer = (check: PublishCheck) => ({
  check,
  copy: publishCheckCopy(check, getTestTranslator('organizer.signup.check')),
  target: publishCheckTarget(check),
});

/** What the action answers when the site's own rule refused, in the site's words. */
const NO_VENUE = {
  name: 'no_venue',
  title: 'Add a venue first',
  body: '2 slots have no venue.',
  action: 'Add a venue',
  link: { href: '/app/venues', label: 'Add a venue' },
  dismiss: 'Later',
};
const bySite = sitePublishAnswer(NO_VENUE, getTestTranslator('organizer.signup.check'));

/** The same refusal as a question: each button is an answer, and the first goes nowhere. */
const asking = sitePublishAnswer(
  { ...NO_VENUE, link: null },
  getTestTranslator('organizer.signup.check'),
  ['action', 'dismiss'],
);

/** A window this wide; jsdom has no matchMedia of its own. */
function windowWidth(width: number) {
  window.matchMedia = (query: string) =>
    ({
      matches: width >= Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? 0),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
}

/** Stands in for the Build tab, as BuildWysiwyg registers itself. */
function FakeBuildTab(props: Parameters<typeof useRegisterBuildTab>[0]) {
  useRegisterBuildTab(props);
  return null;
}

/**
 * The header's Publish and share, on a computer and a phone, as SignupHeader
 * lays them out in the layout's HeaderAnnouncer, with the Share button that
 * takes its place once published (here from the start, to show the panel
 * Publish opens). `page` is the tab.
 */
function Header({
  action,
  buildTab,
  page,
}: {
  action: StatusAction;
  buildTab?: Parameters<typeof FakeBuildTab>[0];
  page?: ReactNode;
}) {
  return (
    <BuildBridge buildHref="/app/signups/sig_1/build" slots={{ count: 0, spoken: '0 slots' }}>
      <HeaderAnnouncer status="draft" announcements={TEXT.announcements}>
        <ShareScope
          text={SHARE_TEXT}
          publishAction={action}
          signupId="sig_1"
          title="Bake sale helpers"
          slug="bake-sale-k3x"
          url={LINK}
          embedUrl={null}
          printUrl={`${LINK}/print`}
          message=""
        >
          <div data-testid="desktop">
            <PublishButton variant="desktop" text={TEXT.publish} />
            <ShareButton variant="desktop" />
            <PublishRefusal text={TEXT.publish} />
          </div>
          <div data-testid="phone">
            <PublishButton variant="phone" text={TEXT.publish} />
          </div>
        </ShareScope>
      </HeaderAnnouncer>
      {buildTab ? <FakeBuildTab {...buildTab} /> : null}
      {page}
    </BuildBridge>
  );
}

/** A Build tab whose fix opens a field and focuses it once rendered, as BuildWysiwyg does. */
function FieldTab() {
  const [opened, setOpened] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  useRegisterBuildTab({
    flushPendingSaves: async () => true,
    openSlot: () => {
      setOpened((n) => n + 1);
      return true;
    },
  });
  useEffect(() => {
    if (opened) field.current?.focus();
  }, [opened]);
  return <input ref={field} aria-label="What value" />;
}

const publishIn = (where: 'desktop' | 'phone') =>
  within(screen.getByTestId(where)).getByRole('button', { name: 'Publish and share' });
const checking = () => screen.queryAllByRole('button', { name: 'Checking…' });

/**
 * A Header on fake timers whose Build tab's saves answer only when `save` is
 * called: true, or false for a save that failed.
 */
function slowSaves(action: StatusAction) {
  vi.useFakeTimers();
  let settle: (saved: boolean) => void = () => {};
  render(
    <Header
      action={action}
      buildTab={{
        flushPendingSaves: () => new Promise<boolean>((resolve) => (settle = resolve)),
        openSlot: () => true,
      }}
    />,
  );
  return {
    wait: (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms)),
    save: (saved = true) => act(async () => settle(saved)),
  };
}

async function press(button: HTMLElement) {
  await act(async () => {
    fireEvent.click(button);
  });
}

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'matchMedia');
  router.push.mockClear();
});

describe('Publish and share', () => {
  beforeEach(() => windowWidth(1280));

  it('saves what the Build tab has pending, then publishes', async () => {
    let saved: (value: boolean) => void = () => {};
    const flushPendingSaves = vi.fn(() => new Promise<boolean>((resolve) => (saved = resolve)));
    const publish = vi.fn<StatusAction>(async () => ({ published: true }));
    render(<Header action={publish} buildTab={{ flushPendingSaves, openSlot: () => true }} />);
    const before = loads.count;

    await press(publishIn('desktop'));
    // The share panel's code starts loading at once; Publish waits for the saves.
    expect(loads.count).toBe(before + 1);
    expect(flushPendingSaves).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    // Busy at once, so a second press does nothing, though it doesn't look it yet.
    const busy = publishIn('desktop');
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    await press(busy);
    expect(flushPendingSaves).toHaveBeenCalledOnce();

    await act(async () => saved(true));
    expect(publish).toHaveBeenCalledOnce();
    expect(await screen.findByRole('dialog', { name: 'Now send people the link' })).toBeVisible();
  });

  it('says Checking…, on both buttons, only once the answer is slow, until the panel opens', async () => {
    const { wait, save } = slowSaves(async () => answer(EMPTY));
    await press(publishIn('desktop'));
    await wait(299);
    expect(checking()).toHaveLength(0);
    await wait(1);
    expect(checking()).toHaveLength(2);
    for (const button of checking()) expect(button).toHaveAttribute('aria-busy', 'true');

    // The check answers at 350 ms, and its panel takes over from the spinner.
    await wait(50);
    await save();
    expect(screen.getByRole('dialog', { name: 'Nothing to sign up for yet' })).toBeInTheDocument();
    expect(checking()).toHaveLength(0);
    // Closing the panel doesn't bring it back.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Fill it in' }), { key: 'Escape' });
    await wait(1_000);
    expect(checking()).toHaveLength(0);
  });

  it('stops saying Checking… as a save’s refusal shows', async () => {
    const { wait, save } = slowSaves(async () => answer(EMPTY));
    await press(publishIn('desktop'));
    await wait(350);
    expect(checking()).toHaveLength(2);
    await save(false);
    expect(screen.getByRole('alert')).toHaveTextContent(
      "A change didn't save. Fix it, then publish.",
    );
    expect(checking()).toHaveLength(0);
  });

  it('keeps Checking… 400 ms at least when nothing else on screen changes', async () => {
    const { wait, save } = slowSaves(async () => null);
    await press(publishIn('desktop'));
    await wait(350);
    await save();
    // Shown at 300, so kept until 700, though it isn't busy now.
    expect(checking()).toHaveLength(2);
    expect(checking()[0]).toHaveAttribute('aria-busy', 'false');
    await wait(349);
    expect(checking()).toHaveLength(2);
    await wait(1);
    expect(checking()).toHaveLength(0);
  });

  it('waits its 300 ms again for a press just after an answer', async () => {
    const { wait, save } = slowSaves(async () => answer(EMPTY));
    await press(publishIn('desktop'));
    await wait(350);
    await save();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Fill it in' }), { key: 'Escape' });
    await wait(50);
    await press(publishIn('desktop'));
    await wait(299);
    expect(checking()).toHaveLength(0);
    await wait(1);
    expect(checking()).toHaveLength(2);
  });

  it('holds both labels in each button, so its width stays, and is named by the one shown', async () => {
    const { wait } = slowSaves(async () => null);
    const label = (button: HTMLElement, text: string) => within(button).getByText(text);
    const buttons = [publishIn('desktop'), publishIn('phone')];
    for (const button of buttons) {
      expect(label(button, 'Checking…')).toHaveClass('invisible');
      expect(label(button, 'Checking…')).toHaveAttribute('aria-hidden', 'true');
    }
    await press(buttons[0]!);
    await wait(300);
    for (const button of buttons) {
      expect(button).toHaveAccessibleName('Checking…');
      expect(label(button, 'Publish and share')).toHaveClass('invisible');
      expect(label(button, 'Publish and share')).toHaveAttribute('aria-hidden', 'true');
      expect(label(button, 'Checking…')).not.toHaveClass('invisible');
      expect(label(button, 'Checking…')).not.toHaveAttribute('aria-hidden');
    }
  });

  it('shows no spinner for a check that answers at once', async () => {
    vi.useFakeTimers();
    render(<Header action={async () => answer(EMPTY)} />);
    await press(publishIn('desktop'));
    expect(screen.getByRole('dialog', { name: 'Nothing to sign up for yet' })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(checking()).toHaveLength(0);
  });

  it('publishes straight away off the Build tab, with nothing to save', async () => {
    const publish = vi.fn<StatusAction>(async () => null);
    render(<Header action={publish} />);
    await press(publishIn('desktop'));
    expect(publish).toHaveBeenCalledOnce();
  });
});

describe('Publish and share, when a save goes wrong', () => {
  beforeEach(() => windowWidth(1280));

  it('doesn’t publish past a change that didn’t save, and says so where refusals go', async () => {
    const publish = vi.fn<StatusAction>(async () => ({ published: true }));
    render(
      <Header
        action={publish}
        buildTab={{ flushPendingSaves: async () => false, openSlot: () => true }}
      />,
    );
    await press(publishIn('desktop'));
    expect(publish).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      "A change didn't save. Fix it, then publish.",
    );
    expect(publishIn('desktop')).not.toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('goes on after a while when a save never answers, and the check reads what’s stored', async () => {
    vi.useFakeTimers();
    const publish = vi.fn<StatusAction>(async () => null);
    render(
      <Header
        action={publish}
        buildTab={{ flushPendingSaves: () => new Promise<boolean>(() => {}), openSlot: () => true }}
      />,
    );
    await press(publishIn('desktop'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(publish).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(publish).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the check on a computer', () => {
  beforeEach(() => windowWidth(1280));

  it('opens by the button, named by its title and described by its text, focus on the fix', async () => {
    render(<Header action={async () => answer(EMPTY)} />);
    const publish = publishIn('desktop');
    expect(publish).toHaveAttribute('aria-haspopup', 'dialog');
    await press(publish);

    const panel = screen.getByRole('dialog', { name: 'Nothing to sign up for yet' });
    expect(within(screen.getByTestId('desktop')).getByRole('dialog')).toBe(panel);
    expect(panel).toHaveAccessibleDescription(
      'The slot is empty. Say what people sign up for, then publish.',
    );
    expect(publish).toHaveAttribute('aria-expanded', 'true');
    // The other choice, then the fix, as the mock-up has them.
    expect(
      within(panel)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Not now', 'Fill it in']);
    expect(within(panel).getByRole('button', { name: 'Fill it in' })).toHaveFocus();
    // One panel: the phone's sheet stays shut. The live region says nothing.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('closes on Escape and Not now, putting focus back on Publish and share', async () => {
    render(<Header action={async () => answer(EMPTY)} />);
    const publish = publishIn('desktop');
    await press(publish);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Fill it in' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(publish).toHaveFocus();
    expect(publish).toHaveAttribute('aria-expanded', 'false');

    await press(publish);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(publish).toHaveFocus();
  });

  it('closes when Publish and share is pressed again, without publishing', async () => {
    const publish = vi.fn<StatusAction>(async () => answer(EMPTY));
    render(<Header action={publish} />);
    await press(publishIn('desktop'));
    expect(screen.getByRole('dialog', { name: 'Nothing to sign up for yet' })).toBeInTheDocument();
    await press(publishIn('desktop'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(publish).toHaveBeenCalledOnce();
  });

  it('offers only Not now when there are no fields, with the focus on it', async () => {
    render(<Header action={async () => answer({ kind: 'no_fields' })} />);
    await press(publishIn('desktop'));
    const panel = screen.getByRole('dialog', { name: 'Nothing to sign up for yet' });
    expect(
      within(panel)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Not now']);
    expect(within(panel).getByRole('button', { name: 'Not now' })).toHaveFocus();
  });

  it.each<[string, PublishCheck, string | null]>([
    ['an empty slot opens it', EMPTY, 'slot_a'],
    ['no slots adds one and opens it', { kind: 'no_slots' }, null],
  ])('the fix for %s on the Build tab', async (_name, check, slotId) => {
    const openSlot = vi.fn(() => true);
    render(
      <Header
        action={async () => answer(check)}
        buildTab={{ flushPendingSaves: async () => true, openSlot }}
      />,
    );
    await press(publishIn('desktop'));
    fireEvent.click(
      screen.getByRole('button', {
        name: publishCheckCopy(check, getTestTranslator('organizer.signup.check')).fix ?? '',
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(openSlot).toHaveBeenCalledWith(slotId);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('the fix on another tab goes to Build, with nothing in the address', async () => {
    render(<Header action={async () => answer(EMPTY)} />);
    await press(publishIn('desktop'));
    fireEvent.click(screen.getByRole('button', { name: 'Fill it in' }));
    expect(router.push).toHaveBeenCalledWith('/app/signups/sig_1/build');
  });
});

describe('a refusal by the site’s own rule', () => {
  it.each([
    ['desktop', 1280],
    ['phone', 390],
  ] as const)('shows in the check’s panel on a %s, its fix a link', async (where, width) => {
    windowWidth(width);
    render(<Header action={async () => bySite} />);
    const publish = publishIn(where);
    await press(publish);

    const panel = await screen.findByRole('dialog', { name: 'Add a venue first' });
    expect(panel).toHaveAccessibleDescription('2 slots have no venue.');
    const link = within(panel).getByRole('link', { name: 'Add a venue' });
    expect(link).toHaveAttribute('href', '/app/venues');
    await waitFor(() => expect(link).toHaveFocus());

    fireEvent.click(within(panel).getByRole('button', { name: 'Later' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(publish).toHaveFocus());
  });

  it.each([
    ['desktop', 1280, 'Add a venue', 'no_venue.action'],
    ['desktop', 1280, 'Later', 'no_venue.dismiss'],
    ['phone', 390, 'Later', 'no_venue.dismiss'],
  ] as const)(
    'on a %s, when it asks something, publishes with the button pressed: %s, %s',
    async (where, width, button, sent) => {
      windowWidth(width);
      const action = vi.fn<StatusAction>(async (form) =>
        form.has('answer') ? { published: true } : asking,
      );
      const flushPendingSaves = vi.fn(async () => true);
      render(<Header action={action} buildTab={{ flushPendingSaves, openSlot: () => false }} />);
      await press(publishIn(where));
      const panel = await screen.findByRole('dialog', { name: 'Add a venue first' });
      expect(action.mock.calls[0]![0].get('answer')).toBeNull();

      await press(within(panel).getByRole('button', { name: button }));
      await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
      expect(action.mock.calls[1]![0].get('answer')).toBe(sent);
      // An answer publishes as a press of the button does: the tab's edits first.
      expect(flushPendingSaves).toHaveBeenCalledTimes(2);
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Add a venue first' })).toBeNull(),
      );
    },
  );

  it.each([
    ['desktop', 1280],
    ['phone', 390],
  ] as const)(
    'on a %s, ignores the repeats of the Enter that opened it, so holding it answers nothing',
    async (where, width) => {
      windowWidth(width);
      render(<Header action={async () => asking} />);
      await press(publishIn(where));
      const panel = await screen.findByRole('dialog', { name: 'Add a venue first' });
      for (const name of ['Add a venue', 'Later']) {
        const button = within(panel).getByRole('button', { name });
        // fireEvent says false when the default was prevented: no click follows.
        expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
        expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
      }
    },
  );

  it('only closes on Escape, whatever its buttons answer', async () => {
    windowWidth(1280);
    const action = vi.fn<StatusAction>(async () => asking);
    render(<Header action={action} />);
    await press(publishIn('desktop'));
    await screen.findByRole('dialog', { name: 'Add a venue first' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(action).toHaveBeenCalledTimes(1);
  });
});

describe('the check on a phone', () => {
  beforeEach(() => windowWidth(390));

  it('opens a sheet over the bar, the fix first, and ✕ puts focus back on Publish and share', async () => {
    render(<Header action={async () => answer(EMPTY)} />);
    const publish = publishIn('phone');
    await press(publish);

    const sheet = await screen.findByRole('dialog', { name: 'Nothing to sign up for yet' });
    expect(sheet).toHaveAccessibleDescription(
      'The slot is empty. Say what people sign up for, then publish.',
    );
    expect(
      within(sheet)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent),
    ).toEqual(['Close', 'Fill it in', 'Not now']);
    await waitFor(() =>
      expect(within(sheet).getByRole('button', { name: 'Fill it in' })).toHaveFocus(),
    );

    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(publish).toHaveFocus());
  });

  it('gives focus back to Publish and share when the slot isn’t one this page has', async () => {
    render(
      <Header
        action={async () => answer(EMPTY)}
        buildTab={{ flushPendingSaves: async () => true, openSlot: () => false }}
      />,
    );
    const publish = publishIn('phone');
    await press(publish);
    const sheet = await screen.findByRole('dialog', { name: 'Nothing to sign up for yet' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fill it in' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(publish).toHaveFocus());
  });

  it('leaves focus where the fix put it', async () => {
    render(<Header action={async () => answer(EMPTY)} page={<FieldTab />} />);
    await press(publishIn('phone'));
    const sheet = await screen.findByRole('dialog', { name: 'Nothing to sign up for yet' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fill it in' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // A tick for Radix, which hands focus back a moment after the sheet closes.
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(screen.getByRole('textbox', { name: 'What value' })).toHaveFocus();
  });
});

describe('Done after the check’s fix', () => {
  const READY = "Publish and share when you're ready.";
  const RING = /\boutline-brand\b/;

  /** The Build tab, its one slot empty: the slot `EMPTY`'s fix opens. */
  const buildTab = (
    <BuildWysiwyg
      signupId="sig_1"
      signupMeta={{ title: 'Bake sale helpers', description: '' }}
      initialFields={[
        {
          id: 'f-what',
          ref: 'what',
          label: 'What',
          fieldType: 'text',
          sortOrder: 0,
          config: { fieldType: 'text', maxLength: 200 },
        },
      ]}
      initialSlots={[{ id: 'slot_a', capacity: 1, sortOrder: 0, values: {} }]}
      initialSettings={{
        requireEmail: true,
        allowNotes: true,
        showWhoSignedUp: true,
        lockoutHoursBeforeSlot: 0,
        sendReminders: true,
        groupByFieldRefs: [],
      }}
      committedBySlot={{}}
      heldBySlot={{}}
      locale="en"
      fieldDefaults={{ name: 'Untitled', firstChoice: 'Option 1', currency: 'USD' }}
    />
  );
  const what = () => screen.getByRole('textbox', { name: 'What value' });
  const done = () => fireEvent.click(screen.getByRole('button', { name: 'Done' }));

  beforeEach(() => {
    // The slot's edit saves once its debounce is over.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('on a computer, puts focus on Publish and share, rings it for a moment, and says so', async () => {
    windowWidth(1280);
    render(<Header action={async () => answer(EMPTY)} page={buildTab} />);
    const publish = publishIn('desktop');
    await press(publish);
    fireEvent.click(screen.getByRole('button', { name: 'Fill it in' }));
    expect(what()).toHaveFocus();
    fireEvent.change(what(), { target: { value: 'Cashier' } });
    expect(publish.className).not.toMatch(RING);

    vi.useFakeTimers();
    done();
    expect(publish).toHaveFocus();
    expect(publish.className).toMatch(RING);
    expect(publishIn('phone').className).not.toMatch(RING);
    expect(screen.getByRole('status')).toHaveTextContent(READY);
    // The slot is named now.
    expect(screen.getByRole('button', { name: /^Edit slot — Cashier, / })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(1_599));
    expect(publish.className).toMatch(RING);
    act(() => vi.advanceTimersByTime(1));
    expect(publish.className).not.toMatch(RING);
    expect(publish).toHaveFocus();
  });

  it('on a phone, puts focus on the bar’s Publish and share', async () => {
    windowWidth(390);
    render(<Header action={async () => answer(EMPTY)} page={buildTab} />);
    const publish = publishIn('phone');
    await press(publish);
    const sheet = await screen.findByRole('dialog', { name: 'Nothing to sign up for yet' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fill it in' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(what()).toHaveFocus();
    fireEvent.change(what(), { target: { value: 'Cashier' } });
    done();
    expect(publish).toHaveFocus();
    expect(publish.className).toMatch(RING);
    expect(publishIn('desktop').className).not.toMatch(RING);
    expect(screen.getByRole('status')).toHaveTextContent(READY);
  });

  it('takes Enter in the field the fix put focus in as Done', async () => {
    windowWidth(1280);
    render(<Header action={async () => answer(EMPTY)} page={buildTab} />);
    const publish = publishIn('desktop');
    await press(publish);
    fireEvent.click(screen.getByRole('button', { name: 'Fill it in' }));
    fireEvent.change(what(), { target: { value: 'Cashier' } });
    fireEvent.keyDown(what(), { key: 'Enter' });
    expect(screen.queryByRole('textbox', { name: 'What value' })).toBeNull();
    expect(publish).toHaveFocus();
    expect(publish.className).toMatch(RING);
    expect(screen.getByRole('status')).toHaveTextContent(READY);
  });

  it('ignores a held Enter’s repeats, so holding it after the slot doesn’t publish', async () => {
    windowWidth(1280);
    const action = vi.fn(async () => answer(EMPTY));
    render(<Header action={action} page={buildTab} />);
    const publish = publishIn('desktop');
    await press(publish);
    fireEvent.click(screen.getByRole('button', { name: 'Fill it in' }));
    fireEvent.keyDown(what(), { key: 'Enter' });
    expect(publish).toHaveFocus();
    // fireEvent says false when the default was prevented: no click follows.
    expect(fireEvent.keyDown(publish, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(publishIn('phone'), { key: 'Enter', repeat: true })).toBe(false);
    // A fresh press still works.
    expect(fireEvent.keyDown(publish, { key: 'Enter' })).toBe(true);
    expect(action).toHaveBeenCalledOnce();
  });

  it('lets a held Tab move on past it, either way, on a computer and a phone', () => {
    windowWidth(1280);
    render(<Header action={async () => answer(EMPTY)} page={buildTab} />);
    // fireEvent says true when nothing prevented the default: focus moves on.
    for (const button of [publishIn('desktop'), publishIn('phone')]) {
      expect(fireEvent.keyDown(button, { key: 'Tab', repeat: true })).toBe(true);
      expect(fireEvent.keyDown(button, { key: 'Tab', shiftKey: true, repeat: true })).toBe(true);
    }
  });

  it('drops the ring early when focus moves on', async () => {
    windowWidth(1280);
    render(<Header action={async () => answer(EMPTY)} page={buildTab} />);
    const publish = publishIn('desktop');
    await press(publish);
    fireEvent.click(screen.getByRole('button', { name: 'Fill it in' }));
    done();
    expect(publish.className).toMatch(RING);
    act(() => publish.blur());
    expect(publish.className).not.toMatch(RING);
  });

  it('leaves focus alone after a slot the organizer opened', () => {
    windowWidth(1280);
    render(<Header action={async () => answer(EMPTY)} page={buildTab} />);
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Set what, / }));
    what().focus();
    // Enter does nothing new here: the slot stays open.
    fireEvent.keyDown(what(), { key: 'Enter' });
    expect(what()).toHaveFocus();
    done();
    expect(publishIn('desktop')).not.toHaveFocus();
    expect(publishIn('desktop').className).not.toMatch(RING);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
});
