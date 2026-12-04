import { describe, expect, it } from 'vitest';
import { INVITE_REFS, homePath, inviteRef, newSignupPath } from './landing-cta';

describe('inviteRef', () => {
  it.each(INVITE_REFS)('keeps %s, which is on the list', (ref) => {
    expect(inviteRef(ref)).toBe(ref);
  });

  it.each([
    ['nothing', undefined],
    ['an empty value', ''],
    ['a value not on the list', 'newsletter'],
    ['a listed value in other letters', 'DIALOG_DONE'],
    ['a listed value with more after it', 'dialog_done '],
    ['a repeated key, which a page gets as an array', ['dialog_done', 'signup_brand']],
    ['a number', 1],
  ])('drops %s', (_, raw) => {
    expect(inviteRef(raw)).toBeUndefined();
  });
});

describe('the links that carry a ref', () => {
  it('opens the home page with the ref', () => {
    expect(homePath('dialog_done')).toBe('/?ref=dialog_done');
  });

  it('opens New signup with the ref the home page was opened with', () => {
    expect(newSignupPath('signup_brand')).toBe('/app/signups/new?ref=signup_brand');
  });

  it('opens New signup with no query when the home page had no ref', () => {
    expect(newSignupPath(undefined)).toBe('/app/signups/new');
  });
});
