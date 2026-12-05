import { describe, expect, it } from 'vitest';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import { getTranslator } from '@/i18n/translator';
import { limitMessage } from './limit-message';

const t = getTestTranslator('participant.errors');
/** The Swedish catalog, failing the test on a missing key. */
const sv = getTranslator('sv', 'participant.errors', {
  onError: (error) => {
    throw error;
  },
});

const over = (limit: unknown, remaining: unknown) => ({
  code: 'conflict',
  details: { reason: 'spots_per_participant', limit, remaining },
});

describe('limitMessage on the sign-up sheet', () => {
  it('says the person has reached the limit, and how to make room', () => {
    expect(limitMessage(over(2, 0), 'join', t)).toEqual({
      message: "You've reached the limit of 2 spots per person.",
      suggestion: 'To take this one, free up a spot using the link in your confirmation email.',
    });
    expect(limitMessage(over(1, 0), 'join', t)?.message).toBe(
      "You've reached the limit of 1 spot per person.",
    );
  });

  it('says the limit and how many more they can take', () => {
    expect(limitMessage(over(3, 1), 'join', t)).toEqual({
      message: 'The limit is 3 spots per person, so you can take 1 more.',
      suggestion: 'Ask for 1 instead.',
    });
    expect(limitMessage(over(5, 3), 'join', t)).toEqual({
      message: 'The limit is 5 spots per person, so you can take 3 more.',
      suggestion: 'Ask for 3 or fewer.',
    });
  });
});

describe('limitMessage on the edit page', () => {
  // `remaining` there is the most this sign-up may hold, its own spots included.
  it('says the person is at the limit when this sign-up can hold 1 or none', () => {
    const copy = {
      message: "You've reached the limit of 2 spots per person.",
      suggestion: 'Keep the number you have.',
    };
    expect(limitMessage(over(2, 1), 'change', t)).toEqual(copy);
    expect(limitMessage(over(2, 0), 'change', t)).toEqual(copy);
  });

  it('says the most this sign-up can hold', () => {
    expect(limitMessage(over(4, 3), 'change', t)).toEqual({
      message: 'The limit is 4 spots per person, so you can have at most 3 here.',
      suggestion: 'Ask for 3 or fewer.',
    });
  });
});

describe('limitMessage in Swedish', () => {
  it('words each form', () => {
    expect(limitMessage(over(2, 0), 'join', sv)).toEqual({
      message: 'Du har nått gränsen på 2 platser per person.',
      suggestion: 'Vill du ha det här, använd länken i bekräftelsemejlet för att frigöra en plats.',
    });
    expect(limitMessage(over(3, 1), 'join', sv)).toEqual({
      message: 'Gränsen är 3 platser per person, så du kan ha 1 till.',
      suggestion: 'Välj 1 i stället.',
    });
    expect(limitMessage(over(5, 3), 'join', sv)?.message).toBe(
      'Gränsen är 5 platser per person, så du kan ha 3 till.',
    );
    expect(limitMessage(over(1, 0), 'change', sv)).toEqual({
      message: 'Du har nått gränsen på 1 plats per person.',
      suggestion: 'Behåll det antal du har.',
    });
    expect(limitMessage(over(4, 3), 'change', sv)).toEqual({
      message: 'Gränsen är 4 platser per person, så du kan ha högst 3 här.',
      suggestion: 'Välj 3 eller färre.',
    });
  });
});

describe('limitMessage in the signup’s language', () => {
  const other = getStandInTranslator(OTHER_LOCALE, 'participant.errors');
  const say = (key: string) => `participant.errors.${key} in ${OTHER_LOCALE}`;

  it('takes every line from the translator it is given', () => {
    expect(limitMessage(over(2, 0), 'join', other)).toEqual({
      message: say('limit.reached'),
      suggestion: say('limit.giveBack'),
    });
    expect(limitMessage(over(3, 2), 'join', other)).toEqual({
      message: say('limit.more'),
      suggestion: say('capacity.askForOrFewer'),
    });
    expect(limitMessage(over(2, 1), 'change', other)).toEqual({
      message: say('limit.reached'),
      suggestion: say('keepNumber'),
    });
    expect(limitMessage(over(4, 3), 'change', other)).toEqual({
      message: say('limit.atMost'),
      suggestion: say('capacity.askForOrFewer'),
    });
  });
});

describe('limitMessage fallbacks', () => {
  it('returns null for any other error', () => {
    expect(limitMessage({ code: 'conflict' }, 'join', t)).toBeNull();
    expect(
      limitMessage({ code: 'conflict', details: { limit: 2, remaining: 0 } }, 'join', t),
    ).toBeNull();
    expect(
      limitMessage(
        {
          code: 'capacity_full',
          details: { reason: 'spots_per_participant', limit: 2, remaining: 0 },
        },
        'join',
        t,
      ),
    ).toBeNull();
    expect(limitMessage(null, 'change', t)).toBeNull();
  });

  it('returns null when the numbers are missing or not numbers', () => {
    expect(limitMessage(over(undefined, 0), 'join', t)).toBeNull();
    expect(limitMessage(over(2, '0'), 'join', t)).toBeNull();
    expect(limitMessage(over(Number.NaN, 1), 'change', t)).toBeNull();
  });
});
