// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, type ComponentProps, type ReactNode } from 'react';
import { ClientMessages } from '@/i18n/ClientMessages';
import { CATALOG_LOCALES, type CatalogLocale } from '@/i18n/config';
import { englishMessages, standInMessages } from '@/i18n/testing/client-messages';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { getTranslator, messagesFor } from '@/i18n/translator';
import { COMMIT_DIALOG_NAMESPACES } from './client-namespaces';
import CommitDialog from './commit-dialog';
import { PREFILL_KEY } from './prefill-key';
import { ACTION_SIZING } from './slot-format';
import { QUANTITY_MAX } from '@/lib/participant-limits';
import { urlBreakSegments } from './url-breaks';

// The row-level tests all run in `mode="preview"`, which renders a *disabled*
// stand-in button. This file covers the real trigger — the only button a
// participant ever taps, and the only thing commit-dialog.tsx contributes.
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

describe('<CommitDialog /> trigger', () => {
  function renderTrigger() {
    render(
      <CommitDialog
        slotId="slot_1"
        slotTitle="Cookies"
        actionName="Sat, May 16, Cookies, Vinland Elementary"
        slotName="Sat, May 16 · Cookies · Vinland Elementary"
        slotContext="Sat, May 16 · Vinland Elementary"
        slotAt={null}
        slotHasTime={false}
        slotEndAt={null}
        spotsLeft={null}
        capacity={null}
        signupTitle="Snack duty"
        slug="example"
        requireEmail
        sendsReminder={false}
        invite
      />,
      { wrapper: englishMessages(COMMIT_DIALOG_NAMESPACES) },
    );
  }

  it('is named after its slot, so a list of them is distinguishable', () => {
    renderTrigger();
    expect(
      screen.getByRole('button', { name: 'Sign up for Sat, May 16, Cookies, Vinland Elementary' }),
    ).toBeInTheDocument();
  });

  it('carries the shared action geometry, including the 44px touch floor', () => {
    renderTrigger();
    const button = screen.getByRole('button', { name: /^Sign up for / });
    for (const cls of ACTION_SIZING.split(' ')) {
      expect(button).toHaveClass(cls);
    }
  });
});

describe('<CommitDialog /> sheet', () => {
  // Which field the sheet opens on depends on what a previous commit left in
  // localStorage, so no test may inherit another's. Without this the focus
  // tests below pass or fail on the order the file happens to run in.
  beforeEach(() => {
    window.localStorage.clear();
  });

  function openSheet({
    slotTitle = 'Cookies',
    spotsLeft = null,
    capacity = null,
    requireEmail = true,
    slotAt = null,
    slotHasTime = false,
    slotEndAt = null,
    sendsReminder = false,
    invite = true,
    wrapper = englishMessages(COMMIT_DIALOG_NAMESPACES),
    trigger = /^Sign up for /,
  }: {
    /** The slot's title, which the calendar file is named after. */
    slotTitle?: string;
    spotsLeft?: number | null;
    capacity?: number | null;
    requireEmail?: boolean;
    slotAt?: string | null;
    slotHasTime?: boolean;
    slotEndAt?: string | null;
    sendsReminder?: boolean;
    /** Whether "You're in." ends with the line under Done, as the page decides. */
    invite?: boolean;
    /** What gives the sheet its messages: the page's, in English, unless a test says. */
    wrapper?: (props: { children: ReactNode }) => ReactNode;
    /** The Sign up button's name in those messages. */
    trigger?: string | RegExp;
  } = {}) {
    render(
      <CommitDialog
        slotId="slot_1"
        slotTitle={slotTitle}
        actionName="Sat, May 16, Cookies, Vinland Elementary"
        slotName="Sat, May 16 · Cookies · Vinland Elementary"
        slotContext="Sat, May 16 · Vinland Elementary"
        slotAt={slotAt}
        slotHasTime={slotHasTime}
        slotEndAt={slotEndAt}
        spotsLeft={spotsLeft}
        capacity={capacity}
        signupTitle="Snack duty"
        slug="example"
        requireEmail={requireEmail}
        sendsReminder={sendsReminder}
        invite={invite}
      />,
      { wrapper },
    );
    fireEvent.click(screen.getByRole('button', { name: trigger }));
  }

  // jsdom + Radix mount in several passes, and these run alongside the rest of
  // the suite; the 1s default left them close enough to the edge to flake on a
  // loaded machine.
  const settle = { timeout: 5000 };

  /**
   * Presses the button that downloads the calendar file and returns the name
   * it is saved under, its SUMMARY and its DESCRIPTION, unfolded (RFC 5545
   * §3.1). jsdom's Blob has no text(), and it doesn't implement navigation,
   * which a download link's click is.
   */
  async function savedCalendarFile(button: string): Promise<{
    name: string | undefined;
    summary: string | undefined;
    description: string | undefined;
    start: string | undefined;
    end: string | undefined;
  }> {
    const blobs: Blob[] = [];
    const names: string[] = [];
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (blob: Blob) => {
      blobs.push(blob);
      return 'blob:ics';
    };
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    try {
      fireEvent.click(screen.getByRole('button', { name: button }));
      expect(blobs).toHaveLength(1);
      const ics = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blobs[0]!);
      });
      const lines = ics.replace(/\r\n /g, '').split('\r\n');
      const property = (name: string) =>
        lines.find((line) => line.startsWith(`${name}:`))?.slice(name.length + 1);
      return {
        name: names[0],
        summary: property('SUMMARY'),
        description: property('DESCRIPTION'),
        start: property('DTSTART'),
        end: property('DTEND'),
      };
    } finally {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
      click.mockRestore();
    }
  }

  const calendarDescription = async (button: string) =>
    (await savedCalendarFile(button)).description;

  /** Presses the button that opens the share sheet and returns what it was given. */
  async function shared(button: string): Promise<ShareData | undefined> {
    const share = vi.fn(async (_data: ShareData) => {});
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    try {
      fireEvent.click(screen.getByRole('button', { name: button }));
      await waitFor(() => expect(share).toHaveBeenCalledTimes(1), settle);
      return share.mock.calls[0]?.[0];
    } finally {
      delete (navigator as { share?: unknown }).share;
    }
  }

  // The reason this is a real modal and not the fixed overlay it replaced: on a
  // phone the page kept scrolling under that overlay, so the row you tapped
  // slid away mid-form and the sheet read as a floating toast. Radix's
  // scroll-lock marks the body with `data-scroll-locked`, which its stylesheet
  // turns into `overflow: hidden` plus `overscroll-behavior: contain`.
  it('locks page scroll while open and releases it on close', async () => {
    openSheet();
    await waitFor(() => expect(document.body).toHaveAttribute('data-scroll-locked'), settle);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.body).not.toHaveAttribute('data-scroll-locked'), settle);
  });

  // On screen the heading is the slot's bare name. The name it is *announced*
  // by carries the group and meta the trigger uses, because "Cookies" repeats
  // on every date of a grouped signup and does not say what the sheet is for.
  it('is announced with the same disambiguated name as its trigger', async () => {
    openSheet();
    const dialog = await screen.findByRole('dialog', {}, settle);

    expect(dialog).toHaveAccessibleName('Sign up for Sat, May 16, Cookies, Vinland Elementary');
    expect(screen.getByRole('heading')).toHaveTextContent('Cookies');
  });

  it('closes on Escape', async () => {
    openSheet();
    const dialog = await screen.findByRole('dialog', {}, settle);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), settle);
  });

  // The sheet's Sign up isn't Radix's own trigger, so Radix had nowhere to
  // put the focus back and it fell to the page.
  it.each([
    ['Escape', () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })],
    ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['the close button', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
  ])('gives the focus back to its Sign up when closed with %s', async (_, close) => {
    openSheet();
    await waitFor(() => expect(screen.getByLabelText('Your name')).toHaveFocus(), settle);
    close();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), settle);
    await waitFor(
      () => expect(screen.getByRole('button', { name: /^Sign up for / })).toHaveFocus(),
      settle,
    );
  });

  it('opens with the caret in the first field, not on the close button', async () => {
    openSheet();
    await waitFor(() => expect(screen.getByLabelText('Your name')).toHaveFocus(), settle);
  });

  // The bug the scoped refs fixed: a document-wide `input[name="email"]` query
  // focused whichever such input came first in the DOM, not this sheet's.
  it('skips to the email field when a previous commit left a name behind', async () => {
    window.localStorage.setItem(
      'opensignup:lastCommit',
      JSON.stringify({ name: 'Jordan Fields', email: 'jordan@example.test' }),
    );
    openSheet();

    await waitFor(() => expect(screen.getByLabelText('Email')).toHaveFocus(), settle);
    expect(screen.getByLabelText('Your name')).toHaveValue('Jordan Fields');
    expect(screen.getByLabelText('Email')).toHaveValue('jordan@example.test');
  });

  // Backdrop tap, Escape and the close X all route through one `onClose`, so
  // this guard is the only thing standing between a mid-POST dismissal and a
  // participant who cannot tell whether they got the spot.
  it('refuses to close while the commit is in flight, then closes once it lands', async () => {
    let release!: (value: unknown) => void;
    const inFlight = new Promise((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn(() => inFlight as Promise<Response>);
    vi.stubGlobal('fetch', fetchMock);

    openSheet();
    await screen.findByLabelText('Your name', {}, settle);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jordan Fields' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jordan@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce(), settle);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Signing up…' })).toBeDisabled(),
      settle,
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    release({
      ok: true,
      json: async () => ({
        data: { commitment: { id: 'com_1' }, editUrl: 'https://example.test/s/example/c/com_1' },
      }),
    });

    await screen.findByRole('heading', { name: "You're in." }, settle);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), settle);

    vi.unstubAllGlobals();
  });

  // With one place open, 1 is the only quantity the server accepts, so a Spots
  // field could only be left alone or turned into an error.
  it('asks for a quantity only when more than one place is open', async () => {
    openSheet({ spotsLeft: 1 });
    await screen.findByLabelText('Your name', {}, settle);
    expect(screen.queryByLabelText('Spots')).not.toBeInTheDocument();
    cleanup();

    openSheet({ spotsLeft: 3 });
    expect(await screen.findByLabelText('Spots', {}, settle)).toHaveValue(1);
    cleanup();

    openSheet({ spotsLeft: null });
    expect(await screen.findByLabelText('Spots', {}, settle)).toHaveValue(1);
  });

  it('caps the spots at what is left, and at the shared maximum on an unlimited slot', async () => {
    openSheet({ spotsLeft: 3, capacity: 5 });
    expect(await screen.findByLabelText('Spots', {}, settle)).toHaveAttribute('max', '3');
    cleanup();

    // An unlimited slot has no spots left to cap at, so the shared QUANTITY_MAX
    // is the cap — the server enforces the same number (commitments.ts).
    openSheet({ spotsLeft: null, capacity: null });
    expect(await screen.findByLabelText('Spots', {}, settle)).toHaveAttribute(
      'max',
      String(QUANTITY_MAX),
    );
  });

  // The row's own count is behind the sheet and hidden from assistive tech
  // while it is open, so the header says how many are left. It sits beside the
  // heading, not in it, and describes both the dialog and the Spots field.
  it('says how many spots are left in the header, and describes the sheet with it', async () => {
    openSheet({ spotsLeft: 3, capacity: 5 });
    const spots = await screen.findByLabelText('Spots', {}, settle);
    const dialog = screen.getByRole('dialog');
    expect(screen.getByText('3 of 5 spots left')).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName('Sign up for Sat, May 16, Cookies, Vinland Elementary');
    expect(dialog).toHaveAccessibleDescription('3 of 5 spots left');
    expect(screen.getByRole('heading')).not.toHaveTextContent('spots left');
    expect(spots).toHaveAccessibleDescription('3 of 5 spots left');
  });

  // With one spot left there is no Spots field to describe, so the dialog's
  // own description is the only place a screen reader hears it.
  it('says it on a slot down to its last spot, where there is no Spots field', async () => {
    openSheet({ spotsLeft: 1, capacity: 3 });
    await screen.findByLabelText('Your name', {}, settle);
    expect(screen.queryByLabelText('Spots')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('1 of 3 spots left');
  });

  it('says nothing about spots left on an unlimited slot', async () => {
    openSheet({ spotsLeft: null, capacity: null });
    const spots = await screen.findByLabelText('Spots', {}, settle);
    expect(screen.queryByText(/spots left/)).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).not.toHaveAccessibleDescription();
    expect(spots).not.toHaveAccessibleDescription();
  });

  it('does not send an ask for more spots than are left', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      openSheet({ spotsLeft: 3 });
      await screen.findByLabelText('Spots', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), {
        target: { value: 'Jordan Fields' },
      });
      fireEvent.change(screen.getByLabelText('Email'), {
        target: { value: 'jordan@example.test' },
      });
      fireEvent.change(screen.getByLabelText('Spots'), { target: { value: '4' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

      expect(screen.getByLabelText('Spots')).toBeInvalid();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // The organizer deleted the slot or the whole signup after this page loaded.
  it('says a removed slot or signup is no longer available, not "not found"', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      json: async () => ({ error: { code: 'not_found', message: 'signup not found' } }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    // jsdom leaves scrollIntoView out, and the dialog calls it on the alert.
    Element.prototype.scrollIntoView = vi.fn();
    try {
      openSheet();
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jordan Fields' } });
      fireEvent.change(screen.getByLabelText('Email'), {
        target: { value: 'jordan@example.test' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent('Sorry, this is no longer available.');
      expect(alert).toHaveTextContent('Reload the page to see what has changed.');
      expect(alert).not.toHaveTextContent('signup not found');
      // The ref reaches the alert itself, so a short sheet scrolls to it.
      await waitFor(() =>
        expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(alert),
      );
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    }
  });

  // The signup's closing time passed, or the organizer closed it, after this
  // page loaded.
  it('says sign-ups have closed in plain words, not the server text', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({ error: { code: 'closed', message: 'signup has closed' } }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    // jsdom leaves scrollIntoView out, and the dialog calls it on the alert.
    Element.prototype.scrollIntoView = vi.fn();
    try {
      openSheet();
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jordan Fields' } });
      fireEvent.change(screen.getByLabelText('Email'), {
        target: { value: 'jordan@example.test' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent('No one new can sign up for this slot now.');
      expect(alert).toHaveTextContent("Reload the page to see what's still open.");
      expect(alert).not.toHaveTextContent('signup has closed');
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    }
  });

  // The same email signed up for this slot before, on another device or with
  // other details.
  it('says they are already signed up, without a link to that sign-up', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({
        error: {
          code: 'conflict',
          message: 'you already committed to this slot',
          suggestion: 'edit or cancel your existing commitment',
          details: { commitmentId: 'com_existing' },
        },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    // jsdom leaves scrollIntoView out, and the dialog calls it on the alert.
    Element.prototype.scrollIntoView = vi.fn();
    try {
      openSheet();
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jordan Fields' } });
      fireEvent.change(screen.getByLabelText('Email'), {
        target: { value: 'jordan@example.test' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent("You're already signed up for this slot.");
      expect(alert).toHaveTextContent(
        'Use the link in your confirmation email to change or cancel.',
      );
      expect(alert).not.toHaveTextContent('you already committed');
      expect(within(alert).queryByRole('link')).toBeNull();
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    }
  });

  // A busy shared network, or the same address trying again and again.
  it('says how long to wait in minutes when rate limited, not seconds', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 429,
      json: async () => ({
        error: {
          code: 'rate_limited',
          message: 'too many requests',
          suggestion: 'wait 3412s and retry',
          details: { retryAfterSeconds: 3412, bucket: 'commit.email' },
        },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    // jsdom leaves scrollIntoView out, and the dialog calls it on the alert.
    Element.prototype.scrollIntoView = vi.fn();
    try {
      openSheet();
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jordan Fields' } });
      fireEvent.change(screen.getByLabelText('Email'), {
        target: { value: 'jordan@example.test' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent('Too many tries just now.');
      expect(alert).toHaveTextContent('Try again in about 57 minutes.');
      expect(alert).not.toHaveTextContent('too many requests');
      expect(alert).not.toHaveTextContent('3412');
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    }
  });

  // The server's `message` and `suggestion` are English for API callers. The
  // sheet words every refusal itself, by code and reason, and never shows them.
  describe('a refusal', () => {
    const SERVER_WORDS = 'SERVER-ONLY-ENGLISH';
    const failed = ["Something went wrong, so you're not signed up yet.", 'Try again.'];
    const unreadable = ['Something went wrong.', 'Press Confirm again.'];

    beforeEach(() => {
      // jsdom leaves scrollIntoView out, and the dialog calls it on the alert.
      Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    });

    async function confirmAnswered(json: () => Promise<unknown>) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok: false, status: 400, json })),
      );
      openSheet();
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jordan Fields' } });
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jordan@example' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).not.toHaveTextContent(SERVER_WORDS);
      return alert;
    }

    it.each([
      [
        'email_invalid',
        { code: 'invalid_input', field: 'email', details: { reason: 'email_invalid' } },
        ["That email address doesn't look right.", 'Check it and try again.'],
      ],
      [
        'name_too_long',
        { code: 'invalid_input', field: 'name', details: { reason: 'name_too_long' } },
        ['Enter your name, up to 100 characters.'],
      ],
      [
        'a reason it does not know',
        { code: 'invalid_input', field: 'phone', details: { reason: 'phone_invalid' } },
        ['Check what you entered and try again.'],
      ],
      ['an internal error', { code: 'internal' }, failed],
      ['a code it does not know', { code: 'teapot' }, failed],
      // Every error the API sends has a code: one without may not be the API's.
      ['an error with no code', {}, unreadable],
    ])('words %s itself', async (_, error, words) => {
      const alert = await confirmAnswered(async () => ({
        error: { ...error, message: SERVER_WORDS, suggestion: SERVER_WORDS },
      }));
      for (const line of words) expect(alert).toHaveTextContent(line);
    });

    // An error page from a proxy, say, rather than the API's JSON. Not a
    // network error: the server answered. A proxy can answer after the server
    // made the sign-up, so the sheet can't say whether it happened.
    it.each([
      [
        'is not JSON',
        async () => {
          throw new SyntaxError('Unexpected token <');
        },
      ],
      ['is JSON without an error', async () => ({})],
      ['is JSON whose error is not the API’s', async () => ({ error: 'Bad Gateway' })],
    ])(
      'says only that it went wrong, and to confirm again, when the answer %s',
      async (_, json) => {
        const alert = await confirmAnswered(json);
        for (const line of unreadable) expect(alert).toHaveTextContent(line);
        expect(alert).not.toHaveTextContent('signed up');
        expect(alert).not.toHaveTextContent("Couldn't reach the server.");
        await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled());
      },
    );
  });

  it('commits one place when it does not ask', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: { commitment: { id: 'com_1' }, editUrl: 'https://example.test/s/example/c/com_1' },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    openSheet({ spotsLeft: 1 });
    await screen.findByLabelText('Your name', {}, settle);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jordan Fields' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jordan@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await screen.findByRole('heading', { name: "You're in." }, settle);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ quantity: 1 });

    vi.unstubAllGlobals();
  });

  it('requires the email unless the signup makes it optional', async () => {
    openSheet();
    expect(await screen.findByLabelText('Email', {}, settle)).toBeRequired();
    expect(screen.queryByText(/We'll email you your link/)).not.toBeInTheDocument();
    cleanup();

    openSheet({ requireEmail: false });
    const email = await screen.findByLabelText('Email (optional)', {}, settle);
    expect(email).not.toBeRequired();
    // The label already says it is optional; the help says what it is for.
    expect(email).toHaveAccessibleDescription(
      "We'll email you your link to change or cancel. Without an email, save the link we show you after you sign up.",
    );
  });

  it('promises a reminder only where the slot will get one', async () => {
    openSheet({ requireEmail: false, sendsReminder: true });
    expect(
      await screen.findByLabelText('Email (optional)', {}, settle),
    ).toHaveAccessibleDescription(
      "We'll email you your link to change or cancel, and a reminder before your slot. Without an email, save the link we show you after you sign up.",
    );
  });

  it('still suggests a fix for a mistyped email when it is optional', async () => {
    openSheet({ requireEmail: false });
    const email = await screen.findByLabelText('Email (optional)', {}, settle);
    fireEvent.change(email, { target: { value: 'pat@gmial.com' } });
    fireEvent.click(await screen.findByRole('button', { name: 'pat@gmail.com' }, settle));
    expect(email).toHaveValue('pat@gmail.com');
  });

  // The hint used to render inside the box's label, so while it showed the
  // box was named "Email Did you mean …?" and a voice command for "Email"
  // found nothing.
  it('keeps the Email box named "Email" while it suggests a fix, and describes it with the hint', async () => {
    openSheet();
    const email = await screen.findByLabelText('Email', {}, settle);
    fireEvent.change(email, { target: { value: 'pat@gmial.com' } });
    const suggestion = await screen.findByRole('button', { name: 'pat@gmail.com' }, settle);
    expect(screen.getByLabelText('Email')).toBe(email);
    expect(email).toHaveAccessibleName('Email');
    // The name computation pads the button with spaces, hence ` ?`.
    expect(email).toHaveAccessibleDescription(/^Did you mean pat@gmail\.com ?\?$/);
    expect(suggestion.closest('label')).toBeNull();
    // Announced as it appears, for someone who has already left the box.
    expect(suggestion.closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('describes an optional Email box with both its help and the hint', async () => {
    openSheet({ requireEmail: false });
    const email = await screen.findByLabelText('Email (optional)', {}, settle);
    fireEvent.change(email, { target: { value: 'pat@gmial.com' } });
    await screen.findByRole('button', { name: 'pat@gmail.com' }, settle);
    expect(email).toHaveAccessibleName('Email (optional)');
    expect(email).toHaveAccessibleDescription(
      /^Did you mean pat@gmail\.com ?\? We'll email you your link to change or cancel\./,
    );
  });

  it('checks an email against the domains of the signup language', async () => {
    const strict = {
      onError: (error: Error) => {
        throw error;
      },
    };
    const fields = getTranslator('sv', 'participant.fields', strict);
    openSheet({
      wrapper: function SwedishMessages({ children }: { children: ReactNode }) {
        return (
          <ClientMessages locale="sv" messages={messagesFor('sv', COMMIT_DIALOG_NAMESPACES)}>
            {children}
          </ClientMessages>
        );
      },
      trigger: getTranslator(
        'sv',
        'participant.dialog',
        strict,
      )('signUpFor', {
        slot: 'Sat, May 16, Cookies, Vinland Elementary',
      }),
    });
    const email = await screen.findByLabelText(fields('email'), {}, settle);
    fireEvent.change(email, { target: { value: 'pat@hotmial.se' } });
    expect(await screen.findByRole('button', { name: 'pat@hotmail.se' }, settle)).toBeVisible();
  });

  it('knows no Swedish domains on an English signup', async () => {
    openSheet();
    const email = await screen.findByLabelText('Email', {}, settle);
    // The hint is worked out as the address changes, so it would show at once.
    fireEvent.change(email, { target: { value: 'pat@hotmial.se' } });
    expect(screen.queryByRole('button', { name: 'pat@hotmail.se' })).toBeNull();
  });

  describe('where the email is optional', () => {
    const editUrl = 'https://example.test/s/example/c/com_1';

    async function signUpWithEmail(
      email: string,
      opts: {
        slotAt?: string | null;
        slotHasTime?: boolean;
        slotEndAt?: string | null;
        slotTitle?: string;
        /** The site's rule holds the sign-up, so it isn't final yet. */
        held?: boolean;
      } = {},
    ) {
      const { held = false, ...sheet } = opts;
      const fetchMock = vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: { commitment: { id: 'com_1' }, editUrl, ...(held ? { held } : {}) },
        }),
      }));
      vi.stubGlobal('fetch', fetchMock);
      openSheet({ requireEmail: false, ...sheet });
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jordan Fields' } });
      fireEvent.change(screen.getByLabelText('Email (optional)'), { target: { value: email } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await screen.findByRole(
        'heading',
        { name: held ? "We're holding your spot" : "You're in." },
        settle,
      );
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      return JSON.parse(String(init.body)) as Record<string, unknown>;
    }

    // jsdom has no clipboard.
    function stubClipboard(writeText: (text: string) => Promise<void>) {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    }

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      delete (navigator as { clipboard?: unknown }).clipboard;
    });

    it('sends no email when the box is blank, and says the link will not be emailed', async () => {
      const body = await signUpWithEmail('  ');
      expect(body).not.toHaveProperty('email');
      expect(
        screen.getByText(
          "Save this link now: we won't email it, and only this browser remembers it.",
        ),
      ).toBeInTheDocument();
      // Wraps only at <wbr> points, not mid-word, and still reads as the URL.
      // Found by href: jsdom's name computation pads each <wbr> with a space.
      const link = screen.getAllByRole('link').find((a) => a.getAttribute('href') === editUrl);
      expect(link?.textContent).toBe(editUrl);
      expect(link).toHaveClass('break-words');
      expect(link).not.toHaveClass('break-all');
      expect(link!.querySelectorAll('wbr')).toHaveLength(urlBreakSegments(editUrl).length - 1);
      // No slot date, so no calendar button to mention.
      expect(screen.queryByText(/Add to calendar/)).not.toBeInTheDocument();
    });

    // No email goes out until the site makes a held sign-up final, so the
    // sheet can't say one did, and copying the link is how to keep it.
    it.each(['', 'jordan@example.test'])(
      'says a held spot isn’t final yet, and to keep the link (email "%s")',
      async (email) => {
        const writeText = vi.fn(async () => {});
        stubClipboard(writeText);
        await signUpWithEmail(email, { held: true, slotAt: '2030-04-06T12:00:00.000Z' });
        expect(
          screen.getByText("It isn't final yet. Keep your link to check on it or cancel."),
        ).toBeInTheDocument();
        expect(screen.queryByText("You're in.")).not.toBeInTheDocument();
        expect(screen.queryByText(/We've saved your spot|emailed/)).not.toBeInTheDocument();
        expect(
          screen.getAllByRole('link').find((a) => a.getAttribute('href') === editUrl),
        ).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Save your link' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
        await waitFor(() => expect(writeText).toHaveBeenCalledWith(editUrl), settle);
      },
    );

    // A site with a page of its own for a held sign-up (src/site/held-next.ts)
    // answers with its path. The person goes on there, so there's no screen to
    // read here first.
    describe('on a site that has a page of its own for a held sign-up', () => {
      const next = '/s/example/waiver/com_1?token=tok';
      const assign = vi.fn();

      beforeEach(() => {
        assign.mockReset();
        vi.stubGlobal('location', { href: 'https://example.test/s/example', assign });
      });

      async function confirm(data: Record<string, unknown>, links: Record<string, unknown>) {
        vi.stubGlobal(
          'fetch',
          vi.fn(async () => ({
            ok: true,
            json: async () => ({
              data: { commitment: { id: 'com_1' }, editUrl, ...data },
              _links: { edit: { href: editUrl, method: 'GET' }, ...links },
            }),
          })),
        );
        openSheet({ requireEmail: false });
        fireEvent.change(await screen.findByLabelText('Your name', {}, settle), {
          target: { value: 'Jordan Fields' },
        });
        fireEvent.change(screen.getByLabelText('Email (optional)'), {
          target: { value: 'jordan@example.test' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      }

      it('goes there, busy until the page changes, with no success view', async () => {
        await confirm({ held: true }, { next: { href: next, method: 'GET' } });
        await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(next), settle);
        // Whatever the sheet still had to do is done by now.
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

        expect(screen.getByRole('button', { name: 'Signing up…' })).toBeDisabled();
        expect(screen.queryByText("We're holding your spot")).not.toBeInTheDocument();
        // Nor can it be closed on the way out.
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        // The next sheet on this signup still fills in who they are.
        expect(JSON.parse(window.localStorage.getItem(PREFILL_KEY)!)).toEqual({
          name: 'Jordan Fields',
          email: 'jordan@example.test',
        });
      });

      it("still says You're in. to someone whose sign-up is final", async () => {
        await confirm({}, {});
        expect(await screen.findByRole('heading', { name: "You're in." }, settle)).toBeVisible();
        expect(assign).not.toHaveBeenCalled();
      });

      it('says the spot is held when the answer names no page', async () => {
        await confirm({ held: true }, {});
        expect(
          await screen.findByRole('heading', { name: "We're holding your spot" }, settle),
        ).toBeVisible();
        expect(assign).not.toHaveBeenCalled();
      });
    });

    it('says Add to calendar saves the link when that button is there', async () => {
      await signUpWithEmail('', { slotAt: '2030-04-06T12:00:00.000Z' });
      expect(screen.getByText(/Add to calendar saves the link too\./)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add to calendar' })).toBeInTheDocument();
    });

    // The link is how they change or cancel, so nothing offers to post it.
    it('offers Copy link, not Save your link, and says when it copied', async () => {
      const writeText = vi.fn(async () => {});
      stubClipboard(writeText);
      await signUpWithEmail('', { slotAt: '2030-04-06T12:00:00.000Z' });
      expect(screen.queryByRole('button', { name: 'Save your link' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add to calendar' })).toBeInTheDocument();
      const status = screen.getByRole('status');
      expect(status).toBeEmptyDOMElement();

      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
      await waitFor(() => expect(status).toHaveTextContent('Link copied.'), settle);
      expect(writeText).toHaveBeenCalledWith(editUrl);
      // Said on the button that did it, not on a line under Add to calendar.
      // The status stays for screen readers but is hidden on screen.
      expect(screen.getByRole('button', { name: 'Link copied' })).toBeInTheDocument();
      expect(status).toHaveClass('sr-only');
    });

    // For use under fake timers, where waitFor can't wait: act lets the
    // clipboard's promise, and the state it sets, land before it returns.
    const press = (name: string) =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name }));
      });

    // The two buttons used to keep a timer each and clear neither, so a second
    // copy 1.2 s after the first went back to the button's own name 0.8 s
    // later. Save your link copies only where there's no share sheet, as here.
    it.each([
      ['Copy link', ''],
      ['Save your link', 'jordan@example.test'],
    ])('keeps %s on Link copied for 2 seconds after a second copy', async (button, email) => {
      stubClipboard(vi.fn(async () => {}));
      await signUpWithEmail(email);
      vi.useFakeTimers();

      await press(button);
      expect(screen.getByRole('button', { name: 'Link copied' })).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1200));
      await press('Link copied');

      // Well past the first copy's 2 seconds, not yet the second's.
      act(() => vi.advanceTimersByTime(1999));
      expect(screen.getByRole('button', { name: 'Link copied' })).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByRole('button', { name: button })).toBeInTheDocument();
    });

    // The hook still says copied for 2 seconds after the first press, so it's
    // the failure that has to win while it lasts, and the next copy that
    // clears the failure.
    it('lets a failed copy replace Link copied, and a later copy replace the failure', async () => {
      const writeText = vi
        .fn<(text: string) => Promise<void>>()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('not allowed'))
        .mockResolvedValueOnce(undefined);
      stubClipboard(writeText);
      await signUpWithEmail('');
      const status = screen.getByRole('status');

      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
      await waitFor(() => expect(status).toHaveTextContent('Link copied.'), settle);

      fireEvent.click(screen.getByRole('button', { name: 'Link copied' }));
      await waitFor(
        () =>
          expect(status).toHaveTextContent(
            "Couldn't copy it. Select the link above and copy it yourself.",
          ),
        settle,
      );
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      expect(status).not.toHaveClass('sr-only');

      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
      await waitFor(() => expect(status).toHaveTextContent('Link copied.'), settle);
      expect(screen.getByRole('button', { name: 'Link copied' })).toBeInTheDocument();
      expect(status).toHaveClass('sr-only');
    });

    // The sheet stays mounted after Done, so Link copied used to be waiting on
    // the next sign-up's panel when that came within 2 seconds.
    it('starts the next sign-up on Copy link, not Link copied', async () => {
      stubClipboard(vi.fn(async () => {}));
      await signUpWithEmail('');
      // Fake timers for the copy alone: its 2 seconds then never run out by
      // themselves, so only closing the sheet can clear Link copied.
      vi.useFakeTimers();
      await press('Copy link');
      vi.useRealTimers();
      expect(screen.getByRole('button', { name: 'Link copied' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), settle);
      fireEvent.click(screen.getByRole('button', { name: /^Sign up for / }));
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jordan Fields' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await screen.findByRole('heading', { name: "You're in." }, settle);

      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('says to copy the link by hand when the browser will not', async () => {
      const writeText = vi.fn(async () => {
        throw new Error('not allowed');
      });
      stubClipboard(writeText);
      await signUpWithEmail('');
      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
      await waitFor(
        () =>
          expect(screen.getByRole('status')).toHaveTextContent(
            "Couldn't copy it. Select the link above and copy it yourself.",
          ),
        settle,
      );
      // This one says what to do next, so it shows on screen.
      expect(screen.getByRole('status')).not.toHaveClass('sr-only');
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    });

    it('reads as usual when they give an email after all', async () => {
      const body = await signUpWithEmail('jordan@example.test');
      expect(body).toMatchObject({ email: 'jordan@example.test' });
      expect(
        screen.getByText('jordan@example.test', { selector: 'strong' }).closest('p'),
      ).toHaveTextContent(
        /and emailed this link to jordan@example\.test\. Bookmark it to edit or cancel later:$/,
      );
      expect(screen.queryByText(/we won't email it/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save your link' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Copy link' })).not.toBeInTheDocument();
    });

    // The link changes or cancels their spot, so the share sheet is for keeping
    // it, and the text it fills in says to keep it private.
    it('fills the share sheet with their link as theirs to keep', async () => {
      await signUpWithEmail('jordan@example.test');
      expect(await shared('Save your link')).toEqual({
        title: 'Snack duty',
        text: 'My spot for Sat, May 16 · Cookies · Vinland Elementary. This link changes or cancels it, so keep it private.',
        url: editUrl,
      });
    });

    it('writes their link into the calendar file, saying what it is for', async () => {
      await signUpWithEmail('', { slotAt: '2030-04-06T12:00:00.000Z' });
      expect(await calendarDescription('Add to calendar')).toBe(`Edit or cancel: ${editUrl}`);
    });

    it('calls the calendar event by the signup and the slot', async () => {
      await signUpWithEmail('', { slotAt: '2030-04-06T12:00:00.000Z' });
      expect((await savedCalendarFile('Add to calendar')).summary).toBe('Snack duty — Cookies');
    });

    it('ends a timed slot’s calendar event an hour after it starts', async () => {
      await signUpWithEmail('', { slotAt: '2030-04-06T09:00:00.000Z', slotHasTime: true });
      const file = await savedCalendarFile('Add to calendar');
      expect([file.start, file.end]).toEqual(['20300406T090000', '20300406T100000']);
    });

    it('ends the calendar event when the slot ends, the next morning for a night shift', async () => {
      await signUpWithEmail('', {
        slotAt: '2030-04-06T22:00:00.000Z',
        slotHasTime: true,
        slotEndAt: '2030-04-07T02:00:00.000Z',
      });
      const file = await savedCalendarFile('Add to calendar');
      expect([file.start, file.end]).toEqual(['20300406T220000', '20300407T020000']);
    });

    it('names the calendar file after the signup and the slot, in the slot’s own letters', async () => {
      await signUpWithEmail('', { slotAt: '2030-04-06T12:00:00.000Z', slotTitle: 'Räksmörgås' });
      expect((await savedCalendarFile('Add to calendar')).name).toBe('example-Räksmörgås.ics');
    });

    // Someone who chose to leave it out once should not send it by accident.
    it('fills in a remembered name but not a remembered email', async () => {
      window.localStorage.setItem(
        'opensignup:lastCommit',
        JSON.stringify({ name: 'Jordan Fields', email: 'jordan@example.test' }),
      );
      openSheet({ requireEmail: false });
      expect(await screen.findByLabelText('Your name', {}, settle)).toHaveValue('Jordan Fields');
      expect(screen.getByLabelText('Email (optional)')).toHaveValue('');
    });

    it('keeps the remembered email after a sign-up without one', async () => {
      window.localStorage.setItem(
        'opensignup:lastCommit',
        JSON.stringify({ name: 'Jordan', email: 'jordan@example.test' }),
      );
      await signUpWithEmail('');
      expect(JSON.parse(window.localStorage.getItem('opensignup:lastCommit') ?? 'null')).toEqual({
        name: 'Jordan Fields',
        email: 'jordan@example.test',
      });
    });

    // The organizer made it required again after the page rendered.
    it('makes the box required when the server refuses a blank email', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ok: false,
          status: 400,
          json: async () => ({
            error: {
              code: 'invalid_input',
              message: 'Email is required for this signup.',
              field: 'email',
              suggestion: 'Add your email and try again.',
              details: { reason: 'email_required' },
            },
          }),
        })),
      );
      // jsdom leaves scrollIntoView out, and the dialog calls it on the alert.
      Element.prototype.scrollIntoView = vi.fn();
      try {
        openSheet({ requireEmail: false });
        await screen.findByLabelText('Your name', {}, settle);
        fireEvent.change(screen.getByLabelText('Your name'), {
          target: { value: 'Jordan Fields' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

        const alert = await screen.findByRole('alert', {}, settle);
        expect(alert).toHaveTextContent('This signup now needs an email address.');
        expect(alert).toHaveTextContent('Add yours and try again.');
        expect(alert).not.toHaveTextContent('Email is required');
        const email = screen.getByLabelText('Email');
        expect(email).toBeRequired();
        expect(email).not.toHaveAccessibleDescription();
        expect(screen.queryByLabelText('Email (optional)')).not.toBeInTheDocument();
        expect(screen.queryByText(/We'll email you your link/)).not.toBeInTheDocument();
      } finally {
        delete (Element.prototype as Partial<Element>).scrollIntoView;
      }
    });
  });

  // The service's own text for this is developer shorthand; the participant
  // gets a sentence built from the numbers in `details` instead.
  it('explains a capacity error in plain words instead of the server text', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({
        error: {
          code: 'capacity_full',
          message: 'only 1 left, you asked for 2',
          suggestion: 'lower the quantity to 1 or fewer',
          details: { remaining: 1, requested: 2, capacity: 3, alternatives: [] },
        },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    // jsdom does no layout and leaves scrollIntoView out, and the dialog calls
    // it to bring the alert on screen.
    Element.prototype.scrollIntoView = vi.fn();

    try {
      // The page rendered with 3 of 4 left; since then someone took 2 and the
      // organizer lowered the capacity to 3.
      openSheet({ spotsLeft: 3, capacity: 4 });
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat Example' } });
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'pat@example.com' } });
      fireEvent.change(screen.getByLabelText('Spots'), { target: { value: '2' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent('Only 1 spot is left, and you asked for 2.');
      expect(alert).toHaveTextContent('Ask for 1 instead.');
      expect(alert).not.toHaveTextContent('lower the quantity');

      // The header and the cap take the server's numbers, capacity included,
      // so they agree with the error instead of still saying 3 of 4.
      expect(screen.getByText('1 of 3 spots left')).toBeInTheDocument();
      expect(screen.getByLabelText('Spots')).toHaveAttribute('max', '1');

      // They last until the sheet closes; reopened, it shows the page's
      // numbers again rather than an old error's.
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), settle);
      fireEvent.click(screen.getByRole('button', { name: /^Sign up for / }));
      expect(await screen.findByText('3 of 4 spots left', {}, settle)).toBeInTheDocument();
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    }
  });

  // A person's limit on spots says nothing about the slot, so its
  // `details.remaining` (the spots the person has left) must not become the
  // slot's spots left, as a capacity error's does.
  it('words a refusal for the limit on one person’s spots and leaves the slot’s count alone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 409,
        json: async () => ({
          error: {
            code: 'conflict',
            message: 'one person can take up to 2 spots on this signup',
            suggestion: 'cancel or lower one of your other sign-ups first',
            details: { reason: 'spots_per_participant', limit: 2, remaining: 0 },
          },
        }),
      })),
    );
    Element.prototype.scrollIntoView = vi.fn();

    try {
      openSheet({ spotsLeft: 3, capacity: 4 });
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat Example' } });
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'pat@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent("You've reached the limit of 2 spots per person.");
      expect(alert).not.toHaveTextContent("You're already signed up for this slot.");
      expect(alert).not.toHaveTextContent('one person can take up to 2 spots');
      expect(within(alert).queryByRole('link', { name: 'See alternatives' })).toBeNull();
      expect(screen.getByText('3 of 4 spots left')).toBeInTheDocument();
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    }
  });

  // The link and "Pick another slot." answer one question, `offersAlternatives`
  // (#806). The dialog used to ask it for itself, as `remaining === 0`, so a
  // `remaining` below 0 got the words and no link.
  it('offers See alternatives with "Pick another slot." when remaining is below 0', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 409,
        json: async () => ({
          error: {
            code: 'capacity_full',
            message: 'slot is full',
            details: {
              remaining: -1,
              requested: 1,
              capacity: 2,
              alternatives: [{ id: 'slot_2', ref: 'slot_2', slotAt: null }],
            },
          },
        }),
      })),
    );
    Element.prototype.scrollIntoView = vi.fn();

    try {
      openSheet();
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat Example' } });
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'pat@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent('Sorry, this slot just filled up.');
      expect(alert).toHaveTextContent('Pick another slot.');
      expect(within(alert).getByRole('link', { name: 'See alternatives' })).toHaveAttribute(
        'href',
        '/s/example',
      );
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    }
  });

  // A phone that loses its connection after the POST got through says it
  // couldn't reach the server for a sign-up the server did make. Pressing Confirm again
  // must be recognisably the same sign-up, so the server hands that one back
  // rather than booking a second place (#387).
  describe('the idempotency key', () => {
    const success = {
      ok: true,
      json: async () => ({
        data: { commitment: { id: 'com_1' }, editUrl: 'https://example.test/s/example/c/com_1' },
      }),
    };

    beforeEach(() => {
      // jsdom leaves scrollIntoView out, and the dialog calls it on the alert.
      Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    });

    function sentBodies(fetchMock: ReturnType<typeof vi.fn>) {
      return fetchMock.mock.calls.map(
        ([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>,
      );
    }

    async function fillAndConfirm(details: { notes?: string } = {}) {
      await screen.findByLabelText('Your name', {}, settle);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam Example' } });
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'sam@example.test' } });
      if (details.notes !== undefined) {
        fireEvent.change(screen.getByLabelText('Notes (optional)'), {
          target: { value: details.notes },
        });
      }
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    }

    async function seeNetworkError() {
      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent("Couldn't reach the server.");
      expect(alert).toHaveTextContent('Check your connection and try again.');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled());
    }

    it('sends an unguessable, URL-safe key with the sign-up', async () => {
      const fetchMock = vi.fn(async () => success);
      vi.stubGlobal('fetch', fetchMock);

      openSheet();
      await fillAndConfirm();
      await screen.findByRole('heading', { name: "You're in." }, settle);

      const [body] = sentBodies(fetchMock);
      // What CommitmentCreateInputSchema accepts: 16 to 128 of [A-Za-z0-9_-].
      expect(body?.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    });

    it('sends the same key when Confirm is pressed again after a network error', async () => {
      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(success);
      vi.stubGlobal('fetch', fetchMock);

      openSheet();
      await fillAndConfirm();
      await seeNetworkError();
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await screen.findByRole('heading', { name: "You're in." }, settle);

      const [first, second] = sentBodies(fetchMock);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(first?.idempotencyKey).toEqual(expect.any(String));
      // The same sign-up, key and all.
      expect(second).toEqual(first);
    });

    // "Press Confirm again", the sheet says, after an answer it can't read.
    it('sends the same key when Confirm is pressed again after an answer it can’t read', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError('Unexpected token <');
          },
        })
        .mockResolvedValueOnce(success);
      vi.stubGlobal('fetch', fetchMock);

      openSheet();
      await fillAndConfirm();
      expect(await screen.findByRole('alert', {}, settle)).toHaveTextContent(
        'Press Confirm again.',
      );
      await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await screen.findByRole('heading', { name: "You're in." }, settle);

      const [first, second] = sentBodies(fetchMock);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(first?.idempotencyKey).toEqual(expect.any(String));
      expect(second).toEqual(first);
    });

    it('sends a new key when the details change before Confirm is pressed again', async () => {
      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(success);
      vi.stubGlobal('fetch', fetchMock);

      openSheet();
      await fillAndConfirm();
      await seeNetworkError();
      fireEvent.change(screen.getByLabelText('Notes (optional)'), {
        target: { value: 'Bringing a ladder' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await screen.findByRole('heading', { name: "You're in." }, settle);

      const [first, second] = sentBodies(fetchMock);
      expect(second).toMatchObject({ notes: 'Bringing a ladder' });
      expect(second?.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
      expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
    });

    // The row still says Sign up after an error, so opening the sheet again
    // is another way of trying again.
    it('keeps the key when the sheet is closed after a network error and opened again', async () => {
      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(success);
      vi.stubGlobal('fetch', fetchMock);

      openSheet();
      await fillAndConfirm();
      await seeNetworkError();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), settle);

      fireEvent.click(screen.getByRole('button', { name: /^Sign up for / }));
      await fillAndConfirm();
      await screen.findByRole('heading', { name: "You're in." }, settle);

      const [first, second] = sentBodies(fetchMock);
      expect(first?.idempotencyKey).toEqual(expect.any(String));
      expect(second).toEqual(first);
    });

    it('sends a new key for the next sign-up once one has gone through', async () => {
      const fetchMock = vi.fn(async () => success);
      vi.stubGlobal('fetch', fetchMock);

      openSheet();
      await fillAndConfirm();
      await screen.findByRole('heading', { name: "You're in." }, settle);
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), settle);

      // Word for word what the first sent: only the sign-up in between tells
      // them apart.
      fireEvent.click(screen.getByRole('button', { name: /^Sign up for / }));
      await fillAndConfirm();
      await screen.findByRole('heading', { name: "You're in." }, settle);

      const [first, second] = sentBodies(fetchMock);
      const { idempotencyKey: firstKey, ...firstRest } = first ?? {};
      const { idempotencyKey: secondKey, ...secondRest } = second ?? {};
      expect(secondRest).toEqual(firstRest);
      expect(secondKey).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
      expect(secondKey).not.toBe(firstKey);
    });
  });

  // The page passes the sheet its messages in the signup's language. These
  // stand in for another language's: each reads as where it was asked for
  // ("participant.dialog.done in sv"). Every word the sheet shows,
  // or gives a screen reader, has to be one of them, or the test's own data.
  // One quiet line under Done, for someone who might run a signup of their
  // own. Whether it shows is the page's call, by the signup's language: see
  // signup-view.test.tsx.
  describe('the line under Done', () => {
    const editUrl = 'https://example.test/s/example/c/com_1';

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /** Signs up and returns the "You're in." screen. */
    async function signUp(invite: boolean) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ok: true,
          json: async () => ({ data: { commitment: { id: 'com_1' }, editUrl } }),
        })),
      );
      openSheet({ invite });
      fireEvent.change(await screen.findByLabelText('Your name', {}, settle), {
        target: { value: 'Jordan Fields' },
      });
      fireEvent.change(screen.getByLabelText('Email'), {
        target: { value: 'jordan@example.test' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      return screen.findByRole('dialog', { name: "You're in." }, settle);
    }

    it('says they could make one, as a plain link to the home page in a new tab', async () => {
      const dialog = await signUp(true);
      const link = within(dialog).getByRole('link', { name: 'Make a free signup' });
      expect(link.closest('p')).toHaveTextContent(
        'Organizing something yourself? Make a free signup',
      );
      // The ref says which link it was; a new tab keeps this screen, and the
      // private link on it, where it was.
      expect(link).toHaveAttribute('href', '/?ref=dialog_done');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener');
      // After Done, so it never comes before the participant's own next step.
      const done = within(dialog).getByRole('button', { name: 'Done' });
      expect(done.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('is left out when the page says so', async () => {
      const dialog = await signUp(false);
      expect(within(dialog).queryByText(/Organizing something yourself/)).not.toBeInTheDocument();
      // The private link is the only link on the screen.
      expect(
        within(dialog)
          .getAllByRole('link')
          .map((a) => a.getAttribute('href')),
      ).toEqual([editUrl]);
    });
  });

  describe('in the signup’s language', () => {
    const say = (key: string) => `participant.${key} in ${OTHER_LOCALE}`;
    const inOther = standInMessages(OTHER_LOCALE, COMMIT_DIALOG_NAMESPACES);
    const editUrl = 'https://example.test/s/example/c/com_1';
    // What the test gives the sheet, which it shows as given.
    const DATA = ['Cookies', 'Sat, May 16 · Vinland Elementary', editUrl];

    /** The words left in `element`, its text and the attributes people read, once those are out. */
    function untranslated(element: Element): string {
      const attributes = [element, ...element.querySelectorAll('*')].flatMap((el) =>
        ['aria-label', 'placeholder', 'title', 'alt'].map((name) => el.getAttribute(name) ?? ''),
      );
      let text = [element.textContent ?? '', ...attributes].join(' ');
      text = text.replace(new RegExp(`participant\\.[\\w.]+ in ${OTHER_LOCALE}`, 'g'), ' ');
      for (const value of DATA) text = text.split(value).join(' ');
      return text.replace(/[^\p{L}]+/gu, ' ').trim();
    }

    function openInOther(options: Parameters<typeof openSheet>[0] = {}) {
      openSheet({ ...options, wrapper: inOther, trigger: say('dialog.signUpFor') });
    }

    async function confirmWith(response: unknown) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => response),
      );
      fireEvent.change(await screen.findByLabelText(say('fields.name'), {}, settle), {
        target: { value: 'Jordan Fields' },
      });
      fireEvent.click(screen.getByRole('button', { name: say('dialog.confirm') }));
    }

    afterEach(() => {
      vi.unstubAllGlobals();
      delete (navigator as { clipboard?: unknown }).clipboard;
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });

    it('asks for the button, the heading and the form in it', async () => {
      openInOther({ spotsLeft: 3, capacity: 5, requireEmail: false, sendsReminder: true });
      const dialog = await screen.findByRole('dialog', {}, settle);
      // Behind the sheet, so hidden from assistive tech while it is open.
      const trigger = screen.getByRole('button', { name: say('dialog.signUpFor'), hidden: true });
      expect(trigger).toHaveTextContent(say('dialog.signUp'));
      expect(dialog).toHaveAccessibleName(say('dialog.signUpFor'));
      // "N of M spots left" is the row's message, not a second one.
      expect(dialog).toHaveAccessibleDescription(say('slot.leftOf'));
      expect(screen.getByRole('button', { name: say('dialog.close') })).toBeInTheDocument();
      expect(screen.getByLabelText(say('fields.name'))).toBeInTheDocument();
      const email = screen.getByLabelText(say('fields.emailOptional'));
      expect(email).toHaveAccessibleDescription(say('dialog.emailHelp'));
      expect(screen.getByLabelText(say('fields.notes'))).toHaveAttribute(
        'placeholder',
        say('dialog.notesPlaceholder'),
      );
      expect(screen.getByLabelText(say('fields.spots'))).toBeInTheDocument();
      expect(screen.getByRole('button', { name: say('dialog.cancel') })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: say('dialog.confirm') })).toBeInTheDocument();

      fireEvent.change(email, { target: { value: 'pat@gmial.com' } });
      expect(await screen.findByText(say('dialog.didYouMean'), {}, settle)).toBeInTheDocument();
      expect(untranslated(dialog)).toBe('');
      expect(untranslated(trigger)).toBe('');
    });

    it('asks for the required email’s label in it', async () => {
      openInOther();
      expect(await screen.findByLabelText(say('fields.email'), {}, settle)).toBeRequired();
    });

    it('asks for an error, its suggestion and See alternatives in it', async () => {
      Element.prototype.scrollIntoView = vi.fn();
      openInOther({ requireEmail: false });
      await confirmWith({
        ok: false,
        json: async () => ({
          error: {
            code: 'capacity_full',
            message: 'slot is full',
            details: { remaining: 0, requested: 1, alternatives: [{ id: 'slot_2' }] },
          },
        }),
      });
      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent(say('errors.capacity.filledUp'));
      expect(alert).toHaveTextContent(say('errors.capacity.pickAnother'));
      expect(within(alert).getByRole('link')).toHaveTextContent(say('dialog.seeAlternatives'));
      expect(untranslated(screen.getByRole('dialog'))).toBe('');
    });

    it('asks for a refused input, and an error it has no copy for, in it', async () => {
      Element.prototype.scrollIntoView = vi.fn();
      openInOther({ requireEmail: false });
      await confirmWith({
        ok: false,
        json: async () => ({
          error: {
            code: 'invalid_input',
            message: 'Invalid email',
            suggestion: 'Check the value of "email".',
            details: { reason: 'email_invalid' },
          },
        }),
      });
      let alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent(say('errors.email.invalid'));
      expect(alert).toHaveTextContent(say('errors.email.check'));
      expect(untranslated(screen.getByRole('dialog'))).toBe('');

      await confirmWith({
        ok: false,
        json: async () => ({ error: { code: 'internal', message: 'something went wrong' } }),
      });
      await waitFor(
        () => expect(screen.getByRole('alert')).toHaveTextContent(say('errors.failed.join')),
        settle,
      );
      alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(say('errors.failed.tryAgain'));
      expect(untranslated(screen.getByRole('dialog'))).toBe('');
    });

    it('asks for an answer it can’t read in it', async () => {
      Element.prototype.scrollIntoView = vi.fn();
      openInOther({ requireEmail: false });
      await confirmWith({
        ok: false,
        json: async () => {
          throw new SyntaxError('Unexpected token <');
        },
      });
      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent(say('dialog.unreadable.message'));
      expect(alert).toHaveTextContent(say('dialog.unreadable.suggestion'));
      expect(alert).not.toHaveTextContent(say('errors.failed.join'));
      expect(untranslated(screen.getByRole('dialog'))).toBe('');
    });

    it('asks for a sign-up that never reached the server in it', async () => {
      Element.prototype.scrollIntoView = vi.fn();
      openInOther({ requireEmail: false });
      await confirmWith({
        then: (_: unknown, reject: (reason: unknown) => void) =>
          reject(new TypeError('Failed to fetch')),
      });
      const alert = await screen.findByRole('alert', {}, settle);
      expect(alert).toHaveTextContent(say('dialog.unreachable.message'));
      expect(alert).toHaveTextContent(say('dialog.unreachable.suggestion'));
      expect(untranslated(screen.getByRole('dialog'))).toBe('');
    });

    it('asks for Signing up in it while the sign-up is on its way', async () => {
      openInOther({ requireEmail: false });
      await confirmWith(new Promise(() => {}));
      expect(
        await screen.findByRole('button', { name: say('dialog.signingUp') }, settle),
      ).toBeDisabled();
    });

    it('asks for the screen after a sign-up with an email in it', async () => {
      openInOther({ slotAt: '2030-04-06T12:00:00.000Z' });
      fireEvent.change(await screen.findByLabelText(say('fields.email'), {}, settle), {
        target: { value: 'jordan@example.test' },
      });
      await confirmWith({
        ok: true,
        json: async () => ({ data: { commitment: { id: 'com_1' }, editUrl } }),
      });
      const dialog = await screen.findByRole('dialog', { name: say('dialog.youreIn') }, settle);
      expect(screen.getByText(say('dialog.savedEmailed'))).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: say('saveSpot.addToCalendar') }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: say('saveSpot.saveYourLink') }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: say('dialog.done') })).toBeInTheDocument();
      expect(screen.getByText(say('dialog.invite'))).toBeInTheDocument();
      expect(untranslated(dialog)).toBe('');
    });

    it('asks for the calendar file’s description and the share text in it', async () => {
      openInOther({ slotAt: '2030-04-06T12:00:00.000Z' });
      fireEvent.change(await screen.findByLabelText(say('fields.email'), {}, settle), {
        target: { value: 'jordan@example.test' },
      });
      await confirmWith({
        ok: true,
        json: async () => ({ data: { commitment: { id: 'com_1' }, editUrl } }),
      });
      await screen.findByRole('dialog', { name: say('dialog.youreIn') }, settle);
      const calendar = await savedCalendarFile(say('saveSpot.addToCalendar'));
      expect(calendar.summary).toBe(say('saveSpot.calendarTitle'));
      expect(calendar.description).toBe(say('saveSpot.calendarDescription'));
      expect(await shared(say('saveSpot.saveYourLink'))).toEqual({
        title: 'Snack duty',
        text: say('saveSpot.shareText'),
        url: editUrl,
      });
    });

    it('asks for the screen after a sign-up without an email, and its copy lines, in it', async () => {
      openInOther({ requireEmail: false });
      await confirmWith({
        ok: true,
        json: async () => ({ data: { commitment: { id: 'com_1' }, editUrl } }),
      });
      const dialog = await screen.findByRole('dialog', { name: say('dialog.youreIn') }, settle);
      expect(screen.getByText(say('dialog.savedNotEmailed'))).toBeInTheDocument();
      expect(untranslated(dialog)).toBe('');

      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      fireEvent.click(screen.getByRole('button', { name: say('saveSpot.copyLink') }));
      await waitFor(
        () => expect(screen.getByRole('status')).toHaveTextContent(say('saveSpot.copied')),
        settle,
      );
      expect(screen.getByRole('button', { name: say('saveSpot.linkCopied') })).toBeInTheDocument();

      writeText.mockRejectedValue(new Error('not allowed'));
      fireEvent.click(screen.getByRole('button', { name: say('saveSpot.linkCopied') }));
      await waitFor(
        () => expect(screen.getByRole('status')).toHaveTextContent(say('saveSpot.copyFailed')),
        settle,
      );
      expect(untranslated(dialog)).toBe('');
    });
  });

  // From the real catalogs, in each language they hold: what the page gives
  // the sheet.
  describe('the calendar file and the share text, from the catalog', () => {
    const editUrl = 'https://example.test/s/example/c/com_1';
    const slotName = 'Sat, May 16 · Cookies · Vinland Elementary';

    /**
     * The words in each language's share text that say to keep the link
     * private. Whoever has the link can change or cancel the spot, so a
     * translation that drops the warning fails here, and a language with a
     * catalog fails until it names the words that carry it.
     */
    const KEEP_IT_PRIVATE: { readonly [L in CatalogLocale]?: string } = {
      en: 'so keep it private',
      sv: 'så dela inte länken med någon',
      de: 'gib den Link nicht weiter',
    };

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /** Signs up with an email in `locale`, and returns the translator of the buttons it then shows. */
    async function signUpIn(locale: CatalogLocale) {
      // A message the catalog lacks fails the test, rather than reading as a key.
      const strict = {
        onError: (error: Error) => {
          throw error;
        },
      };
      const dialog = getTranslator(locale, 'participant.dialog', strict);
      const fields = getTranslator(locale, 'participant.fields', strict);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ok: true,
          json: async () => ({ data: { commitment: { id: 'com_1' }, editUrl } }),
        })),
      );
      openSheet({
        slotAt: '2030-04-06T12:00:00.000Z',
        wrapper: function CatalogMessages({ children }: { children: ReactNode }) {
          return (
            <ClientMessages
              locale={locale}
              messages={messagesFor(locale, COMMIT_DIALOG_NAMESPACES)}
            >
              {children}
            </ClientMessages>
          );
        },
        trigger: dialog('signUpFor', { slot: 'Sat, May 16, Cookies, Vinland Elementary' }),
      });
      fireEvent.change(await screen.findByLabelText(fields('name'), {}, settle), {
        target: { value: 'Jordan Fields' },
      });
      fireEvent.change(screen.getByLabelText(fields('email')), {
        target: { value: 'jordan@example.test' },
      });
      fireEvent.click(screen.getByRole('button', { name: dialog('confirm') }));
      await screen.findByRole('dialog', { name: dialog('youreIn') }, settle);
      return getTranslator(locale, 'participant.saveSpot', strict);
    }

    it('are Swedish on a Swedish signup', async () => {
      const buttons = await signUpIn('sv');
      const calendar = await savedCalendarFile(buttons('addToCalendar'));
      // The en dash Swedish puts between two parts, where English has an em dash.
      expect(calendar.summary).toBe('Snack duty – Cookies');
      expect(calendar.description).toBe(`Ändra eller avboka: ${editUrl}`);
      expect((await shared(buttons('saveYourLink')))?.text).toBe(
        `Min anmälan till ${slotName} – med den här länken går den att ändra eller avboka, så dela inte länken med någon.`,
      );
    });

    it.each(CATALOG_LOCALES)('say to keep the link private in %s', async (locale) => {
      const words = KEEP_IT_PRIVATE[locale];
      expect(
        words,
        `KEEP_IT_PRIVATE has no entry for ${locale}: add the words in its participant.saveSpot.shareText that say to keep the link private`,
      ).toBeDefined();
      const buttons = await signUpIn(locale);
      const text = (await shared(buttons('saveYourLink')))?.text;
      expect(text).toContain(slotName);
      expect(text).toContain(words);
    });
  });
});

describe('<CommitDialog openOnLoad />, from a link that named its slot', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  function renderOpening(
    openOnLoad: boolean,
    around: (dialog: ReactNode) => ReactNode = (d) => d,
    again: Partial<ComponentProps<typeof CommitDialog>> = {},
  ) {
    render(
      around(
        <CommitDialog
          slotId="slot_1"
          slotTitle="Cookies"
          actionName="Sat, May 16, Cookies, Vinland Elementary"
          slotName="Sat, May 16 · Cookies · Vinland Elementary"
          slotContext="Sat, May 16 · Vinland Elementary"
          slotAt={null}
          slotHasTime={false}
          slotEndAt={null}
          spotsLeft={null}
          capacity={null}
          signupTitle="Snack duty"
          slug="example"
          requireEmail
          sendsReminder={false}
          invite
          openOnLoad={openOnLoad}
          {...again}
        />,
      ),
      { wrapper: englishMessages(COMMIT_DIALOG_NAMESPACES) },
    );
  }

  it('opens as the page loads, on the name box, and takes the slot out of the address', async () => {
    window.history.replaceState(null, '', '/s/example?slot=slot_1&utm_source=school');
    renderOpening(true);
    expect(await screen.findByRole('dialog', {}, { timeout: 5000 })).toHaveAccessibleName(
      'Sign up for Sat, May 16, Cookies, Vinland Elementary',
    );
    await waitFor(() => expect(screen.getByLabelText('Your name')).toHaveFocus(), {
      timeout: 5000,
    });
    await waitFor(() => expect(window.location.search).toBe('?utm_source=school'));
    expect(window.location.pathname).toBe('/s/example');
  });

  it('takes the slot out where the router hears of it, so its next refresh keeps it out', async () => {
    // As Next's router does, this one starts watching replaceState in an
    // effect of its own, which runs after its children's. It never hears of a
    // change made before then, and writes its older address back at its next
    // refresh, such as the one after signing up.
    const heard: string[] = [];
    const original = window.history.replaceState;
    function Router({ children }: { children: ReactNode }) {
      useEffect(() => {
        window.history.replaceState = (data, unused, url) => {
          if (url) heard.push(new URL(url, window.location.href).search);
          original.call(window.history, data, unused, url);
        };
        return () => {
          window.history.replaceState = original;
        };
      }, []);
      return children;
    }
    window.history.replaceState(null, '', '/s/example?slot=slot_1&utm_source=school');
    renderOpening(true, (dialog) => <Router>{dialog}</Router>);
    await waitFor(() => expect(heard).toEqual(['?utm_source=school']));
  });

  it('fills in the name and email this browser remembers, as a tap on Sign up does', async () => {
    window.localStorage.setItem(
      PREFILL_KEY,
      JSON.stringify({ name: 'Sam Example', email: 'sam@example.com' }),
    );
    renderOpening(true);
    expect(await screen.findByLabelText('Your name', {}, { timeout: 5000 })).toHaveValue(
      'Sam Example',
    );
  });

  describe('for another sign-up on a slot they have one on', () => {
    const pat = { name: 'Pat Example', email: 'pat@example.com' };

    beforeEach(() => {
      // jsdom leaves scrollIntoView out, and the dialog calls it on the alert.
      Element.prototype.scrollIntoView = vi.fn();
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });

    it('starts as the person that sign-up is under, not whoever this browser remembers', async () => {
      window.localStorage.setItem(
        PREFILL_KEY,
        JSON.stringify({ name: 'Sam Example', email: 'sam@example.com' }),
      );
      // The email shows where it's optional too: without it they'd be someone new.
      renderOpening(true, undefined, { another: true, knownAs: pat, requireEmail: false });
      expect(await screen.findByLabelText('Your name', {}, { timeout: 5000 })).toHaveValue(
        pat.name,
      );
      expect(screen.getByLabelText('Email (optional)')).toHaveValue(pat.email);
    });

    it('takes both parameters out of the address', async () => {
      window.history.replaceState(null, '', '/s/example?slot=slot_1&another=1&utm_source=school');
      renderOpening(true, undefined, { another: true, knownAs: pat });
      await waitFor(() => expect(window.location.search).toBe('?utm_source=school'));
    });

    it.each([
      ['asks the server for another', true],
      ['asks for none when the address did not', false],
    ])('%s', async (_, another) => {
      const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({
        ok: false,
        status: 409,
        json: async () => ({ error: { code: 'conflict', details: { commitmentId: 'com_1' } } }),
      }));
      vi.stubGlobal('fetch', fetchMock);
      renderOpening(true, undefined, { another: another || undefined, knownAs: pat });
      fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }, { timeout: 5000 }));
      // Refused where the site has no rule, in the words any second sign-up gets.
      expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
        "You're already signed up for this slot.",
      );
      const body = JSON.parse(String(fetchMock.mock.calls[0]![1].body)) as Record<string, unknown>;
      expect(body).toMatchObject(pat);
      if (another) expect(body.another).toBe(true);
      else expect(body).not.toHaveProperty('another');
    });
  });

  it('stays shut otherwise, leaving the address alone', async () => {
    window.history.replaceState(null, '', '/s/example?slot=slot_1');
    renderOpening(false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe('?slot=slot_1');
  });
});
