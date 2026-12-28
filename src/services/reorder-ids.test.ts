import { describe, expect, it } from 'vitest';
import type { ServiceError } from '@/lib/errors';
import { everyIdOnceError } from './reorder-ids';

describe('everyIdOnceError', () => {
  // Not in alphabetical order, so a list that came out sorted would show.
  const current = ['oak', 'elm', 'fir', 'ash', 'yew'];

  describe.each(['slot', 'field'] as const)('for %ss', (noun) => {
    it.each([
      ['as they were', ['oak', 'elm', 'fir', 'ash', 'yew']],
      ['back to front', ['yew', 'ash', 'fir', 'elm', 'oak']],
      ['with one moved up', ['oak', 'ash', 'elm', 'fir', 'yew']],
    ])('takes all of them %s', (_order, sent) => {
      expect(everyIdOnceError(sent, current, noun)).toBeNull();
    });

    it('takes an empty list when there are none', () => {
      expect(everyIdOnceError([], [], noun)).toBeNull();
    });

    it.each([
      { problem: 'missing', sent: ['yew', 'fir', 'elm'], ids: ['oak', 'ash'] },
      { problem: 'unknown', sent: ['box', ...current, 'bay'], ids: ['box', 'bay'] },
      { problem: 'duplicates', sent: [...current, 'yew', 'elm'], ids: ['yew', 'elm'] },
    ])('lists only the $problem ids when nothing else is wrong', ({ problem, sent, ids }) => {
      expect(everyIdOnceError(sent, current, noun)?.details).toStrictEqual({
        reason: noun === 'slot' ? 'slot_ids_mismatch' : 'field_ids_mismatch',
        [problem]: ids,
      });
    });
  });

  // The ids repeat in another order than they first come in, so each list in the
  // error can be in one order only.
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
