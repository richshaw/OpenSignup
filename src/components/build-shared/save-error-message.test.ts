import { describe, expect, it } from 'vitest';
import { fromZodError, type ErrorCode } from '@/lib/errors';
import { ERROR_CODES } from '@/lib/testing/error-codes';
import { SIGNUP_INPUT_REASONS, SignupUpdateInputSchema } from '@/schemas/signups';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import { everyIdOnceError } from '@/services/reorder-ids';
import { validateSlotValues } from '@/services/slot-fields';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import { saveErrorMessage, signedUpOn } from './save-error-message';
import type { SaveError } from './useBuildState';

const errors = getTestTranslator('organizer.errors');

/** What the rail says for `error` in English, from the catalog. */
const said = (error: SaveError) =>
  saveErrorMessage(error, { build: getTestTranslator('organizer.build'), errors });

/** A refusal as the rail keeps it: the envelope without its `message` and `suggestion`. */
function kept({ code, details }: SaveError & { message?: string }): SaveError {
  return {
    code,
    ...(details !== undefined ? { details } : {}),
  };
}

const dateField: SlotFieldDefinition = {
  id: 'fld_date',
  ref: 'date',
  label: 'Date',
  fieldType: 'date',
  sortOrder: 0,
  config: { fieldType: 'date' },
};

describe('saveErrorMessage', () => {
  // Where the service's refusal can be made without a database, the rail's
  // words are checked against its `message`: the English the rail showed
  // before it worded refusals itself.
  it('words each refusal the services make as the rail read before', () => {
    const title = SignupUpdateInputSchema.safeParse({ title: ' ' });
    if (title.success) throw new Error('a blank title parsed');
    const titleTooShort = fromZodError(title.error, SIGNUP_INPUT_REASONS);
    const slots = everyIdOnceError(['a'], ['a', 'b'], 'slot');
    const fields = everyIdOnceError(['a'], ['a', 'b'], 'field');
    if (!slots || !fields) throw new Error('a short list passed');

    expect(said(kept(titleTooShort))).toBe(titleTooShort.message);
    expect(said(kept(slots))).toBe(
      "The slots changed in another window, so your move wasn't saved. Drag it again.",
    );
    expect(said(kept(fields))).toBe(
      "The fields changed in another window, so your move wasn't saved. Drag it again.",
    );
  });

  // Three are worded for organizers, where the server's English, which API
  // callers keep, was worded for developers (#944).
  it('words the 1900 floor for organizers, without the date field’s ref', () => {
    const early = validateSlotValues([dateField], { date: '1899-12-31' });
    if (early.ok) throw new Error('1899 passed');
    expect(early.error.message).toBe('"date" must be a date in 1900 or later');
    expect(said(kept(early.error))).toBe('Dates must be in 1900 or later.');
    // It names no field, so it needs none.
    expect(said({ code: 'invalid_input', details: { reason: 'date_too_early' } })).toBe(
      'Dates must be in 1900 or later.',
    );
  });

  // These are refused inside a transaction; organizer-reasons.db.test.ts pins
  // the server's messages ("capacity (1) is less than active quantity (2)",
  // "change would invalidate existing slot values").
  it.each([
    [1, '1 spot is already taken. Set this slot to 1 or more.'],
    [2, '2 spots are already taken. Set this slot to 2 or more.'],
    [1234, '1234 spots are already taken. Set this slot to 1234 or more.'],
  ])('words a slot set below %i spots taken for organizers', (taken, words) => {
    expect(
      said({
        code: 'conflict',
        details: { reason: 'capacity_below_taken', taken },
      }),
    ).toBe(words);
  });

  it('words a field change its slots’ values don’t fit for organizers', () => {
    expect(
      said({ code: 'conflict', details: { reason: 'invalidates_slot_values', count: 1 } }),
    ).toBe("Some slots have values that don't fit this change. Change those first.");
  });

  it('gives a reason whose words lack their value the line for its code', () => {
    expect(
      said({
        code: 'conflict',
        details: { reason: 'capacity_below_taken' },
      }),
    ).toBe('Reload to see the latest changes.');
  });

  it('gives every other refusal the line for its code, whatever its message said', () => {
    for (const code of ERROR_CODES) expect(said({ code })).toBe(errors(`code.${code}`));
    // A deleted slot people hold, which a slot's Delete asks about instead
    // (`signedUpOn`), so the rail never meets it.
    expect(
      said({
        code: 'conflict',
        details: { reason: 'slot_has_signups', filled: 2 },
      }),
    ).toBe('Reload to see the latest changes.');
    // A participant's reason, or one the tab doesn't know.
    expect(said({ code: 'invalid_input', details: { reason: 'quantity_too_large' } })).toBe(
      "Some values weren't accepted.",
    );
  });

  it('gives a code the catalog doesn’t know the line for internal', () => {
    expect(said({ code: 'teapot' as ErrorCode })).toBe('Save failed.');
  });

  it('takes every line from the catalog, in the translators’ language', () => {
    const swedish = {
      build: getStandInTranslator('sv', 'organizer.build'),
      errors: getStandInTranslator('sv', 'organizer.errors'),
    };
    const cases: [SaveError, string][] = [
      [
        { code: 'invalid_input', details: { reason: 'title_too_short' } },
        'organizer.errors.titleTooShort in sv',
      ],
      [
        { code: 'invalid_input', details: { reason: 'date_too_early' } },
        'organizer.build.refusal.dateTooEarly in sv',
      ],
      [
        { code: 'invalid_input', details: { reason: 'slot_ids_mismatch' } },
        'organizer.build.refusal.slotsMoved in sv',
      ],
      [
        { code: 'invalid_input', details: { reason: 'field_ids_mismatch' } },
        'organizer.build.refusal.fieldsMoved in sv',
      ],
      [
        { code: 'conflict', details: { reason: 'capacity_below_taken', taken: 2 } },
        'organizer.build.refusal.capacityBelowTaken in sv',
      ],
      [
        { code: 'conflict', details: { reason: 'invalidates_slot_values' } },
        'organizer.build.refusal.invalidatesSlotValues in sv',
      ],
      [{ code: 'forbidden' }, 'organizer.errors.code.forbidden in sv'],
    ];
    for (const [error, words] of cases) expect(saveErrorMessage(error, swedish)).toBe(words);
  });
});

describe('signedUpOn', () => {
  it('reads the spots a slot_has_signups refusal counts', () => {
    expect(
      signedUpOn({ code: 'conflict', details: { reason: 'slot_has_signups', filled: 3 } }),
    ).toBe(3);
  });

  it('is null for any other refusal, or one without a count', () => {
    expect(signedUpOn({ code: 'conflict', details: { reason: 'slot_has_signups' } })).toBeNull();
    expect(
      signedUpOn({ code: 'conflict', details: { reason: 'capacity_below_taken', taken: 2 } }),
    ).toBeNull();
    expect(signedUpOn({ code: 'forbidden' })).toBeNull();
  });
});
