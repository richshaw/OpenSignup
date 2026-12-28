import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import type { Signup } from '@/db/schema/signups';
import { recordActivityBestEffort } from '@/lib/activity';
import { serviceError, ServiceException } from '@/lib/errors';
import type { Actor } from '@/lib/policy';
import { err, ok } from '@/lib/result';
import { getSignupRowForOrganizer } from './locks';
import { recordSignupLinkEvent } from './signup-link-events';

vi.mock('./locks', () => ({ getSignupRowForOrganizer: vi.fn() }));
vi.mock('@/lib/activity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/activity')>()),
  recordActivityBestEffort: vi.fn(),
}));

const findSignup = vi.mocked(getSignupRowForOrganizer);
const record = vi.mocked(recordActivityBestEffort);

// Only ever passed along, so any object will do.
const db = { stand: 'in' } as unknown as Db;

// A viewer can't change a signup, but can copy its link.
const viewer: Actor = {
  kind: 'organizer',
  id: 'org_viewer',
  email: 'viewer@example.com',
  workspaceIds: ['ws_garden'],
  workspaceRoles: { ws_garden: 'viewer' },
};

function signupIs(status: Signup['status']): void {
  findSignup.mockResolvedValue(
    ok({ id: 'sig_plants', workspaceId: 'ws_garden', status } as Signup),
  );
}

describe('recordSignupLinkEvent', () => {
  beforeEach(() => {
    findSignup.mockReset();
    record.mockReset();
  });

  it.each([
    { event: 'shared', surface: 'header' },
    { event: 'copied', surface: 'print' },
  ])('refuses a link $event from $surface before reading anything', async (input) => {
    signupIs('open');

    const result = await recordSignupLinkEvent(db, viewer, 'sig_plants', input);

    expect(result).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(findSignup).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it.each([
    { event: 'copied', surface: 'share_message', status: 'draft', type: 'signup.link_copied' },
    { event: 'shared', surface: 'qr_code', status: 'closed', type: 'signup.link_shared' },
  ] as const)(
    'records $type for a $status signup, for a viewer too',
    async ({ event, surface, status, type }) => {
      signupIs(status);

      const result = await recordSignupLinkEvent(db, viewer, 'sig_plants', { event, surface });

      expect(result).toStrictEqual({ ok: true, value: null });
      expect(findSignup.mock.calls).toStrictEqual([[db, viewer, 'sig_plants']]);
      expect(record.mock.calls).toStrictEqual([
        [
          db,
          {
            signupId: 'sig_plants',
            workspaceId: 'ws_garden',
            actor: { actorId: 'org_viewer', actorType: 'organizer' },
            eventType: type,
            payload: { surface, status },
          },
        ],
      ]);
    },
  );

  describe('when the signup is out of reach', () => {
    const copied = { event: 'copied', surface: 'header' };

    it('hands back the not_found it got, and records nothing', async () => {
      const missing = err(serviceError('not_found', 'no such signup'));
      findSignup.mockResolvedValue(missing);

      expect(await recordSignupLinkEvent(db, viewer, 'sig_gone', copied)).toStrictEqual(missing);
      expect(record).not.toHaveBeenCalled();
    });

    it("lets the refusal through for another workspace's signup, and records nothing", async () => {
      const refusal = new ServiceException(serviceError('forbidden', 'not your workspace'));
      findSignup.mockRejectedValue(refusal);

      await expect(recordSignupLinkEvent(db, viewer, 'sig_theirs', copied)).rejects.toBe(refusal);
      expect(record).not.toHaveBeenCalled();
    });
  });
});
