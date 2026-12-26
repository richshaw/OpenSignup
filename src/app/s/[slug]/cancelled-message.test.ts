import { describe, expect, it } from 'vitest';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import { cancelledPage, wasCancelled } from './cancelled-message';

// In English, from the catalog.
const CANCELLED_PAGE = cancelledPage(getTestTranslator('participant.cancelledPage'));

describe('wasCancelled', () => {
  it('is true for a conflict over a cancelled sign-up', () => {
    expect(wasCancelled({ code: 'conflict', details: { status: 'cancelled' } })).toBe(true);
  });

  // `conflict` alone is not enough: it also means the other end state, or
  // something else entirely.
  it('is false for any other conflict', () => {
    expect(wasCancelled({ code: 'conflict', details: { status: 'no_show' } })).toBe(false);
    expect(wasCancelled({ code: 'conflict', details: { commitmentId: 'com_1' } })).toBe(false);
    expect(wasCancelled({ code: 'conflict' })).toBe(false);
  });

  it('is false for every other error, and none', () => {
    expect(wasCancelled({ code: 'not_found', details: { status: 'cancelled' } })).toBe(false);
    expect(wasCancelled({ code: 'closed' })).toBe(false);
    expect(wasCancelled({ code: 'capacity_full' })).toBe(false);
    expect(wasCancelled({})).toBe(false);
    expect(wasCancelled(null)).toBe(false);
    expect(wasCancelled(undefined)).toBe(false);
  });
});

describe('cancelledPage', () => {
  // One for each `CancelledSlotState`: the reason the slot would refuse them.
  it.each([
    ['open', "There's still room if you want to sign up again."],
    ['full', 'The slot has filled up since.'],
    ['slotClosed', 'The slot has closed.'],
    ['signupClosed', 'The signup has closed.'],
  ] as const)('says why for a slot that is %s', (state, body) => {
    expect(CANCELLED_PAGE[state]).toEqual({ title: 'Your spot was cancelled', body });
  });

  // Nobody cancelled it: the site held it, and let it go.
  it('says a held spot is no longer held, with the same line about the slot', () => {
    const t = getTestTranslator('participant.cancelledPage');
    const released = cancelledPage(t, { released: true });
    for (const state of ['open', 'full', 'slotClosed', 'signupClosed'] as const) {
      expect(released[state]).toEqual({
        title: "We're no longer holding this spot",
        body: CANCELLED_PAGE[state].body,
      });
    }
    expect(cancelledPage(t, { released: false })).toEqual(CANCELLED_PAGE);
  });

  // One person's place is a "spot", as in the help pages. "Sign-up" beside
  // "the signup" (the page) read as one word spelt two ways.
  it.each(Object.entries(CANCELLED_PAGE))('%s never calls it a sign-up', (_, copy) => {
    expect(`${copy.title} ${copy.body}`).not.toMatch(/sign-ups?\b/i);
  });

  // Anywhere else, signing up again would be refused.
  it('suggests signing up again only while the slot takes places', () => {
    const suggesting = Object.entries(CANCELLED_PAGE)
      .filter(([, copy]) => /sign up again/i.test(copy.body))
      .map(([state]) => state);
    expect(suggesting).toEqual(['open']);
  });

  // The participant knows when they cancelled or moved, so only an
  // organizer's removal names who did it.
  it.each(Object.entries(CANCELLED_PAGE).filter(([state]) => state !== 'removed'))(
    '%s does not say who cancelled',
    (_, copy) => {
      expect(`${copy.title} ${copy.body}`).not.toMatch(/you cancelled|organizer|removed/i);
    },
  );

  it('says the organizer took them off, and does not invite them back', () => {
    expect(CANCELLED_PAGE.removed).toEqual({
      title: 'The organizer took you off this slot',
      body: 'If you think this is a mistake, contact the organizer.',
    });
  });

  // In the page's language: each line is the catalog's, by its key.
  it('takes every line from the catalog in the translator’s language', () => {
    expect(cancelledPage(getStandInTranslator(OTHER_LOCALE, 'participant.cancelledPage'))).toEqual({
      open: {
        title: `participant.cancelledPage.title in ${OTHER_LOCALE}`,
        body: `participant.cancelledPage.open in ${OTHER_LOCALE}`,
      },
      full: {
        title: `participant.cancelledPage.title in ${OTHER_LOCALE}`,
        body: `participant.cancelledPage.full in ${OTHER_LOCALE}`,
      },
      slotClosed: {
        title: `participant.cancelledPage.title in ${OTHER_LOCALE}`,
        body: `participant.cancelledPage.slotClosed in ${OTHER_LOCALE}`,
      },
      signupClosed: {
        title: `participant.cancelledPage.title in ${OTHER_LOCALE}`,
        body: `participant.cancelledPage.signupClosed in ${OTHER_LOCALE}`,
      },
      removed: {
        title: `participant.cancelledPage.removed.title in ${OTHER_LOCALE}`,
        body: `participant.cancelledPage.removed.body in ${OTHER_LOCALE}`,
      },
      moved: {
        title: `participant.cancelledPage.moved.title in ${OTHER_LOCALE}`,
        body: `participant.cancelledPage.moved.body in ${OTHER_LOCALE}`,
      },
    });
  });

  it('takes the released title from the catalog too', () => {
    const other = getStandInTranslator(OTHER_LOCALE, 'participant.cancelledPage');
    expect(cancelledPage(other, { released: true }).full).toEqual({
      title: `participant.cancelledPage.released in ${OTHER_LOCALE}`,
      body: `participant.cancelledPage.full in ${OTHER_LOCALE}`,
    });
  });

  it('says the sign-up moved, and that it is still theirs', () => {
    expect(CANCELLED_PAGE.moved).toEqual({
      title: 'Your spot moved to another slot',
      body: "You're still signed up. Use the link below to see or change it.",
    });
  });
});
