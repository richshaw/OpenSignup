import { describe, expect, it } from 'vitest';
import { getTestTranslator } from '@/i18n/testing/translator';
import { serviceError } from '@/lib/errors';
import { copyRefusal, copyRefusalPath } from './copy-refusal';

const t = getTestTranslator('organizer.errors');
const SETTINGS = '/app/signups/sig_1/settings';
const CARD = `${SETTINGS}#use-again`;

/** What the card says after the action refused with `error`. */
function said(error: Parameters<typeof copyRefusalPath>[1]) {
  const url = new URL(copyRefusalPath(CARD, error), 'https://your-site.example');
  return copyRefusal(t, Object.fromEntries(url.searchParams));
}

describe('copyRefusalPath', () => {
  it('goes back to the Use it again card with the code, never the message', () => {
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

  it('keeps the query the page had, and replaces an earlier refusal', () => {
    const back =
      '/app/signups/new?starter=bake-sale&from=%2Fbake-sale&copyError=forbidden&copyWait=9';
    expect(copyRefusalPath(back, serviceError('internal', 'boom'))).toBe(
      '/app/signups/new?starter=bake-sale&from=%2Fbake-sale&copyError=internal',
    );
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

  it('says how long to wait when the create quota is used up', () => {
    const refused = serviceError('rate_limited', 'too many requests', {
      details: { retryAfterSeconds: 61 },
    });
    expect(said(refused)).toBe(
      "You've created a lot of signups in the last hour. Try again in about 2 minutes.",
    );
  });

  it('ignores anything a link could put there that the action doesn’t', () => {
    for (const copyError of ['Your account is locked.', 'toString', '']) {
      expect(copyRefusal(t, { copyError })).toBeNull();
    }
    for (const copyWait of ['0', '61', '2.5', 'soon', '']) {
      expect(copyRefusal(t, { copyError: 'rate_limited', copyWait })).toBe(
        'Slow down — try again in a moment.',
      );
    }
    expect(copyRefusal(t, { copyError: 'forbidden', copyReason: 'title_too_short' })).toBe(
      "You don't have edit access.",
    );
    expect(copyRefusal(t, { copyError: 'invalid_input', copyReason: 'toString' })).toBe(
      "Some values weren't accepted.",
    );
  });
});
