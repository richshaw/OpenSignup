import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { ServiceException, serviceError } from '@/lib/errors';
import type { Actor } from '@/lib/policy';
import { err, ok } from '@/lib/result';

const getSignupRowForOrganizer = vi.fn();
const recordActivityBestEffort = vi.fn();

vi.mock('./locks', () => ({
  getSignupRowForOrganizer: (...args: unknown[]) => getSignupRowForOrganizer(...args),
}));

vi.mock('@/lib/activity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/activity')>()),
  recordActivityBestEffort: (...args: unknown[]) => recordActivityBestEffort(...args),
}));

const { recordSignupLinkEvent } = await import('./signup-link-events');

const db = {} as Db;

const actor: Actor = {
  kind: 'organizer',
  id: 'org_1',
  email: 'pat@example.com',
  workspaceIds: ['ws_mine'],
  workspaceRoles: { ws_mine: 'viewer' },
};

describe('recordSignupLinkEvent', () => {
  beforeEach(() => {
    getSignupRowForOrganizer.mockReset();
    recordActivityBestEffort.mockReset().mockResolvedValue(undefined);
  });

  it('rejects bad input with invalid_input without reading the signup', async () => {
    const result = await recordSignupLinkEvent(db, actor, 'sig_1', {
      event: 'shared',
      surface: 'header',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_input');
    expect(getSignupRowForOrganizer).not.toHaveBeenCalled();
    expect(recordActivityBestEffort).not.toHaveBeenCalled();
  });

  it('loads the signup through getSignupRowForOrganizer and records a copy event', async () => {
    getSignupRowForOrganizer.mockResolvedValue(ok({ workspaceId: 'ws_mine', status: 'open' }));

    const result = await recordSignupLinkEvent(db, actor, 'sig_1', {
      event: 'copied',
      surface: 'header',
    });

    expect(result).toEqual(ok(null));
    expect(getSignupRowForOrganizer).toHaveBeenCalledWith(db, actor, 'sig_1');
    expect(recordActivityBestEffort).toHaveBeenCalledWith(db, {
      signupId: 'sig_1',
      workspaceId: 'ws_mine',
      actor: { actorId: 'org_1', actorType: 'organizer' },
      eventType: 'signup.link_copied',
      payload: { surface: 'header', status: 'open' },
    });
  });

  it('records a share event with the loaded signup status', async () => {
    getSignupRowForOrganizer.mockResolvedValue(ok({ workspaceId: 'ws_mine', status: 'draft' }));

    const result = await recordSignupLinkEvent(db, actor, 'sig_1', {
      event: 'shared',
      surface: 'qr_code',
    });

    expect(result).toEqual(ok(null));
    expect(recordActivityBestEffort).toHaveBeenCalledWith(db, {
      signupId: 'sig_1',
      workspaceId: 'ws_mine',
      actor: { actorId: 'org_1', actorType: 'organizer' },
      eventType: 'signup.link_shared',
      payload: { surface: 'qr_code', status: 'draft' },
    });
  });

  it('returns not_found when getSignupRowForOrganizer does not find a live signup', async () => {
    getSignupRowForOrganizer.mockResolvedValue(err(serviceError('not_found', 'signup not found')));

    const result = await recordSignupLinkEvent(db, actor, 'sig_missing', {
      event: 'copied',
      surface: 'share_panel',
    });

    expect(result).toEqual(err(serviceError('not_found', 'signup not found')));
    expect(recordActivityBestEffort).not.toHaveBeenCalled();
  });

  it('propagates forbidden from getSignupRowForOrganizer without recording activity', async () => {
    getSignupRowForOrganizer.mockRejectedValue(
      new ServiceException(serviceError('forbidden', 'not a member of that workspace')),
    );

    await expect(
      recordSignupLinkEvent(db, actor, 'sig_theirs', {
        event: 'copied',
        surface: 'header',
      }),
    ).rejects.toThrow(/not a member/);
    expect(recordActivityBestEffort).not.toHaveBeenCalled();
  });
});
