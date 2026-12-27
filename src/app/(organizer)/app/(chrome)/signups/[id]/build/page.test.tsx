// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { BUILD_TAB_NAMESPACES } from '@/components/build-wysiwyg/client-namespaces';
import { STARTING_CURRENCY } from '@/lib/currencies';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { messagesFor } from '@/i18n/translator';
import type { BuildTab as SiteBuildTab, BuildTabOpening } from '@/services/site-rules';

// Unit tests have no server environment. The instance sets no language
// unless a test sets one. Text comes from the catalog in English, and as a
// stand-in naming its key in any other language.
const instance = vi.hoisted(() => ({ defaultLocale: undefined as string | undefined }));
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => instance.defaultLocale,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

// The signup as the page loads it, and what the page needs around it: a
// session and the view it records, which need a database.
const stored = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  status: 'draft',
  organizerLocale: null as string | null,
  role: 'owner',
  fields: [] as unknown[],
}));
vi.mock('@/auth/session', () => ({
  requireOrganizerSession: async () => ({ locale: stored.organizerLocale }),
  toActor: () => ({ kind: 'organizer', id: 'org_1', workspaceRoles: { ws_1: stored.role } }),
}));
vi.mock('@/services/signups.cached', () => ({
  loadSignupForOrganizer: async () => ({
    ok: true,
    value: {
      id: 'sig_1',
      workspaceId: 'ws_1',
      title: 'Bake sale',
      description: '',
      status: stored.status,
      settings: stored.settings,
      fields: stored.fields,
      slots: [],
    },
  }),
  loadSpotsBySlotForOrganizer: async () => ({ ok: true, value: { taken: {}, held: {} } }),
}));
// A site with words for its own refusals gives its pages those too
// (src/i18n/site-words.test.ts). These tests are of a site with none.
vi.mock('@/messages/extensions/en.json', () => ({ default: {} }));
vi.mock('@/lib/view-tracker', () => ({ trackOrganizerView: async () => {} }));
// A site's own lines on the tab: none, unless a test fills them in.
const site = vi.hoisted(() => ({ tab: null as SiteBuildTab | null, db: {} }));
vi.mock('@/site/build-tab', () => ({
  get buildTab() {
    return site.tab;
  },
}));
vi.mock('@/db/client', () => ({ getDb: () => site.db }));
const logged = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('@/lib/log', () => ({ log: logged }));
const builder = vi.hoisted(() => ({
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
    builder.messages = { locale, messages };
    return children;
  },
}));
vi.mock('@/components/build-wysiwyg/BuildWysiwyg', () => ({
  BuildWysiwyg: (props: Record<string, unknown>) => {
    builder.props = props;
    return null;
  },
}));

const { default: BuildTab } = await import('./page');

async function open(query: Record<string, string | string[]> = {}) {
  return render(
    await BuildTab({
      params: Promise.resolve({ id: 'sig_1' }),
      searchParams: Promise.resolve(query),
    }),
  );
}

/** What the page hands the Build tab's client components. */
async function handedDown() {
  await open();
  const { locale, fieldDefaults } = builder.props ?? {};
  return { locale, fieldDefaults };
}

afterEach(() => {
  cleanup();
  stored.settings = {};
  stored.status = 'draft';
  stored.organizerLocale = null;
  stored.role = 'owner';
  stored.fields = [];
  site.tab = null;
  logged.error.mockClear();
  instance.defaultLocale = undefined;
  builder.props = undefined;
  builder.messages = undefined;
});

describe('Build tab: the signup’s language', () => {
  it('hands down English, and English defaults, for an English signup', async () => {
    expect(await handedDown()).toEqual({
      locale: 'en',
      fieldDefaults: { name: 'Untitled', firstChoice: 'Option 1', currency: 'USD' },
    });
  });

  it('hands down the signup’s language, and its defaults from the catalog in it', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    stored.settings = { locale: OTHER_LOCALE };
    expect(await handedDown()).toEqual({
      locale: OTHER_LOCALE,
      fieldDefaults: {
        name: `participant.defaults.untitledField in ${OTHER_LOCALE}`,
        firstChoice: `participant.defaults.firstChoice in ${OTHER_LOCALE}`,
        currency: STARTING_CURRENCY[OTHER_LOCALE],
      },
    });
  });

  it('takes the language participants get: the instance’s, for a signup with none', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    instance.defaultLocale = OTHER_LOCALE;
    expect((await handedDown()).locale).toBe(OTHER_LOCALE);
  });

  it('stays English for a stored language that hasn’t shipped', async () => {
    shipOnlyEnglish();
    stored.settings = { locale: OTHER_LOCALE };
    expect((await handedDown()).locale).toBe('en');
  });
});

describe('Build tab: the organizer’s language', () => {
  it('gives its client components the tab’s messages, in English with nothing stored', async () => {
    await handedDown();
    const { messages } = builder;
    expect(messages).toEqual({ locale: 'en', messages: messagesFor('en', BUILD_TAB_NAMESPACES) });
    expect(Object.keys((messages?.messages as { organizer: object }).organizer)).toEqual([
      'build',
      'errors',
      'saveNotice',
    ]);
  });

  it('gives them in the organizer’s language, apart from the signup’s', async () => {
    ship('organizer', ['en', 'sv']);
    stored.organizerLocale = 'sv';
    const { locale } = await handedDown();
    expect(builder.messages).toEqual({
      locale: 'sv',
      messages: messagesFor('sv', BUILD_TAB_NAMESPACES),
    });
    expect(locale).toBe('en');
  });

  it('keeps an English organizer’s words English on a signup in another language', async () => {
    ship('participant', ['en', 'sv']);
    stored.settings = { locale: 'sv' };
    const { locale } = await handedDown();
    expect(locale).toBe('sv');
    expect(builder.messages?.locale).toBe('en');
  });
});

describe('Build tab: a draft made from a site’s example', () => {
  // The builder renders nothing here, so the notice is all the page shows.
  it('says how to make its slots your own, with a link that hides it', async () => {
    const { container } = await open({ exampleDraft: '1' });
    expect(screen.getByText('Now make it your own')).toBeInTheDocument();
    expect(container).toHaveTextContent(
      "Now make it your ownThe slots are still the example's. Choose one to change it, and check them all before you publish. Dismiss",
    );
    expect(screen.getByRole('link', { name: 'Dismiss' })).toHaveAttribute(
      'href',
      '/app/signups/sig_1/build',
    );
    // It's there when the page loads, and nothing changes it after.
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    // The tab is there below it, as on any draft.
    expect(builder.props).toBeDefined();
  });

  it.each([
    ['without the flag', 'draft', {}],
    ['with another value', 'draft', { exampleDraft: 'bake-sale' }],
    ['with the flag twice', 'draft', { exampleDraft: ['1', '1'] }],
    ['with New signup’s key for an example', 'draft', { starter: '1' }],
    ['once it has been published', 'open', { exampleDraft: '1' }],
  ])('says nothing %s', async (_, status, query) => {
    stored.status = status;
    const { container } = await open(query);
    expect(container).toBeEmptyDOMElement();
    expect(builder.props).toBeDefined();
  });

  it('is in the organizer’s language, whatever the signup’s', async () => {
    ship('organizer', ['en', OTHER_LOCALE]);
    ship('participant', ['en', OTHER_LOCALE]);
    stored.organizerLocale = OTHER_LOCALE;
    stored.settings = { locale: 'en' };
    const { container } = await open({ exampleDraft: '1' });
    const t = (key: string) => `organizer.starter.notice.${key} in ${OTHER_LOCALE}`;
    expect(container).toHaveTextContent(`${t('title')}${t('body')} ${t('dismiss')}`);
    expect(screen.getByRole('link', { name: t('dismiss') })).toBeInTheDocument();
  });
});

describe('Build tab: a site’s own lines', () => {
  const room = {
    id: 'fld_1',
    ref: 'room',
    label: 'Room',
    fieldType: 'text',
    sortOrder: 0,
    config: { fieldType: 'text', maxLength: 200 },
  };

  it('hands nothing down when a site has none', async () => {
    await open();
    expect(builder.props).not.toHaveProperty('siteLines');
  });

  it.each([
    ['owner', true],
    ['viewer', false],
  ])('reads them for the %s looking, in their language', async (role, canWrite) => {
    ship('organizer', ['en', OTHER_LOCALE]);
    stored.organizerLocale = OTHER_LOCALE;
    stored.role = role;
    stored.fields = [room];
    const load = vi.fn(async (_db: unknown, _opening: BuildTabOpening) => ({ rooms: ['Oak'] }));
    site.tab = { load };
    await open();
    expect(load).toHaveBeenCalledTimes(1);
    const [db, opening] = load.mock.calls[0]!;
    expect(db).toBe(site.db);
    expect(opening).toMatchObject({
      signup: { id: 'sig_1', workspaceId: 'ws_1' },
      fields: [room],
      canWrite,
      locale: OTHER_LOCALE,
    });
    expect(builder.props?.siteLines).toEqual({ data: { rooms: ['Oak'] }, canWrite });
  });

  it('sends the browser the catalog sections they name, beside the tab’s own', async () => {
    // Stands in for a section of the site's own, which OpenSignup has none of.
    site.tab = { load: async () => null, messages: ['organizer.newSignup'] };
    await open();
    expect(builder.messages?.messages).toEqual(
      messagesFor('en', [...BUILD_TAB_NAMESPACES, 'organizer.newSignup']),
    );
  });

  it('shows the tab without them when reading them fails', async () => {
    const err = new Error('no such table');
    site.tab = { load: () => Promise.reject(err) };
    await open();
    expect(builder.props).toBeDefined();
    expect(builder.props).not.toHaveProperty('siteLines');
    expect(logged.error).toHaveBeenCalledWith(
      { err, signupId: 'sig_1' },
      expect.stringContaining('failed to load'),
    );
  });
});
