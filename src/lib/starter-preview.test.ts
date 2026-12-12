import { describe, expect, it } from 'vitest';
import type { SignupStarter } from './signup-starters';
import { starterPreview } from './starter-preview';
import { TEST_STARTER } from './testing/starter';

// TEST_STARTER is a bake sale on Friday 2026-03-06, grouped by Kind.
const TODAY = '2026-12-07'; // a Monday

describe('starterPreview', () => {
  it('shows the slots under their groups, with the dates a copy made today gets', () => {
    const preview = starterPreview(TEST_STARTER, TODAY);
    expect(preview.groups.map((g) => g.label)).toEqual(['Cakes', 'Cookies', 'Help']);
    expect(preview.groups[0]?.slots).toEqual([
      { title: 'Chocolate cake', details: ['Fri, Dec 18'], capacity: 1 },
      { title: 'Any cupcakes', details: ['Fri, Dec 18'], capacity: 3 },
    ]);
    expect(preview.hidden).toBe(0);
    expect(preview.firstDate).toBe('2026-12-18');
  });

  it("shows no spot as taken, whatever the example's `taken` says", () => {
    const preview = starterPreview(TEST_STARTER, TODAY);
    const slots = preview.groups.flatMap((g) => g.slots);
    expect(slots).toHaveLength(5);
    for (const slot of slots) expect(Object.keys(slot)).not.toContain('taken');
  });

  it('keeps the first slots, in order, and counts the rest', () => {
    const preview = starterPreview(TEST_STARTER, TODAY, 3);
    expect(preview.groups.map((g) => [g.label, g.slots.map((s) => s.title)])).toEqual([
      ['Cakes', ['Chocolate cake', 'Any cupcakes']],
      ['Cookies', ['Any cookies']],
    ]);
    expect(preview.hidden).toBe(2);
  });

  it('puts every slot in one unnamed group when the example has no grouping', () => {
    const { groupBy: _unused, ...ungrouped } = TEST_STARTER;
    const preview = starterPreview(ungrouped, TODAY);
    expect(preview.groups).toHaveLength(1);
    expect(preview.groups[0]?.label).toBeNull();
    expect(preview.groups[0]?.slots[0]).toEqual({
      title: 'Chocolate cake',
      details: ['Fri, Dec 18', 'Cakes'],
      capacity: 1,
    });
  });

  it("formats dates and times in the example's language, not the reader's", () => {
    const swedish: SignupStarter = {
      key: 'kaffe',
      locale: 'sv',
      title: 'Kaffe efter gudstjänsten',
      fields: [
        { ref: 'datum', label: 'Datum', fieldType: 'date' },
        { ref: 'tid', label: 'Tid', fieldType: 'time' },
      ],
      slots: [{ values: { datum: '2026-12-20', tid: '11:30' }, capacity: null }],
    };
    const preview = starterPreview(swedish, TODAY);
    const [slot] = preview.groups[0]?.slots ?? [];
    expect(slot?.capacity).toBeNull();
    // Already two weeks ahead, so it stays on Sunday 20 December.
    expect(slot?.title).toMatch(/20 dec/);
    expect(slot?.details).toEqual(['11:30']);
    expect(preview.firstDate).toBe('2026-12-20');
  });

  it('gives a slot with no value in its first field no title, rather than a made-up one', () => {
    const starter: SignupStarter = {
      key: 'blank',
      locale: 'en',
      title: 'Blank first field',
      fields: [
        { ref: 'what', label: 'What', fieldType: 'text' },
        { ref: 'date', label: 'Date', fieldType: 'date' },
      ],
      slots: [{ values: { date: '2026-12-21' }, capacity: 2 }],
    };
    expect(starterPreview(starter, TODAY).groups[0]?.slots[0]).toEqual({
      title: null,
      details: ['Mon, Dec 21'],
      capacity: 2,
    });
  });

  it('gives an example with no dates no first date', () => {
    const starter: SignupStarter = {
      key: 'undated',
      locale: 'en',
      title: 'Undated',
      fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
      slots: [{ values: { what: 'Bring chairs' }, capacity: 4 }],
    };
    expect(starterPreview(starter, TODAY).firstDate).toBeNull();
  });
});
