import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrganizerSession } from '@/auth/organizer-session';
import type { SignupNotice } from '@/services/site-rules';
import type { SignupWithSlots } from '@/services/signups';

// The site's own notice, which each test sets.
const site = vi.hoisted(() => ({ notice: null as SignupNotice<string> | null }));
vi.mock('@/site/signup-notice', () => ({
  get signupNotice() {
    return site.notice;
  },
}));
const DB = vi.hoisted(() => ({}));
const getDb = vi.hoisted(() => vi.fn(() => DB));
vi.mock('@/db/client', () => ({ getDb }));
const role = vi.hoisted(() => ({ of: 'owner' }));
vi.mock('@/auth/session', () => ({
  toActor: () => ({
    kind: 'organizer',
    id: 'org_1',
    workspaceIds: ['ws_1'],
    workspaceRoles: { ws_1: role.of },
  }),
}));
vi.mock('@/i18n/server', () => ({ instanceDefaultLocale: () => undefined }));
const logged = vi.hoisted(() => vi.fn());
vi.mock('@/lib/log', () => ({ log: { error: logged } }));

const { siteNoticeFor } = await import('./site-notice');

const signup = { id: 'sig_1', workspaceId: 'ws_1' } as SignupWithSlots;
const session = { locale: null } as unknown as OrganizerSession;

beforeEach(() => {
  site.notice = null;
  role.of = 'owner';
  vi.clearAllMocks();
});

describe("a site's own notice over a signup", () => {
  it('reads nothing for a site with none', async () => {
    expect(await siteNoticeFor(signup, session, 'tabs')).toBeNull();
    expect(getDb).not.toHaveBeenCalled();
  });

  it('shows what was read, and is told where and who is looking', async () => {
    const load = vi.fn<SignupNotice<string>['load']>(async () => 'The hall is locked');
    site.notice = { load, show: (data, place) => `${data}, on ${place}` };
    expect(await siteNoticeFor(signup, session, 'preview')).toBe('The hall is locked, on preview');
    role.of = 'viewer';
    await siteNoticeFor(signup, session, 'tabs');
    expect(load.mock.calls).toEqual([
      [DB, { signup, session, canWrite: true, locale: 'en' }],
      [DB, { signup, session, canWrite: false, locale: 'en' }],
    ]);
  });

  it('shows nothing when there is nothing to say', async () => {
    const show = vi.fn(() => 'never');
    site.notice = { load: async () => null, show };
    expect(await siteNoticeFor(signup, session, 'tabs')).toBeNull();
    expect(show).not.toHaveBeenCalled();
  });

  it.each([
    ['reading', { load: async () => Promise.reject(new Error('broke')), show: () => 'never' }],
    [
      'showing',
      {
        load: async () => 'The hall is locked',
        show: () => {
          throw new Error('broke');
        },
      },
    ],
  ])('logs an error in %s it, and the signup goes without', async (_what, notice) => {
    site.notice = notice;
    expect(await siteNoticeFor(signup, session, 'tabs')).toBeNull();
    expect(logged).toHaveBeenCalledOnce();
  });
});
