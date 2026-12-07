// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { getOrganizerSession } from '@/auth/session';
import { getTranslator } from '@/i18n/translator';
import { serviceError } from '@/lib/errors';
import { err, ok } from '@/lib/result';
import { INSTANCE_NAME } from '@/lib/site-config';
import { findDraftForOrganizer } from '@/services/signups';

// The signup at the slug as stored, or null for none; whether the instance
// serves embeds; and who is looking (a visitor unless a test signs in the
// signup's own organizer).
const request = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  embedsEnabled: true,
  organizerSignedIn: false,
}));

vi.mock('@/lib/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/env')>()),
  embedsEnabled: () => request.embedsEnabled,
}));

// English from the catalog, and no DEFAULT_LOCALE.
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => undefined,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

const FIELDS = [{ id: 'fld_1', ref: 'what', label: 'What', fieldType: 'text', sortOrder: 0 }];
const SLOTS = [
  {
    id: 'slot_1',
    ref: 'slot_1',
    values: { what: 'Fruit' },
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
    return ok({ ...row, fields: FIELDS, slots: SLOTS, committedBySlot: {} });
  },
}));

// Nothing in the embed should read cookies: it has no sign-ups to show.
const cookies = vi.hoisted(() => vi.fn(async () => ({ get: () => undefined })));
vi.mock('next/headers', () => ({ cookies }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
const ORGANIZER = {
  kind: 'organizer',
  id: 'org_1',
  email: 'pat@example.com',
  workspaceIds: ['ws_1'],
  workspaceRoles: { ws_1: 'owner' },
};
vi.mock('@/auth/session', () => ({
  getOrganizerSession: vi.fn(async () => (request.organizerSignedIn ? { locale: null } : null)),
  toActor: () => (request.organizerSignedIn ? ORGANIZER : { kind: 'anonymous' }),
}));
vi.mock('@/db/client', () => ({ getDb: () => ({}) }));
vi.mock('@/services/signups', () => ({
  findDraftForOrganizer: vi.fn(async () => ok({ id: 'sig_1' })),
}));

const { default: EmbeddedSignupPage, generateMetadata } = await import('./page');

const params = { params: Promise.resolve({ slug: 'snack-duty' }) };
const throwOnError = {
  onError: (error: unknown) => {
    throw error;
  },
};
const t = getTranslator('en', 'participant.signupPage', throwOnError);

function storeSignup(over: Record<string, unknown> = {}) {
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

afterEach(() => {
  request.row = null;
  request.embedsEnabled = true;
  request.organizerSignedIn = false;
  vi.clearAllMocks();
});

describe('a signup’s embed, shown inside another website', () => {
  it('shows the sheet, each Sign up opening the signup’s page in a new tab at that slot', async () => {
    storeSignup();
    render(await EmbeddedSignupPage(params));
    expect(screen.getByRole('heading', { level: 1, name: 'Snack duty' })).toBeInTheDocument();
    const signUp = screen.getByRole('link', { name: /^Sign up for / });
    expect(signUp).toHaveAttribute('href', '/s/snack-duty?slot=slot_1');
    expect(signUp).toHaveAttribute('target', '_blank');
    expect(signUp).toHaveAccessibleDescription('Opens in a new tab');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('opens its home link in a new tab too', async () => {
    storeSignup();
    render(await EmbeddedSignupPage(params));
    const home = screen.getByRole('link', { name: INSTANCE_NAME });
    expect(home).toHaveAttribute('target', '_blank');
    expect(home).toHaveAttribute('rel', 'noopener');
    expect(home).toHaveAccessibleDescription('Opens in a new tab');
  });

  it('reads neither the returning-participant cookie nor the session', async () => {
    storeSignup();
    request.organizerSignedIn = true;
    render(await EmbeddedSignupPage(params));
    expect(cookies).not.toHaveBeenCalled();
    expect(getOrganizerSession).not.toHaveBeenCalled();
    expect(screen.queryByText(/organizer/i)).toBeNull();
  });

  it('shows a draft’s visitor message, even to its own organizer', async () => {
    storeSignup({ status: 'draft' });
    request.organizerSignedIn = true;
    render(await EmbeddedSignupPage(params));
    expect(screen.getByText(t('draft.title'))).toBeInTheDocument();
    expect(screen.getByText(t('draft.body'))).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    expect(findDraftForOrganizer).not.toHaveBeenCalled();
  });

  it('shows an archived signup’s message', async () => {
    storeSignup({ status: 'archived' });
    render(await EmbeddedSignupPage(params));
    expect(screen.getByText(t('archived.title'))).toBeInTheDocument();
  });

  it('shows a closed signup under its Closed banner, with nothing to sign up for', async () => {
    storeSignup({ status: 'closed' });
    render(await EmbeddedSignupPage(params));
    expect(screen.getByRole('heading', { level: 1, name: 'Snack duty' })).toBeInTheDocument();
    const view = getTranslator('en', 'participant.signupView', throwOnError);
    expect(screen.getByText(view('closedBanner.body'))).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Sign up for / })).toBeNull();
  });

  it('is not found for an unknown slug', async () => {
    await expect(EmbeddedSignupPage(params)).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('is not found when the instance turns embeds off', async () => {
    storeSignup();
    request.embedsEnabled = false;
    await expect(EmbeddedSignupPage(params)).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(generateMetadata(params)).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('keeps out of search, as the signup’s own page does', async () => {
    storeSignup();
    const metadata = await generateMetadata(params);
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.title).toBe('Snack duty');
  });
});
