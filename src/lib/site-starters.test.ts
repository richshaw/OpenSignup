import { describe, expect, it } from 'vitest';
import { isShipped } from '@/i18n/config';
import { TEST_STARTER } from '@/lib/testing/starter';
import { RefSchema } from '@/schemas/slot-fields';
import { SignupCreateInputSchema } from '@/schemas/signups';
import { checkSignupLocale, checkSignupTemplate } from '@/services/signups';
import { type SignupStarter, toDraft } from './signup-starters';
import { SITE_STARTERS } from './site-starters';

/**
 * Every starter this site registers, and the tests' own, which stands in for
 * them in the other tests: OpenSignup registers none, so without it this
 * would check nothing here.
 */
const STARTERS: readonly SignupStarter[] = [TEST_STARTER, ...SITE_STARTERS];

// Days a starter is made on: before its dates, after them, and in a leap
// year's February, so moved dates are checked as well as the starter's own.
const DAYS = ['2000-01-03', '2026-12-03', '2099-02-27'];

describe('the site’s starters', () => {
  it('each have a key of their own', () => {
    const keys = SITE_STARTERS.map((s) => s.key);
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
  });

  describe.each(STARTERS.map((starter) => [starter.key, starter] as const))('%s', (_, starter) => {
    it('has a key a link can carry: lowercase letters, digits and single hyphens', () => {
      expect(RefSchema.safeParse(starter.key).success).toBe(true);
    });

    it('is in a language that has shipped to participants, so it can be offered', () => {
      expect(isShipped('participant', starter.locale)).toBe(true);
      expect(checkSignupLocale(starter.locale).ok).toBe(true);
    });

    it.each(DAYS)('makes, on %s, a draft every check of a new signup takes', (today) => {
      const draft = toDraft(starter, today);
      const input = SignupCreateInputSchema.safeParse(draft.input);
      expect(input.error?.flatten()).toBeUndefined();
      if (!input.success) return;
      const checked = checkSignupTemplate(draft.template, input.data.settings);
      expect(checked.ok ? null : checked.error).toBeNull();
    });

    it('keeps every value it gives, so a copy loses none of the example', () => {
      const draft = toDraft(starter, DAYS[1]!);
      const input = SignupCreateInputSchema.parse(draft.input);
      const checked = checkSignupTemplate(draft.template, input.settings);
      if (!checked.ok) throw new Error(checked.error.message);
      const given = (values: Record<string, unknown>) =>
        Object.keys(values).filter((ref) => values[ref] !== '');
      checked.value.slots.forEach((slot, i) => {
        expect(Object.keys(slot.values).sort()).toEqual(given(starter.slots[i]!.values).sort());
      });
    });

    it('has a slot, and a value in every field, as a column an organizer fills in', () => {
      expect(starter.slots.length).toBeGreaterThan(0);
      const empty = starter.fields
        .map((field) => field.ref)
        .filter((ref) => !starter.slots.some((slot) => (slot.values[ref] ?? '') !== ''));
      expect(empty).toEqual([]);
    });
  });
});
