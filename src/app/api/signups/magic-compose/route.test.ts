import { describe, expect, it } from 'vitest';
import type { MagicComposeError, MagicComposeErrorCode } from '@/lib/magic-compose/llm-client';
import type { MagicComposeDraft } from '@/lib/magic-compose/prompt';
import { magicComposeToTemplate } from '@/lib/magic-compose/to-template';
import { magicComposeFailure, requestCancelled } from './errors';
import { buildDraftPreview } from './preview';

const CASES: Array<{ code: MagicComposeErrorCode; expectedHttp: number; expectedCode: string }> = [
  { code: 'rate_limited', expectedHttp: 429, expectedCode: 'rate_limited' },
  { code: 'aborted', expectedHttp: 500, expectedCode: 'internal' },
  { code: 'timeout', expectedHttp: 500, expectedCode: 'internal' },
  { code: 'upstream', expectedHttp: 500, expectedCode: 'internal' },
  { code: 'invalid_json', expectedHttp: 500, expectedCode: 'internal' },
  { code: 'schema_mismatch', expectedHttp: 500, expectedCode: 'internal' },
];

describe('magicComposeFailure codes and messages', () => {
  it.each(CASES)('maps $code → ServiceError code $expectedCode', ({ code, expectedCode }) => {
    const error: MagicComposeError = { code, message: 'x' };
    const mapped = magicComposeFailure(error);
    expect(mapped.code).toBe(expectedCode);
    expect(mapped.message).toEqual(expect.any(String));
    expect(mapped.message.length).toBeGreaterThan(0);
  });

  it('aborted is classified as internal, not invalid_input', () => {
    const mapped = magicComposeFailure({ code: 'aborted', message: 'cancelled' });
    expect(mapped.code).not.toBe('invalid_input');
    expect(mapped.code).toBe('internal');
  });

  it('timeout tells the organizer what they can do, not how to configure the server', () => {
    const mapped = magicComposeFailure({ code: 'timeout', message: 'x' });
    expect(mapped.message).toBe('AI drafting timed out. Try a simpler prompt.');
    expect(mapped.message).not.toMatch(/LLM_TIMEOUT_MS/);
  });

  it('distinguishes a 401/403 upstream as an API-key problem', () => {
    const mapped = magicComposeFailure({ code: 'upstream', message: 'x', status: 401 });
    expect(mapped.message).toMatch(/LLM_API_KEY/);
  });

  it('distinguishes a 5xx upstream as provider unavailability', () => {
    const mapped = magicComposeFailure({ code: 'upstream', message: 'x', status: 503 });
    expect(mapped.message).toMatch(/unavailable/i);
    expect(mapped.message).toMatch(/503/);
  });

  it('keeps invalid_json and schema_mismatch messages distinct', () => {
    const a = magicComposeFailure({ code: 'invalid_json', message: 'x' });
    const b = magicComposeFailure({ code: 'schema_mismatch', message: 'x' });
    expect(a.message).not.toBe(b.message);
  });

  it('threads retryAfterSeconds into details on rate_limited', () => {
    const mapped = magicComposeFailure({
      code: 'rate_limited',
      message: 'x',
      retryAfterSeconds: 12,
    });
    expect(mapped.details?.retryAfterSeconds).toBe(12);
    expect(mapped.message).toMatch(/12s/);
  });

  it('omits retryAfterSeconds on rate_limited without one', () => {
    expect(magicComposeFailure({ code: 'rate_limited', message: 'x' }).details).toEqual({
      llmErrorCode: 'rate_limited',
    });
  });

  it('keeps retryAfterSeconds to rate_limited', () => {
    expect(
      magicComposeFailure({ code: 'upstream', message: 'x', status: 502, retryAfterSeconds: 30 })
        .details,
    ).toEqual({ llmErrorCode: 'upstream', upstreamStatus: 502 });
  });

  it('adds upstreamStatus to an upstream error only when the provider gave one', () => {
    expect(magicComposeFailure({ code: 'upstream', message: 'x' }).details).toEqual({
      llmErrorCode: 'upstream',
    });
    expect(magicComposeFailure({ code: 'upstream', message: 'x', status: 400 }).details).toEqual({
      llmErrorCode: 'upstream',
      upstreamStatus: 400,
    });
  });
});

describe('magicComposeFailure', () => {
  it('puts the provider error code, retry-after and HTTP status in details, in that order', () => {
    const reply = magicComposeFailure({
      code: 'rate_limited',
      message: 'x',
      status: 429,
      retryAfterSeconds: 30,
    });
    expect(reply.code).toBe('rate_limited');
    expect(reply.message).toBe('AI provider is rate limiting requests. Try again in 30s.');
    expect(reply.details).toEqual({
      llmErrorCode: 'rate_limited',
      retryAfterSeconds: 30,
      upstreamStatus: 429,
    });
    expect(Object.keys(reply.details ?? {})).toEqual([
      'llmErrorCode',
      'retryAfterSeconds',
      'upstreamStatus',
    ]);
  });

  it('leaves upstreamStatus out when the provider gave none', () => {
    expect(magicComposeFailure({ code: 'timeout', message: 'x' }).details).toEqual({
      llmErrorCode: 'timeout',
    });
  });

  it('words a cancelled draft the same as the cancelled reply the route sends itself', () => {
    const { code, message } = magicComposeFailure({ code: 'aborted', message: 'x' });
    expect({ code, message }).toEqual(requestCancelled());
    expect(requestCancelled()).toEqual({ code: 'internal', message: 'request cancelled' });
  });
});

describe('buildDraftPreview', () => {
  const CANNED: MagicComposeDraft = {
    title: 'U9 snack duty, Spring',
    description: 'Two families per game.',
    fields: [
      { ref: 'date', label: 'Date', fieldType: 'date' },
      { ref: 'opponent', label: 'Opponent', fieldType: 'text' },
    ],
    slots: [
      { values: { date: '2026-04-25', opponent: 'Hawks' }, capacity: 2 },
      { values: { date: '2026-05-02', opponent: 'Foxes' }, capacity: 2 },
    ],
  };

  it('returns title, description, post-coerced fields and slots', () => {
    const { template } = magicComposeToTemplate(CANNED);
    const preview = buildDraftPreview(CANNED, template);

    expect(preview.title).toBe('U9 snack duty, Spring');
    expect(preview.description).toBe('Two families per game.');
    expect(preview.fields).toEqual([
      { ref: 'date', label: 'Date', fieldType: 'date' },
      { ref: 'opponent', label: 'Opponent', fieldType: 'text' },
    ]);
    expect(preview.slots).toHaveLength(2);
    expect(preview.slots[0]).toEqual({
      values: { date: '2026-04-25', opponent: 'Hawks' },
      capacity: 2,
    });
  });

  it('inherits the converter strip of stray value keys (preview matches build view)', () => {
    const draft: MagicComposeDraft = {
      ...CANNED,
      slots: [{ values: { date: '2026-04-25', stray: 'nope' }, capacity: 1 }],
    };
    const { template } = magicComposeToTemplate(draft);
    const preview = buildDraftPreview(draft, template);
    expect(preview.slots[0]?.values).toEqual({ date: '2026-04-25' });
    expect(preview.slots[0]?.values).not.toHaveProperty('stray');
  });

  it('preserves null capacity as null (unlimited)', () => {
    const draft: MagicComposeDraft = {
      ...CANNED,
      slots: [{ values: { date: '2026-04-25', opponent: 'Hawks' }, capacity: null }],
    };
    const { template } = magicComposeToTemplate(draft);
    const preview = buildDraftPreview(draft, template);
    expect(preview.slots[0]?.capacity).toBeNull();
  });

  it('coerces invalid date values to absent values (preview reflects what build view sees)', () => {
    const draft: MagicComposeDraft = {
      ...CANNED,
      slots: [{ values: { date: 'not-a-date', opponent: 'Hawks' }, capacity: 1 }],
    };
    const { template } = magicComposeToTemplate(draft);
    const preview = buildDraftPreview(draft, template);
    expect(preview.slots[0]?.values).not.toHaveProperty('date');
    expect(preview.slots[0]?.values.opponent).toBe('Hawks');
  });
});
