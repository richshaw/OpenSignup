import { describe, expect, it } from 'vitest';
import type { ServiceError } from '@/lib/errors';
import { everyIdOnceError } from './reorder-ids';

describe('everyIdOnceError', () => {
  describe.each(['slot', 'field'] as const)('for %ss', (noun) => {
    it('takes every id in any order, and no ids when there are none', () => {
      expect(everyIdOnceError(['c', 'a', 'b'], ['a', 'b', 'c'], noun)).toBeNull();
      expect(everyIdOnceError([], [], noun)).toBeNull();
    });

    it.each([
      { problem: 'missing', sent: ['b'], ids: ['a', 'c'] },
      { problem: 'unknown', sent: ['a', 'z', 'b', 'c', 'y'], ids: ['z', 'y'] },
      { problem: 'duplicates', sent: ['a', 'b', 'b', 'c', 'a'], ids: ['b', 'a'] },
    ])('lists only the $problem ids when nothing else is wrong', ({ problem, sent, ids }) => {
      expect(everyIdOnceError(sent, ['a', 'b', 'c'], noun)?.details).toStrictEqual({
        reason: noun === 'slot' ? 'slot_ids_mismatch' : 'field_ids_mismatch',
        [problem]: ids,
      });
    });
  });

  // Neither list is in alphabetical order, and the ids repeat in another order
  // than they first come in, so each list in the error can be in one order only.
  const current = ['oak', 'elm', 'fir', 'ash', 'yew'];
  const sent = ['new', 'elm', 'fir', 'fir', 'gone', 'elm', 'new', 'elm'];

  // Keys in the order they go out in, which the JSON check below compares.
  const slotError: ServiceError = {
    code: 'invalid_input',
    message: 'slotIds must list every slot of the signup exactly once',
    field: 'slotIds',
    details: {
      reason: 'slot_ids_mismatch',
      missing: ['oak', 'ash', 'yew'],
      unknown: ['new', 'gone'],
      duplicates: ['fir', 'elm', 'new'],
    },
    suggestion:
      'call get_signup to see the ids of its slots, then send every one of them once, in the order you want them shown',
  };
  const fieldError: ServiceError = {
    code: 'invalid_input',
    message: 'fieldIds must list every field of the signup exactly once',
    field: 'fieldIds',
    details: {
      reason: 'field_ids_mismatch',
      missing: ['oak', 'ash', 'yew'],
      unknown: ['new', 'gone'],
      duplicates: ['fir', 'elm', 'new'],
    },
    suggestion:
      'call get_signup to see the ids of its fields, then send every one of them once, in the order you want them shown',
  };

  it.each([
    ['slot', slotError],
    ['field', fieldError],
  ] as const)('names everything wrong with a list of %s ids at once', (noun, expected) => {
    const error = everyIdOnceError(sent, current, noun);
    expect(error).toStrictEqual(expected);
    expect(JSON.stringify(error)).toBe(JSON.stringify(expected));
  });
});
