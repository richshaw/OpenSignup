import { describe, expect, it } from 'vitest';
import { TEST_LOCALES } from '@/i18n/testing/locales';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import { serviceError } from '@/lib/errors';
import { statusRefusal } from './status-refusal';

const en = {
  signup: getTestTranslator('organizer.signup.refusal'),
  errors: getTestTranslator('organizer.errors'),
};

describe('statusRefusal', () => {
  it('tells a viewer they cannot edit, not the guard’s text', () => {
    const e = serviceError('forbidden', 'your role cannot modify this workspace');
    expect(statusRefusal(e, 'publish', en)).toBe("You don't have edit access.");
    expect(statusRefusal(e, 'close', en)).toBe("You don't have edit access.");
    expect(statusRefusal(e, 'reopen', en)).toBe("You don't have edit access.");
  });

  it('says a deleted signup is no longer available', () => {
    expect(statusRefusal(serviceError('not_found', 'signup not found'), 'close', en)).toBe(
      'This signup is no longer available.',
    );
    expect(statusRefusal(serviceError('not_found', 'signup not found'), 'reopen', en)).toBe(
      'This signup is no longer available.',
    );
  });

  it('asks for a reload when the status changed under the page', () => {
    const e = serviceError('conflict', 'cannot closed a signup that is draft', {
      field: 'status',
      details: { reason: 'status_changed' },
    });
    expect(statusRefusal(e, 'close', en)).toBe(
      'This signup changed since the page loaded. Reload to see the latest.',
    );
  });

  it('asks for a reload when a reopen finds the signup no longer closed', () => {
    const e = serviceError('conflict', 'cannot open a signup that is open', {
      field: 'status',
      details: { reason: 'status_changed' },
    });
    expect(statusRefusal(e, 'reopen', en)).toBe(
      'This signup changed since the page loaded. Reload to see the latest.',
    );
  });

  it('asks for a slot when publishing an empty signup', () => {
    const e = serviceError('conflict', 'publish requires at least one slot', {
      field: 'slots',
      details: { reason: 'no_slots' },
    });
    expect(statusRefusal(e, 'publish', en)).toBe('Add a slot before publishing.');
  });

  it('asks for a slot when reopening a signup with none left', () => {
    const e = serviceError('conflict', 'reopen requires at least one slot', {
      field: 'slots',
      details: { reason: 'no_slots' },
    });
    expect(statusRefusal(e, 'reopen', en)).toBe('Add a slot before reopening.');
    // Publish's line stays its own.
    expect(statusRefusal(e, 'publish', en)).toBe('Add a slot before publishing.');
  });

  it('falls back to a plain retry message', () => {
    const e = serviceError('internal', 'boom');
    expect(statusRefusal(e, 'publish', en)).toBe("Couldn't publish. Try again.");
    expect(statusRefusal(e, 'close', en)).toBe("Couldn't close the signup. Try again.");
    expect(statusRefusal(e, 'reopen', en)).toBe("Couldn't reopen the signup. Try again.");
  });

  it('falls back to the retry line for a conflict with no reason it knows', () => {
    const e = serviceError('conflict', 'something else', { field: 'title' });
    expect(statusRefusal(e, 'publish', en)).toBe("Couldn't publish. Try again.");
    expect(statusRefusal(e, 'reopen', en)).toBe("Couldn't reopen the signup. Try again.");
    // The field alone doesn't decide it: the reason does.
    const noReason = serviceError('conflict', 'cannot open a signup that is open', {
      field: 'status',
    });
    expect(statusRefusal(noReason, 'reopen', en)).toBe("Couldn't reopen the signup. Try again.");
  });

  it('says the general line when a site’s own rule refused and it has no words for that', () => {
    const e = serviceError('conflict', 'set up payments first', {
      details: { reason: 'site.no_payments' },
    });
    expect(statusRefusal(e, 'publish', en)).toBe("Couldn't publish. Try again.");
    expect(statusRefusal(e, 'reopen', en)).toBe("Couldn't reopen the signup. Try again.");
  });

  it.each(TEST_LOCALES)('words each refusal from the catalog in %s, a viewer’s too', (locale) => {
    const t = {
      signup: getStandInTranslator(locale, 'organizer.signup.refusal'),
      errors: getStandInTranslator(locale, 'organizer.errors'),
    };
    const words = (key: string) => `organizer.signup.refusal.${key} in ${locale}`;
    expect(statusRefusal(serviceError('not_found', 'gone'), 'close', t)).toBe(words('gone'));
    const conflict = (reason: 'status_changed' | 'no_slots') =>
      serviceError('conflict', 'x', { details: { reason } });
    expect(statusRefusal(conflict('status_changed'), 'reopen', t)).toBe(words('changed'));
    expect(statusRefusal(conflict('no_slots'), 'publish', t)).toBe(words('addSlotToPublish'));
    expect(statusRefusal(conflict('no_slots'), 'reopen', t)).toBe(words('addSlotToReopen'));
    expect(statusRefusal(serviceError('internal', 'x'), 'publish', t)).toBe(words('publishFailed'));
    expect(statusRefusal(serviceError('internal', 'x'), 'close', t)).toBe(words('closeFailed'));
    expect(statusRefusal(serviceError('internal', 'x'), 'reopen', t)).toBe(words('reopenFailed'));
    for (const change of ['publish', 'close', 'reopen'] as const) {
      expect(statusRefusal(serviceError('forbidden', 'x'), change, t)).toBe(
        `organizer.errors.code.forbidden in ${locale}`,
      );
    }
  });
});
