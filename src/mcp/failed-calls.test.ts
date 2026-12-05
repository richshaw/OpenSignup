import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serviceError } from '@/lib/errors';
import { RateLimits } from '@/lib/rate-limit';
import { unitContext } from './testing/fixtures';
import { failedCallPayload, recordFailedCall } from './failed-calls';

const charge = vi.fn(async (..._args: unknown[]): Promise<number | null> => null);
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, chargeRateLimit: (...a: unknown[]) => charge(...a) };
});
const record = vi.fn(async (..._args: unknown[]) => {});
vi.mock('@/lib/activity', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/activity')>();
  return { ...actual, recordActivity: (...a: unknown[]) => record(...a) };
});
const warn = vi.fn();
vi.mock('@/lib/log', () => ({ log: { warn: (...a: unknown[]) => warn(...a) } }));

beforeEach(() => {
  charge.mockReset();
  charge.mockResolvedValue(null);
  record.mockReset();
  record.mockResolvedValue(undefined);
  warn.mockReset();
});

describe('failedCallPayload', () => {
  it('keeps the tool, the code and the reason', () => {
    expect(
      failedCallPayload(
        'create_signup',
        serviceError('invalid_input', 'Title is too short', {
          details: { reason: 'title_too_short' },
        }),
      ),
    ).toEqual({ tool: 'create_signup', code: 'invalid_input', reason: 'title_too_short' });
  });

  it('drops message, suggestion, field, received and every other key of details', () => {
    const error = serviceError('invalid_input', 'Slot value "Bake sale at 9" is not a date', {
      field: 'slots.0.values.when',
      received: 'Bake sale at 9',
      expected: 'YYYY-MM-DD',
      suggestion: 'Send "when" as YYYY-MM-DD, not "Bake sale at 9".',
      details: {
        reason: 'date_too_early',
        ref: 'when',
        email: 'pat@example.com',
        title: 'Bake sale',
      },
    });
    const payload = failedCallPayload('add_slots', error);
    expect(payload).toEqual({ tool: 'add_slots', code: 'invalid_input', reason: 'date_too_early' });
    for (const leak of ['Bake sale', 'pat@example.com', 'slots.0', 'YYYY', 'when']) {
      expect(JSON.stringify(payload)).not.toContain(leak);
    }
  });

  it('leaves the reason out when the error has none', () => {
    const payload = failedCallPayload(
      'get_signup',
      serviceError('not_found', 'signup sig_x not found', { details: { signupId: 'sig_x' } }),
    );
    expect(payload).toEqual({ tool: 'get_signup', code: 'not_found' });
    expect(Object.keys(payload)).not.toContain('reason');
  });

  it('leaves out a reason that is not a string', () => {
    const error = serviceError('internal', 'x', {
      details: { reason: { nested: 'pat@example.com' } as never },
    });
    expect(failedCallPayload('t', error)).toEqual({ tool: 't', code: 'internal' });
  });
});

describe('recordFailedCall', () => {
  const ctx = unitContext();
  const error = serviceError('forbidden', 'viewers cannot write', { field: 'workspaceId' });

  it('charges the organizer’s cap, then records the payload as the connected app', async () => {
    await recordFailedCall(ctx, 'create_signup', error);
    expect(charge).toHaveBeenCalledWith(ctx.db, RateLimits.mcpFailedCallsPerOrganizer, 'org_1');
    expect(record).toHaveBeenCalledWith(ctx.db, {
      actor: { actorId: 'org_1', actorType: 'organizer', clientId: 'c' },
      eventType: 'mcp.call_failed',
      payload: { tool: 'create_signup', code: 'forbidden' },
    });
    expect(charge.mock.invocationCallOrder[0]).toBeLessThan(record.mock.invocationCallOrder[0]!);
  });

  it('records nothing once the organizer is past the cap', async () => {
    charge.mockResolvedValue(1200);
    await recordFailedCall(ctx, 'create_signup', error);
    expect(record).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs and swallows a failed charge or insert', async () => {
    charge.mockRejectedValueOnce(new Error('rate limit table gone'));
    await expect(recordFailedCall(ctx, 'create_signup', error)).resolves.toBeUndefined();
    record.mockRejectedValueOnce(new Error('activity table gone'));
    await expect(recordFailedCall(ctx, 'create_signup', error)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ eventType: 'mcp.call_failed' });
  });

  it('caps the organizer at RateLimits.mcpFailedCallsPerOrganizer, 60 an hour', () => {
    expect(RateLimits.mcpFailedCallsPerOrganizer).toEqual({
      bucket: 'mcp.failed_calls',
      max: 60,
      windowSeconds: 3600,
    });
  });
});
