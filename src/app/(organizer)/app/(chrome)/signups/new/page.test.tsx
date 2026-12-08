// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MAGIC_COMPOSE_NAMESPACES } from '@/components/magic-compose/client-namespaces';
import { OTHER_LOCALE, TEST_LOCALES } from '@/i18n/testing/locales';
import { INVITE_REFS } from '@/lib/landing-cta';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { messagesFor } from '@/i18n/translator';
import type { SignupStarter } from '@/lib/signup-starters';
import { TEST_STARTER } from '@/lib/testing/starter';

// Unit tests have no server environment. Text comes from the catalog in
// English, and as a stand-in naming its key in any other language.
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => undefined,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

// The organizer, with the language stored on their account, and no
// workspace unless a test gives one: with one, the page records its view,
// which is caught here (writing it needs a database).
const stored = vi.hoisted(() => ({
  locale: null as string | null,
  magic: false,
  workspaceId: null as string | null,
}));
vi.mock('@/auth/session', () => ({
  requireOrganizerSession: async () => ({
    email: 'pat@example.com',
    locale: stored.locale,
    defaultWorkspaceId: stored.workspaceId,
  }),
  getOrganizerSession: async () => ({ locale: stored.locale }),
  toActor: () => ({ kind: 'anonymous' }),
}));
const views = vi.hoisted(() => [] as Array<{ eventType: string; payload?: unknown }>);
vi.mock('@/lib/view-tracker', () => ({
  trackOrganizerView: async (view: { eventType: string; payload?: unknown }) => {
    views.push(view);
  },
}));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ LLM_TIMEOUT_MS: 1000 }),
  magicComposeEnabled: () => stored.magic,
}));
// Make my copy's action, with what the card bound to it.
const bound = vi.hoisted(() => ({ args: undefined as unknown[] | undefined }));
vi.mock('./actions', () => ({
  createSignupAction: async () => null,
  createFromStarterAction: {
    bind: (_this: unknown, ...args: unknown[]) => {
      bound.args = args;
      return async () => {};
    },
  },
}));
// The site's starters, as a test sets them: OpenSignup registers none, and a
// site's copy of the file has its own, so these tests mock it.
const registry = vi.hoisted(() => ({ starters: [] as SignupStarter[] }));
vi.mock('@/lib/site-starters', () => ({
  get SITE_STARTERS() {
    return registry.starters;
  },
}));
const compose = vi.hoisted(() => ({
  props: undefined as Record<string, unknown> | undefined,
  messages: undefined as { locale: string; messages: unknown } | undefined,
}));
vi.mock('@/i18n/ClientMessages', () => ({
  ClientMessages: ({
    locale,
    messages,
    children,
  }: {
    locale: string;
    messages: unknown;
    children: ReactNode;
  }) => {
    compose.messages = { locale, messages };
    return children;
  },
}));
vi.mock('@/components/magic-compose/MagicComposeRoot', () => ({
  MagicComposeRoot: (props: Record<string, unknown>) => {
    compose.props = props;
    return null;
  },
}));

const { default: NewSignupPage, generateMetadata } = await import('./page');

async function open(query: Record<string, string | string[]> = {}) {
  render(await NewSignupPage({ searchParams: Promise.resolve(query) }));
}

afterEach(() => {
  cleanup();
  stored.locale = null;
  stored.magic = false;
  stored.workspaceId = null;
  views.length = 0;
  bound.args = undefined;
  registry.starters = [];
  compose.props = undefined;
  compose.messages = undefined;
});

describe('New signup: the form', () => {
  it('says what it always said, in English with nothing stored', async () => {
    await open();
    expect(await generateMetadata()).toEqual({ title: 'New signup' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('New signup');
    expect(
      screen.getByText(
        "You can add slots after it's created. Nothing is visible until you publish.",
      ),
    ).toBeInTheDocument();
    const title = screen.getByLabelText('Title');
    expect(title).toHaveAttribute('placeholder', 'Snack duty — Spring season');
    expect(screen.getByLabelText('Description (optional)')).toHaveAttribute(
      'placeholder',
      'One paragraph that shows up at the top of your signup page.',
    );
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/app');
    expect(screen.getByRole('button', { name: 'Create signup' })).toBeInTheDocument();
  });

  it.each(TEST_LOCALES)(
    'is in the organizer’s language when they store it (%s)',
    async (locale) => {
      ship('organizer', ['en', locale]);
      stored.locale = locale;
      await open();
      const t = (key: string) => `organizer.newSignup.${key} in ${locale}`;
      expect(await generateMetadata()).toEqual({ title: t('title') });
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(t('title'));
      expect(screen.getByText(t('intro'))).toBeInTheDocument();
      expect(screen.getByLabelText(t('titleLabel'))).toHaveAttribute(
        'placeholder',
        t('titlePlaceholder'),
      );
      expect(screen.getByLabelText(t('descriptionLabel'))).toHaveAttribute(
        'placeholder',
        t('descriptionPlaceholder'),
      );
      expect(screen.getByRole('link', { name: t('cancel') })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: t('create') })).toBeInTheDocument();
    },
  );

  it('keeps what Magic Compose carried over in the boxes', async () => {
    await open({ manual: '1', title: 'Pumpkin carving', description: 'Bring a knife' });
    expect(screen.getByLabelText('Title')).toHaveValue('Pumpkin carving');
    expect(screen.getByLabelText('Description (optional)')).toHaveValue('Bring a knife');
  });
});

describe('New signup: Magic Compose', () => {
  it('gives its client components their messages, in English with nothing stored', async () => {
    stored.magic = true;
    await open();
    const { messages } = compose;
    expect(messages).toEqual({
      locale: 'en',
      messages: messagesFor('en', MAGIC_COMPOSE_NAMESPACES),
    });
    expect(Object.keys((messages?.messages as { organizer: object }).organizer)).toEqual([
      'compose',
      'errors',
    ]);
    // The language reaches the screens with their messages, and nowhere else.
    expect(compose.props).toEqual({ llmTimeoutMs: 1000 });
  });

  it.each(TEST_LOCALES)('gives them in the organizer’s language (%s)', async (locale) => {
    ship('organizer', ['en', locale]);
    stored.locale = locale;
    stored.magic = true;
    await open();
    expect(compose.messages).toEqual({
      locale,
      messages: messagesFor(locale, MAGIC_COMPOSE_NAMESPACES),
    });
  });

  it('stays English for a stored language that hasn’t shipped to organizers', async () => {
    shipOnlyEnglish();
    stored.locale = OTHER_LOCALE;
    stored.magic = true;
    await open();
    expect(compose.messages?.locale).toBe('en');
  });

  it('gives way to the form when asked to fill in by hand', async () => {
    stored.magic = true;
    await open({ manual: '1' });
    expect(compose.props).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Create signup' })).toBeInTheDocument();
  });
});

describe('New signup: a site’s example', () => {
  it('shows the example’s card in place of Magic Compose, and makes nothing', async () => {
    registry.starters = [TEST_STARTER];
    stored.magic = true;
    await open({ starter: 'bake-sale' });
    expect(compose.props).toBeUndefined();
    expect(screen.getByText('Signed in as pat@example.com')).toBeInTheDocument();
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Use the “School bake sale” example');
    expect(within(heading).getByText('School bake sale')).toHaveAttribute('lang', 'en');
    expect(
      screen.getByText(
        "You'll get a draft of your own to change. When it's ready, publish it and share its link. People sign up without making an account.",
      ),
    ).toBeInTheDocument();
    // Once beside the preview, and again under it, where a phone has scrolled to.
    const make = screen.getAllByRole('button', { name: 'Make my copy' });
    expect(make).toHaveLength(2);
    const preview = screen.getByRole('region', { name: 'Your copy starts like this' });
    expect(preview).not.toContainElement(make[0]!);
    expect(preview).toContainElement(make[1]!);
    expect(screen.getByRole('link', { name: 'Start from scratch instead' })).toHaveAttribute(
      'href',
      '/app/signups/new',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The card's button is the only way to make it: opening the page only binds it.
    expect(bound.args).toEqual(['bake-sale', 'starter=bake-sale']);
  });

  it('previews the copy: its slots in their groups, with the dates it gets and nobody signed up', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T10:00:00Z'));
    try {
      registry.starters = [TEST_STARTER];
      await open({ starter: 'bake-sale' });
    } finally {
      vi.useRealTimers();
    }
    const preview = screen.getByRole('region', { name: 'Your copy starts like this' });
    expect(
      within(preview).getByText(
        "The dates are examples, starting Fri, Dec 18. You'll set your own in your copy.",
      ),
    ).not.toHaveAttribute('lang');
    const title = within(preview).getByRole('heading', { level: 3 });
    expect(title).toHaveTextContent('School bake sale');
    expect(title.closest('[lang]')).toHaveAttribute('lang', 'en');
    expect(within(preview).getByText(TEST_STARTER.description!)).toBeInTheDocument();
    expect(
      within(preview)
        .getAllByRole('heading', { level: 4 })
        .map((h) => h.textContent),
    ).toEqual(['Cakes', 'Cookies', 'Help']);
    // The example's Friday in March moves to the first Friday a week or more ahead.
    expect(
      within(preview)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Chocolate cakeFri, Dec 181 spot',
      'Any cupcakesFri, Dec 183 spots',
      'Any cookiesFri, Dec 184 spots',
      'Set up the tablesFri, Dec 182 spots',
      'Run the tillFri, Dec 182 spots',
    ]);
  });

  it('names the example’s own first date when it is far enough ahead to keep', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-02-01T10:00:00Z'));
    try {
      registry.starters = [TEST_STARTER];
      await open({ starter: 'bake-sale' });
    } finally {
      vi.useRealTimers();
    }
    expect(
      screen.getByText(
        "The dates are examples, starting Fri, Mar 6. You'll set your own in your copy.",
      ),
    ).toBeInTheDocument();
  });

  it('shows it in place of the form when Magic Compose is off', async () => {
    registry.starters = [TEST_STARTER];
    await open({ starter: 'bake-sale' });
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Make my copy' })).toHaveLength(2);
  });

  it('lists the first 8 slots and counts the rest, and says nothing of dates when it has none', async () => {
    registry.starters = [
      {
        key: 'chairs',
        locale: 'en',
        title: 'Put the chairs out',
        fields: [{ ref: 'row', label: 'Row', fieldType: 'text' }],
        slots: Array.from({ length: 10 }, (_, i) => ({
          values: { row: `Row ${i + 1}` },
          capacity: i === 0 ? null : 1,
        })),
      },
    ];
    await open({ starter: 'chairs' });
    const preview = screen.getByRole('region', { name: 'Your copy starts like this' });
    const rows = within(preview).getAllByRole('listitem');
    expect(rows).toHaveLength(8);
    expect(rows[0]).toHaveTextContent('Row 1No limit');
    expect(within(preview).getByText('and 2 more slots')).toBeInTheDocument();
    expect(screen.queryByText(/The dates are examples/)).not.toBeInTheDocument();
  });

  it('keeps the rest of the query, on the link and for a refusal to come back to', async () => {
    registry.starters = [TEST_STARTER];
    await open({ starter: 'bake-sale', from: '/bake-sale', copyError: 'forbidden' });
    expect(screen.getByRole('link', { name: 'Start from scratch instead' })).toHaveAttribute(
      'href',
      '/app/signups/new?from=%2Fbake-sale',
    );
    expect(bound.args).toEqual(['bake-sale', 'starter=bake-sale&from=%2Fbake-sale']);
  });

  it('words a refused copy from its code, as Make a copy does', async () => {
    registry.starters = [TEST_STARTER];
    await open({ starter: 'bake-sale', copyError: 'rate_limited', copyWait: '9' });
    expect(screen.getByRole('alert')).toHaveTextContent(
      "You've created a lot of signups in the last hour. Try again in about 9 minutes.",
    );
  });

  it('records that the page showed the example, and which', async () => {
    registry.starters = [TEST_STARTER];
    stored.workspaceId = 'ws_1';
    await open({ starter: 'bake-sale' });
    expect(views).toEqual([
      expect.objectContaining({
        eventType: 'signup.draft_started',
        workspaceId: 'ws_1',
        payload: { mode: 'starter', starter: 'bake-sale' },
      }),
    ]);
  });

  it.each([
    ['a key the site has no starter for', { starter: 'potluck' }],
    ['a key given twice', { starter: ['bake-sale', 'bake-sale'] }],
    ['no key', {}],
  ])('shows the page as it always is for %s', async (_, query) => {
    registry.starters = [TEST_STARTER];
    stored.workspaceId = 'ws_1';
    await open(query);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('New signup');
    expect(screen.getByRole('button', { name: 'Create signup' })).toBeInTheDocument();
    expect(views).toEqual([expect.objectContaining({ payload: { mode: 'manual' } })]);
  });

  // The site took the example away between its card and Make my copy, so
  // there's no card for the refusal to show on.
  it('says a copy was refused above the form when the example has gone', async () => {
    registry.starters = [TEST_STARTER];
    await open({ starter: 'potluck', copyError: 'not_found' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('New signup');
    expect(screen.getByRole('alert')).toHaveTextContent('No longer available.');
    expect(screen.getByRole('button', { name: 'Create signup' })).toBeInTheDocument();
  });

  it('says so above Magic Compose too', async () => {
    stored.magic = true;
    await open({ starter: 'potluck', copyError: 'not_found' });
    expect(screen.getByRole('alert')).toHaveTextContent('No longer available.');
    expect(compose.props).toBeDefined();
  });

  it('says nothing for a refusal that isn’t a code', async () => {
    await open({ starter: 'potluck', copyError: 'Your account is closed' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create signup' })).toBeInTheDocument();
  });

  it('shows the page as it always is for a starter in a language that hasn’t shipped', async () => {
    shipOnlyEnglish();
    registry.starters = [{ ...TEST_STARTER, locale: OTHER_LOCALE }];
    await open({ starter: 'bake-sale' });
    expect(screen.getByRole('button', { name: 'Create signup' })).toBeInTheDocument();
  });

  it.each(TEST_LOCALES)(
    'is in the organizer’s language, and the example in its own (%s)',
    async (locale) => {
      ship('organizer', ['en', locale]);
      stored.locale = locale;
      registry.starters = [TEST_STARTER];
      await open({ starter: 'bake-sale', copyError: 'forbidden' });
      const t = (key: string) => `organizer.starter.${key} in ${locale}`;
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(t('heading'));
      expect(screen.getByText(t('intro'))).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(t('preview.caption'));
      const preview = screen.getByRole('region', { name: t('preview.caption') });
      expect(within(preview).getByText(t('preview.dates'))).toBeInTheDocument();
      expect(within(preview).getByRole('heading', { level: 3 }).closest('[lang]')).toHaveAttribute(
        'lang',
        'en',
      );
      // The spots are the card's words, in the organizer's language.
      expect(within(preview).getAllByText(t('preview.spots'))[0]).toHaveAttribute('lang', locale);
      expect(screen.getAllByRole('button', { name: t('make') })).toHaveLength(2);
      expect(screen.getByRole('link', { name: t('scratch') })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        `organizer.errors.code.forbidden in ${locale}`,
      );
    },
  );
});

describe('New signup: the view it records', () => {
  beforeEach(() => {
    stored.workspaceId = 'ws_1';
  });

  it('records the form it showed, and no ref when it was opened without one', async () => {
    await open();
    expect(views).toEqual([
      expect.objectContaining({
        eventType: 'signup.draft_started',
        workspaceId: 'ws_1',
        payload: { mode: 'manual' },
      }),
    ]);
  });

  it.each(INVITE_REFS)('records the ref the home page carried here (%s)', async (ref) => {
    stored.magic = true;
    await open({ ref });
    expect(views).toEqual([
      expect.objectContaining({
        eventType: 'signup.draft_started',
        payload: { mode: 'magic', ref },
      }),
    ]);
  });

  it('records the ref beside an example’s card too', async () => {
    registry.starters = [TEST_STARTER];
    await open({ starter: 'bake-sale', ref: 'signup_brand' });
    expect(views).toEqual([
      expect.objectContaining({
        payload: { mode: 'starter', starter: 'bake-sale', ref: 'signup_brand' },
      }),
    ]);
  });

  it('drops a ref that is not on the list', async () => {
    await open({ ref: 'newsletter' });
    expect(views).toEqual([expect.objectContaining({ payload: { mode: 'manual' } })]);
  });
});
