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
      message: 'One person can take up to 2 spots on this signup, and you already have that many.',
      suggestion:
        'To take this one, give back or cancel a spot using the link in your confirmation email.',
    });
    expect(limitMessage(over(1, 0), 'join', t)?.message).toBe(
      'One person can take up to 1 spot on this signup, and you already have that many.',
    );
  });

  it('says how many more they can take', () => {
    expect(limitMessage(over(3, 1), 'join', t)).toEqual({
      message: 'You can take 1 more spot on this signup.',
      suggestion: 'Ask for 1 instead.',
    });
    expect(limitMessage(over(5, 3), 'join', t)).toEqual({
      message: 'You can take 3 more spots on this signup.',
      suggestion: 'Ask for 3 or fewer.',
    });
  });
});

describe('limitMessage on the edit page', () => {
  // `remaining` there is the most this sign-up may hold, its own spots included.
  it('says no more can be added when this sign-up can hold 1 or none', () => {
    const copy = {
      message: "One person can take up to 2 spots on this signup, so you can't add more here.",
      suggestion: 'Keep the number you have.',
    };
    expect(limitMessage(over(2, 1), 'change', t)).toEqual(copy);
    expect(limitMessage(over(2, 0), 'change', t)).toEqual(copy);
  });

  it('says the most this sign-up can hold', () => {
    expect(limitMessage(over(4, 3), 'change', t)).toEqual({
      message: 'One person can take up to 4 spots on this signup, so you can have at most 3 here.',
      suggestion: 'Ask for 3 or fewer.',
    });
  });
});

describe('limitMessage in Swedish', () => {
  it('words each form', () => {
    expect(limitMessage(over(2, 0), 'join', sv)).toEqual({
      message:
        'En person kan ha högst 2 platser på den här anmälningslistan, och du har redan nått gränsen.',
      suggestion:
        'Vill du ha det här, använd länken i bekräftelsemejlet för att lämna tillbaka en plats eller avboka.',
    });
    expect(limitMessage(over(3, 1), 'join', sv)).toEqual({
      message: 'Du kan ha 1 plats till på den här anmälningslistan.',
      suggestion: 'Välj 1 i stället.',
    });
    expect(limitMessage(over(5, 3), 'join', sv)?.message).toBe(
      'Du kan ha 3 platser till på den här anmälningslistan.',
    );
    expect(limitMessage(over(1, 0), 'change', sv)).toEqual({
      message:
        'En person kan ha högst 1 plats på den här anmälningslistan, så du kan inte lägga till fler här.',
      suggestion: 'Behåll det antal du har.',
    });
    expect(limitMessage(over(4, 3), 'change', sv)).toEqual({
      message:
        'En person kan ha högst 4 platser på den här anmälningslistan, så du kan ha högst 3 här.',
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
      message: say('limit.cantAdd'),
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
