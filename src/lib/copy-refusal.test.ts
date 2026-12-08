import { describe, expect, it } from 'vitest';
import { getTestTranslator } from '@/i18n/testing/translator';
import { serviceError } from '@/lib/errors';
import { RateLimits } from '@/lib/rate-limit';
import { DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/lib/signup-limits';
import { copyRefusal, copyRefusalPath, copyTyped } from './copy-refusal';

const windowMinutes = RateLimits.signupCreatePerOrganizer.windowSeconds / 60;

const t = getTestTranslator('organizer.errors');
const SETTINGS = '/app/signups/sig_1/settings';
const CARD = `${SETTINGS}#use-again`;

/** What the card says, and where, after the action refused with `error`. */
function refused(error: Parameters<typeof copyRefusalPath>[1]) {
  const url = new URL(copyRefusalPath(CARD, error), 'https://your-site.example');
  return copyRefusal(t, Object.fromEntries(url.searchParams));
}

/** What the card says after the action refused with `error`. */
const said = (error: Parameters<typeof copyRefusalPath>[1]) => refused(error)?.text ?? null;

/** What the card words a first date that has passed with, as the service sends it. */
const PASSED = serviceError('invalid_input', 'firstDate must be today or later', {
  field: 'firstDate',
  received: '2025-01-04',
  details: { reason: 'first_date_passed' },
});

describe('copyRefusalPath', () => {
  it('goes back to the Run it again card with the code, never the message', () => {
    const path = copyRefusalPath(
      CARD,
      serviceError('forbidden', 'your role cannot modify this workspace'),
    );
    expect(path).toBe(`${SETTINGS}?copyError=forbidden#use-again`);
  });

  it('keeps a too-short title’s reason, and the minutes the quota says to wait', () => {
    expect(
      copyRefusalPath(
        CARD,
        serviceError('invalid_input', 'too short', { details: { reason: 'title_too_short' } }),
      ),
    ).toBe(`${SETTINGS}?copyError=invalid_input&copyReason=title_too_short#use-again`);
    expect(
      copyRefusalPath(
        CARD,
        serviceError('rate_limited', 'too many requests', {
          details: { retryAfterSeconds: 1500, bucket: 'signup.create' },
        }),
      ),
    ).toBe(`${SETTINGS}?copyError=rate_limited&copyWait=25#use-again`);
  });

  it('keeps the reason a first date is refused when it has passed, and no other', () => {
    expect(copyRefusalPath(CARD, PASSED)).toBe(
      `${SETTINGS}?copyError=invalid_input&copyReason=first_date_passed#use-again`,
    );
    const tooEarly = serviceError('invalid_input', 'firstDate must be a date in 1900 or later', {
      field: 'firstDate',
      details: { reason: 'date_too_early' },
    });
    expect(copyRefusalPath(CARD, tooEarly)).toBe(`${SETTINGS}?copyError=invalid_input#use-again`);
  });

  it('keeps the query the page had, and replaces an earlier refusal', () => {
    const back =
      '/app/signups/new?starter=bake-sale&from=%2Fbake-sale&copyError=forbidden&copyWait=9&copyTitle=Old&copyDescription=Old&copyFirstDate=2027-03-06';
    expect(copyRefusalPath(back, serviceError('internal', 'boom'))).toBe(
      '/app/signups/new?starter=bake-sale&from=%2Fbake-sale&copyError=internal',
    );
  });

  // So a copy made after the refusal still says where Run it again was chosen.
  it('keeps where the organizer came from', () => {
    expect(copyRefusalPath(CARD, serviceError('forbidden', 'no'), {}, 'list')).toBe(
      `${SETTINGS}?copyError=forbidden&via=list#use-again`,
    );
    expect(
      copyRefusalPath(CARD, serviceError('forbidden', 'no'), { title: 'Spring' }, 'list'),
    ).toBe(`${SETTINGS}?copyError=forbidden&copyTitle=Spring&via=list#use-again`);
  });
});

describe('copyRefusalPath and copyTyped', () => {
  /** What the card's boxes show after the action refused `typed`. */
  function shownAgain(typed: Parameters<typeof copyRefusalPath>[2]) {
    const path = copyRefusalPath(CARD, serviceError('forbidden', 'no'), typed);
    const url = new URL(path, 'https://your-site.example');
    return copyTyped(Object.fromEntries(url.searchParams));
  }

  it('carries what was typed back to the card, as typed', () => {
    expect(
      copyRefusalPath(CARD, serviceError('forbidden', 'no'), {
        title: 'Snacks & drinks — 2027',
        description: 'Saturdays\nat 9',
        firstDate: '2027-03-06',
      }),
    ).toBe(
      `${SETTINGS}?copyError=forbidden&copyTitle=Snacks+%26+drinks+%E2%80%94+2027&copyDescription=Saturdays%0Aat+9&copyFirstDate=2027-03-06#use-again`,
    );
    expect(
      shownAgain({ title: ' a ', description: ' Bring a chair. ', firstDate: '2027-03-06' }),
    ).toEqual({
      title: ' a ',
      description: ' Bring a chair. ',
      firstDate: '2027-03-06',
    });
    expect(shownAgain({ title: 'Spring' })).toEqual({ title: 'Spring' });
    expect(shownAgain({})).toEqual({});
  });

  // An emptied box is what the organizer typed: the copy would have none.
  it('carries an emptied description back as empty', () => {
    expect(shownAgain({ title: 'Spring', description: '' })).toEqual({
      title: 'Spring',
      description: '',
    });
  });

  // Node refuses a request whose address and headers pass 16 KiB, and the
  // card's next try sends the query twice, in its address and its Referer.
  it('leaves behind a description too long for an address', () => {
    const latin = `${'Bring water, and a chair. '.repeat(76)}Thanks!`;
    expect(latin.length).toBeLessThanOrEqual(DESCRIPTION_MAX_LENGTH);
    expect(shownAgain({ description: latin })).toEqual({ description: latin });
    const chinese = '请带水'.repeat(DESCRIPTION_MAX_LENGTH / 3);
    const path = copyRefusalPath(CARD, serviceError('forbidden', 'no'), {
      title: 'Spring',
      description: chinese,
    });
    expect(path).toBe(`${SETTINGS}?copyError=forbidden&copyTitle=Spring#use-again`);
  });

  // 6,000 characters of query, as URLSearchParams writes it (a space is one,
  // a Chinese character nine), and not one more.
  it('carries a description back while the whole query fits in 6,000 characters', () => {
    const refused = serviceError('forbidden', 'no');
    const room = 6000 - 'copyError=forbidden&copyTitle=Spring&copyDescription='.length;
    const fits = `${'请'.repeat(Math.floor(room / 9))}${' '.repeat(room % 9)}`;
    const carried = copyRefusalPath(CARD, refused, { title: 'Spring', description: fits });
    expect(new URL(carried, 'https://example.test').search.length).toBe(1 + 6000);
    expect(shownAgain({ title: 'Spring', description: fits })).toEqual({
      title: 'Spring',
      description: fits,
    });
    const over = `${fits} `;
    expect(copyRefusalPath(CARD, refused, { title: 'Spring', description: over })).toBe(
      `${SETTINGS}?copyError=forbidden&copyTitle=Spring#use-again`,
    );
  });

  it('puts nothing back without a refusal, so a link can’t fill the boxes', () => {
    const typed = { copyTitle: 'Spring', copyDescription: 'Hi', copyFirstDate: '2027-03-06' };
    expect(copyTyped(typed)).toEqual({});
    expect(copyTyped({ copyError: 'not a code', ...typed })).toEqual({});
  });

  it('puts back only what the boxes could hold', () => {
    expect(
      copyTyped({
        copyError: 'forbidden',
        copyTitle: 'x'.repeat(TITLE_MAX_LENGTH + 1),
        copyDescription: 'x'.repeat(DESCRIPTION_MAX_LENGTH + 1),
        copyFirstDate: 'next Saturday',
      }),
    ).toEqual({});
    expect(
      copyTyped({
        copyError: 'forbidden',
        copyTitle: 'x'.repeat(TITLE_MAX_LENGTH),
        copyDescription: 'x'.repeat(DESCRIPTION_MAX_LENGTH),
        copyFirstDate: '2027-02-30',
      }),
    ).toEqual({
      title: 'x'.repeat(TITLE_MAX_LENGTH),
      description: 'x'.repeat(DESCRIPTION_MAX_LENGTH),
    });
  });
});

describe('copyRefusal', () => {
  it('says nothing without a refusal', () => {
    expect(copyRefusal(t, {})).toBeNull();
  });

  it('words each refusal from its code and reason, as the other organizer screens do', () => {
    expect(said(serviceError('forbidden', 'your role cannot modify this workspace'))).toBe(
      "You don't have edit access.",
    );
    expect(said(serviceError('not_found', 'signup not found'))).toBe('No longer available.');
    expect(
      said(serviceError('invalid_input', 'too short', { details: { reason: 'title_too_short' } })),
    ).toBe('Title must be at least 2 characters.');
    expect(
      said(
        serviceError('invalid_input', 'firstDate must be a date in 1900 or later', {
          field: 'firstDate',
          details: { reason: 'date_too_early' },
        }),
      ),
    ).toBe("Some values weren't accepted.");
  });

  it('words a first date that has passed for the date box', () => {
    expect(refused(PASSED)).toEqual({
      text: 'That day has passed. Choose today or a later day.',
      box: 'firstDate',
    });
    // Every other refusal is about the whole copy.
    expect(refused(serviceError('forbidden', 'no'))).toEqual({
      text: "You don't have edit access.",
    });
  });

  it('says how long to wait when the create quota is used up', () => {
    const refused = serviceError('rate_limited', 'too many requests', {
      details: { retryAfterSeconds: 61 },
    });
    expect(said(refused)).toBe(
      "You've created a lot of signups in the last hour. Try again in about 2 minutes.",
    );
  });

  it('gives the wait for any whole number of minutes up to the create window', () => {
    expect(
      copyRefusal(t, { copyError: 'rate_limited', copyWait: String(windowMinutes) })?.text,
    ).toBe(
      `You've created a lot of signups in the last hour. Try again in about ${windowMinutes} minutes.`,
    );
  });

  it('ignores anything a link could put there that the action doesn’t', () => {
    for (const copyError of ['Your account is locked.', 'toString', '']) {
      expect(copyRefusal(t, { copyError })).toBeNull();
    }
    for (const copyWait of ['0', String(windowMinutes + 1), '2.5', 'soon', '']) {
      expect(copyRefusal(t, { copyError: 'rate_limited', copyWait })).toEqual({
        text: 'Slow down — try again in a moment.',
      });
    }
    expect(copyRefusal(t, { copyError: 'forbidden', copyReason: 'title_too_short' })).toEqual({
      text: "You don't have edit access.",
    });
    expect(copyRefusal(t, { copyError: 'forbidden', copyReason: 'first_date_passed' })).toEqual({
      text: "You don't have edit access.",
    });
    expect(copyRefusal(t, { copyError: 'invalid_input', copyReason: 'toString' })).toEqual({
      text: "Some values weren't accepted.",
    });
  });
});
