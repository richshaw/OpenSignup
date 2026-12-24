import { describe, expect, it } from 'vitest';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import { conflictMessage } from './conflict-message';

const t = getTestTranslator('participant.errors');
const other = getStandInTranslator(OTHER_LOCALE, 'participant.errors');

// What `commitToSlot` sends for a second sign-up by the same email.
const alreadyCommitted = {
  code: 'conflict',
  message: 'you already committed to this slot',
  details: { commitmentId: 'com_123' },
};

// What the edit link's save or cancel sends for a sign-up that has ended
// some other way than a cancel, and for a link that doesn't open it.
const notActive = {
  code: 'conflict',
  message: 'commitment is not active',
  details: { status: 'no_show' },
};
const badToken = { code: 'forbidden', message: 'invalid edit token' };

// What a site that holds sign-ups makes the server say: a second sign-up by
// an email that already holds a place there, or a change to a held place, and
// a move to a slot where the place would start held.
const held = { code: 'conflict', message: 'Server words', details: { reason: 'held' } };
const wouldBeHeld = {
  code: 'conflict',
  message: 'Server words',
  details: { reason: 'would_be_held' },
};

describe('conflictMessage', () => {
  it('says they are already signed up, and points to the confirmation email', () => {
    expect(conflictMessage(alreadyCommitted, 'join', t)).toStrictEqual({
      message: "You're already signed up for this slot.",
      suggestion: 'Use the link in your confirmation email to change or cancel.',
    });
  });

  // Anyone who knows an email address could otherwise take over that
  // person's sign-up.
  it('never carries the existing commitment, or a link to it', () => {
    expect(JSON.stringify(conflictMessage(alreadyCommitted, 'join', t))).not.toMatch(
      /com_123|\/c\/|http/,
    );
  });

  it('says on the edit page that the spot can no longer be changed, for an ended sign-up or a refused link', () => {
    const cantChange = {
      message: "This spot can't be changed any more.",
      suggestion: 'Reload the page to see what has changed.',
    };
    expect(conflictMessage(notActive, 'change', t)).toStrictEqual(cantChange);
    expect(conflictMessage(badToken, 'change', t)).toStrictEqual(cantChange);
  });

  // No email has gone out for a held place, so the lines can't point to one.
  it('says a place is already held for the email, and where to find it', () => {
    expect(conflictMessage(held, 'join', t)).toStrictEqual({
      message: 'A spot is already held for this email.',
      suggestion: 'Go back to the browser you signed up in, or try again later.',
    });
  });

  it('says on the edit page that a held place can change once it is final', () => {
    expect(conflictMessage(held, 'change', t)).toStrictEqual({
      message: 'You can change this once your spot is final.',
    });
  });

  it('says how to get a slot nobody can move to, whichever page asked', () => {
    for (const context of ['join', 'change'] as const) {
      expect(conflictMessage(wouldBeHeld, context, t)).toStrictEqual({
        message: "You can't move to this slot.",
        suggestion: 'Sign up for it on its own, then cancel this spot.',
      });
    }
  });

  it('takes its lines from the translator it is given', () => {
    expect(conflictMessage(alreadyCommitted, 'join', other)).toStrictEqual({
      message: `participant.errors.conflict.message in ${OTHER_LOCALE}`,
      suggestion: `participant.errors.conflict.suggestion in ${OTHER_LOCALE}`,
    });
    expect(conflictMessage(badToken, 'change', other)).toStrictEqual({
      message: `participant.errors.conflict.change in ${OTHER_LOCALE}`,
      suggestion: `participant.errors.gone.suggestion in ${OTHER_LOCALE}`,
    });
    expect(conflictMessage(held, 'join', other)).toStrictEqual({
      message: `participant.errors.held.message in ${OTHER_LOCALE}`,
      suggestion: `participant.errors.held.suggestion in ${OTHER_LOCALE}`,
    });
    expect(conflictMessage(held, 'change', other)).toStrictEqual({
      message: `participant.errors.held.change in ${OTHER_LOCALE}`,
    });
    expect(conflictMessage(wouldBeHeld, 'change', other)).toStrictEqual({
      message: `participant.errors.wouldBeHeld.message in ${OTHER_LOCALE}`,
      suggestion: `participant.errors.wouldBeHeld.suggestion in ${OTHER_LOCALE}`,
    });
  });

  it('leaves every other error, and none, to the caller', () => {
    for (const context of ['join', 'change'] as const) {
      expect(conflictMessage({ code: 'closed' }, context, t)).toBeNull();
      expect(conflictMessage({ code: 'rate_limited' }, context, t)).toBeNull();
      expect(conflictMessage({}, context, t)).toBeNull();
      expect(conflictMessage(null, context, t)).toBeNull();
      expect(conflictMessage(undefined, context, t)).toBeNull();
    }
    // Signing up can only meet a `forbidden` from a move, which the dialog
    // never asks for: it gets the general copy.
    expect(conflictMessage(badToken, 'join', t)).toBeNull();
  });
});
