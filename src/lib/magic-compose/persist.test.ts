import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import type { Actor } from '@/lib/policy';
import { createSignup } from '@/services/signups';
import { persistDraft } from './persist';
import { FullDraftSchema } from './prompt';

vi.mock('@/services/signups', () => ({ createSignup: vi.fn() }));

const actor: Actor = { kind: 'anonymous' };

async function strictSuggestion(values: Record<string, string>, fieldType: 'date' | 'time') {
  const draft = FullDraftSchema.parse({
    title: 'Bake sale',
    fields: [{ ref: fieldType, label: 'When', fieldType }],
    slots: [{ values }],
  });
  const r = await persistDraft({} as Db, actor, 'ws_test', draft, {
    strict: true,
    organizer: { locale: null },
  });
  expect(r.ok).toBe(false);
  if (r.ok) throw new Error('expected a refusal');
  expect(r.error.code).toBe('invalid_input');
  return r.error.suggestion ?? '';
}

describe('persistDraft, strict', () => {
  it('names the year rule when it refuses a date before 1900', async () => {
    const suggestion = await strictSuggestion({ date: '1850-05-01' }, 'date');
    expect(suggestion).toBe(
      'slot 1 "date" must be a real ISO date like 2026-10-03, in 1900 or later.',
    );
    expect(createSignup).not.toHaveBeenCalled();
  });

  it('says a date must be a real one when it refuses a day that does not exist', async () => {
    const suggestion = await strictSuggestion({ date: '2026-02-30' }, 'date');
    expect(suggestion).toContain('must be a real ISO date');
  });

  it('says how a time is written when it refuses one', async () => {
    const suggestion = await strictSuggestion({ time: 'noon' }, 'time');
    expect(suggestion).toBe(
      'slot 1 "time" must be a 24-hour time as HH:MM, or HH:MM-HH:MM for a start and end time, like 14:30 or 09:00-12:00.',
    );
  });
});
