import { describe, expect, it } from 'vitest';
import { FIELD_TYPES } from '@/schemas/slot-fields';
import {
  FIELD_TYPE_GUIDE,
  NEVER_INVENT_HEAD,
  NEVER_INVENT_TAIL,
  RULES_IN_BOTH,
  neverInventRule,
} from './signup-rules';

describe('shared signup rules', () => {
  it('has no empty rule', () => {
    expect(RULES_IN_BOTH.length).toBeGreaterThan(0);
    for (const rule of [FIELD_TYPE_GUIDE, ...RULES_IN_BOTH]) {
      expect(rule.trim()).not.toBe('');
    }
  });

  // A bullet per type, not just the word: "enum" and "time" also turn up in other bullets.
  // Not money: Magic Compose doesn't draft one yet. A bullet for it changes the prompt, which
  // takes an eval run first (prompt.test.ts); connected assistants read about it in FIELD_GUIDE.
  it.each(FIELD_TYPES.filter((type) => type !== 'money'))(
    'has a field type guide bullet for %s',
    (fieldType) => {
      expect(FIELD_TYPE_GUIDE).toMatch(new RegExp(`^- ${fieldType}\\s+→`, 'm'));
    },
  );
});

describe('neverInventRule', () => {
  it.each(['drafter', 'assistant'] as const)('opens and closes the same way for the %s', (who) => {
    const rule = neverInventRule(who);
    expect(rule.startsWith(NEVER_INVENT_HEAD)).toBe(true);
    expect(rule.endsWith(NEVER_INVENT_TAIL)).toBe(true);
  });

  it.each(['drafter', 'assistant'] as const)('joins the %s parts with one space each', (who) => {
    const rule = neverInventRule(who);
    expect(rule.startsWith(`${NEVER_INVENT_HEAD} `)).toBe(true);
    expect(rule.endsWith(`. ${NEVER_INVENT_TAIL}`)).toBe(true);
    expect(rule).not.toContain('  ');
  });

  it("sends the drafter to the prompt's DRAFT OR ASK section rather than repeating it", () => {
    // The ask-or-draft criteria live in one place, the Magic Compose prompt's DRAFT OR ASK.
    expect(neverInventRule('drafter')).toContain(
      "When it doesn't give what the slots need, ask (DRAFT OR ASK) rather than guess.",
    );
  });

  it('keeps placeholder slots for answers that leave the dates out', () => {
    const rule = neverInventRule('drafter');
    expect(rule).toContain(
      'Where the answers leave the dates or times out, produce 1-3 placeholder slots',
    );
  });

  it('tells the assistant to ask for what the slots need, since it can', () => {
    const rule = neverInventRule('assistant');
    expect(rule).toContain('If something the slots need is missing, ask for it.');
    expect(rule).not.toContain('placeholder');
  });
});
