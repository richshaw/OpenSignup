import { describe, expect, it } from 'vitest';
import { FullDraftSchema } from './prompt';
import { warningSentence } from './draft-warnings';
import { draftWarnings, magicComposeToTemplate, type DroppedSummary } from './to-template';

/** The warnings as the API words them, in English, from their codes. */
const buildWarnings = (dropped: DroppedSummary) => draftWarnings(dropped).map(warningSentence);

function parse(raw: unknown) {
  const r = FullDraftSchema.parse(raw);
  return magicComposeToTemplate(r).template;
}

function parseFull(raw: unknown) {
  const r = FullDraftSchema.parse(raw);
  return magicComposeToTemplate(r);
}

describe('magicComposeToTemplate', () => {
  it("uses id 'magic-compose'", () => {
    const t = parse({
      title: 'My signup',
      fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
      slots: [{ values: { date: '2026-04-25' } }],
    });
    expect(t.id).toBe('magic-compose');
  });

  it('lets the caller name the template', () => {
    const { template } = magicComposeToTemplate(
      {
        title: 'My signup',
        description: '',
        fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
        slots: [{ values: { date: '2026-04-25' }, capacity: 1 }],
      },
      { templateId: 'mcp' },
    );
    expect(template.id).toBe('mcp');
  });

  it('gives a money field its currency, US dollars when it has none, and its amounts as numbers', () => {
    const { template, dropped } = parseFull({
      title: 'Bake sale',
      fields: [
        { ref: 'price', label: 'Price', fieldType: 'money', currency: 'EUR' },
        { ref: 'deposit', label: 'Deposit', fieldType: 'money' },
      ],
      slots: [
        { values: { price: '12.50', deposit: 5 } },
        { values: { price: '€12', deposit: 5.001 } },
      ],
    });
    expect(template.fields.map((f) => f.config)).toEqual([
      { fieldType: 'money', currency: 'EUR' },
      { fieldType: 'money', currency: 'USD' },
    ]);
    expect(template.slots.map((s) => s.values)).toEqual([{ price: 12.5, deposit: 5 }, {}]);
    expect(dropped.coercionFailures.map((f) => f.reason)).toEqual(['money', 'money']);
  });

  it('puts a money field with no currency in the one the caller starts from', () => {
    const draft = FullDraftSchema.parse({
      title: 'Bake sale',
      fields: [
        { ref: 'price', label: 'Price', fieldType: 'money', currency: 'EUR' },
        { ref: 'deposit', label: 'Deposit', fieldType: 'money' },
      ],
      slots: [{ values: { price: 12, deposit: 5 } }],
    });
    const { template } = magicComposeToTemplate(draft, { startingCurrency: 'SEK' });
    expect(template.fields.map((f) => f.config)).toEqual([
      { fieldType: 'money', currency: 'EUR' },
      { fieldType: 'money', currency: 'SEK' },
    ]);
  });

  it('fills config deterministically per fieldType', () => {
    const t = parse({
      title: 'My signup',
      fields: [
        { ref: 'date', label: 'Date', fieldType: 'date' },
        { ref: 'name', label: 'Name', fieldType: 'text' },
        { ref: 'qty', label: 'Qty', fieldType: 'number' },
        { ref: 'time', label: 'Time', fieldType: 'time' },
        { ref: 'team', label: 'Team', fieldType: 'enum', choices: ['Red', 'Blue'] },
      ],
      slots: [{ values: {} }],
    });
    expect(t.fields[0]?.config).toEqual({ fieldType: 'date' });
    expect(t.fields[1]?.config).toEqual({ fieldType: 'text', maxLength: 200 });
    expect(t.fields[2]?.config).toEqual({ fieldType: 'number' });
    expect(t.fields[3]?.config).toEqual({ fieldType: 'time' });
    expect(t.fields[4]?.config).toEqual({ fieldType: 'enum', choices: ['Red', 'Blue'] });
  });

  it('drops slot values that do not match a declared field ref', () => {
    const t = parse({
      title: 'My signup',
      fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
      slots: [{ values: { date: '2026-04-25', stray: 'nope' } }],
    });
    expect(t.slots[0]?.values).toEqual({ date: '2026-04-25' });
  });

  it('rejects malformed date / time / enum values', () => {
    const t = parse({
      title: 'My signup',
      fields: [
        { ref: 'date', label: 'Date', fieldType: 'date' },
        { ref: 'time', label: 'Time', fieldType: 'time' },
        { ref: 'team', label: 'Team', fieldType: 'enum', choices: ['Red'] },
      ],
      slots: [{ values: { date: '04/25/2026', time: '25:00', team: 'Green' } }],
    });
    expect(t.slots[0]?.values).toEqual({});
  });

  it('keeps a time with its end, one past midnight too, and drops a bad end', () => {
    const t = parse({
      title: 'My signup',
      fields: [{ ref: 'time', label: 'Time', fieldType: 'time' }],
      slots: [
        { values: { time: '09:00-12:00' } },
        { values: { time: '22:00-02:00' } },
        { values: { time: '09:00-25:00' } },
        { values: { time: '09:00-' } },
      ],
    });
    expect(t.slots.map((s) => s.values)).toEqual([
      { time: '09:00-12:00' },
      { time: '22:00-02:00' },
      {},
      {},
    ]);
  });

  it('coerces numbers and trims text', () => {
    const t = parse({
      title: 'My signup',
      fields: [
        { ref: 'qty', label: 'Qty', fieldType: 'number' },
        { ref: 'name', label: 'Name', fieldType: 'text' },
      ],
      slots: [{ values: { qty: '42', name: '   Liam   ' } }],
    });
    expect(t.slots[0]?.values).toEqual({ qty: 42, name: 'Liam' });
  });

  it('deduplicates field refs (keeps the first occurrence)', () => {
    const t = parse({
      title: 'My signup',
      fields: [
        { ref: 'date', label: 'Date one', fieldType: 'date' },
        { ref: 'date', label: 'Date two', fieldType: 'text' },
      ],
      slots: [{ values: { date: '2026-04-25' } }],
    });
    expect(t.fields).toHaveLength(1);
    expect(t.fields[0]?.label).toBe('Date one');
    expect(t.fields[0]?.fieldType).toBe('date');
  });

  it('assigns ascending sortOrder', () => {
    const t = parse({
      title: 'My signup',
      fields: [
        { ref: 'a', label: 'A', fieldType: 'text' },
        { ref: 'b', label: 'B', fieldType: 'text' },
      ],
      slots: [{ values: {} }, { values: {} }, { values: {} }],
    });
    expect(t.fields.map((f) => f.sortOrder)).toEqual([0, 1]);
    expect(t.slots.map((s) => s.sortOrder)).toEqual([0, 1, 2]);
  });

  it('preserves null capacity for unlimited slots', () => {
    const t = parse({
      title: 'My signup',
      fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
      slots: [{ values: { a: 'hi' }, capacity: null }],
    });
    expect(t.slots[0]?.capacity).toBeNull();
  });

  describe('groupByFieldRefs', () => {
    it('honours the model-provided groupBy when it matches a field', () => {
      const r = parseFull({
        title: 'PT conferences',
        groupBy: 'class',
        fields: [
          { ref: 'class', label: 'Class', fieldType: 'enum', choices: ['Maple', 'Cedar'] },
          { ref: 'time', label: 'Time', fieldType: 'time' },
        ],
        slots: [
          { values: { class: 'Maple', time: '09:00' } },
          { values: { class: 'Maple', time: '09:30' } },
          { values: { class: 'Cedar', time: '09:00' } },
        ],
      });
      expect(r.groupByFieldRefs).toEqual(['class']);
    });

    it('falls back to the single enum field when groupBy is missing', () => {
      const r = parseFull({
        title: 'PT conferences',
        fields: [
          { ref: 'class', label: 'Class', fieldType: 'enum', choices: ['Maple', 'Cedar'] },
          { ref: 'time', label: 'Time', fieldType: 'time' },
        ],
        slots: [
          { values: { class: 'Maple', time: '09:00' } },
          { values: { class: 'Maple', time: '09:30' } },
        ],
      });
      expect(r.groupByFieldRefs).toEqual(['class']);
    });

    it('does not group when there are multiple enum fields and no hint', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [
          { ref: 'class', label: 'Class', fieldType: 'enum', choices: ['Maple'] },
          { ref: 'station', label: 'Station', fieldType: 'enum', choices: ['A'] },
        ],
        slots: [{ values: { class: 'Maple', station: 'A' } }],
      });
      expect(r.groupByFieldRefs).toEqual([]);
    });

    it('ignores a groupBy ref that does not match any declared field', () => {
      const r = parseFull({
        title: 'My signup',
        groupBy: 'nonexistent',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{ values: { a: 'hi' } }],
      });
      expect(r.groupByFieldRefs).toEqual([]);
    });

    it('demotes groupBy when every slot has a unique value', () => {
      const r = parseFull({
        title: 'Easter potluck',
        groupBy: 'item',
        fields: [{ ref: 'item', label: 'Item to Bring', fieldType: 'text' }],
        slots: [
          { values: { item: 'Cookies' } },
          { values: { item: 'Candy' } },
          { values: { item: 'Plastic Eggs' } },
        ],
      });
      expect(r.groupByFieldRefs).toEqual([]);
    });

    it('keeps groupBy when at least one group has multiple slots', () => {
      const r = parseFull({
        title: 'Snack rotation',
        groupBy: 'week',
        fields: [{ ref: 'week', label: 'Week', fieldType: 'text' }],
        slots: [
          { values: { week: 'Week 1' } },
          { values: { week: 'Week 1' } },
          { values: { week: 'Week 2' } },
        ],
      });
      expect(r.groupByFieldRefs).toEqual(['week']);
    });

    it('demotes the single-enum fallback when every slot has a unique enum value', () => {
      const r = parseFull({
        title: 'PT conferences',
        fields: [
          { ref: 'class', label: 'Class', fieldType: 'enum', choices: ['Maple', 'Cedar'] },
          { ref: 'time', label: 'Time', fieldType: 'time' },
        ],
        slots: [
          { values: { class: 'Maple', time: '09:00' } },
          { values: { class: 'Cedar', time: '09:00' } },
        ],
      });
      expect(r.groupByFieldRefs).toEqual([]);
    });

    it('ignores missing values when counting groups', () => {
      const r = parseFull({
        title: 'Snack rotation',
        groupBy: 'week',
        fields: [
          { ref: 'week', label: 'Week', fieldType: 'text' },
          { ref: 'note', label: 'Note', fieldType: 'text' },
        ],
        slots: [
          { values: { week: 'Week 1', note: 'a' } },
          { values: { week: 'Week 1', note: 'b' } },
          { values: { note: 'c' } },
        ],
      });
      expect(r.groupByFieldRefs).toEqual(['week']);
    });
  });

  describe('dropped telemetry', () => {
    it('records duplicate refs after the first occurrence', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [
          { ref: 'date', label: 'Date one', fieldType: 'date' },
          { ref: 'date', label: 'Date two', fieldType: 'text' },
        ],
        slots: [{ values: { date: '2026-04-25' } }],
      });
      expect(r.dropped.duplicateRefs).toEqual(['date']);
      expect(r.dropped.strayValueKeys).toEqual([]);
      expect(r.dropped.coercionFailures).toEqual([]);
    });

    it('records stray value keys that have no matching field', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
        slots: [{ values: { date: '2026-04-25', typo: 'nope' } }],
      });
      expect(r.dropped.strayValueKeys).toEqual(['typo']);
      expect(r.dropped.duplicateRefs).toEqual([]);
    });

    it('records coercion failures for malformed values', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [
          { ref: 'date', label: 'Date', fieldType: 'date' },
          { ref: 'time', label: 'Time', fieldType: 'time' },
        ],
        slots: [{ values: { date: '04/25/2026', time: '25:00' } }],
      });
      expect(r.dropped.coercionFailures).toEqual([
        { slot: 0, ref: 'date', reason: 'date' },
        { slot: 0, ref: 'time', reason: 'time' },
      ]);
    });

    it('blanks a date that does not exist or comes before 1900, keeping the rest', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [
          { ref: 'date', label: 'Date', fieldType: 'date' },
          { ref: 'game', label: 'Game', fieldType: 'text' },
        ],
        slots: [
          { values: { date: '2026-02-30', game: 'Game 1' } },
          { values: { date: '1899-12-31', game: 'Game 2' } },
          { values: { date: '2026-04-25', game: 'Game 3' } },
        ],
      });
      expect(r.template.slots.map((s) => s.values)).toEqual([
        { game: 'Game 1' },
        { game: 'Game 2' },
        { date: '2026-04-25', game: 'Game 3' },
      ]);
      expect(r.dropped.coercionFailures).toEqual([
        { slot: 0, ref: 'date', reason: 'date' },
        { slot: 1, ref: 'date', reason: 'date' },
      ]);
    });

    it('blanks a text value with a NUL character, which createSignup would refuse, keeping the rest', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [{ ref: 'item', label: 'Item', fieldType: 'text' }],
        slots: [{ values: { item: 'Cookies\u0000' } }, { values: { item: 'Pie' } }],
      });
      expect(r.template.slots.map((s) => s.values)).toEqual([{}, { item: 'Pie' }]);
      expect(r.dropped.coercionFailures).toEqual([{ slot: 0, ref: 'item', reason: 'text' }]);
      expect(draftWarnings(r.dropped)).toEqual([{ code: 'values_blanked', count: 1 }]);
    });

    it('still cuts over-long text to the field length rather than blanking it', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [{ ref: 'item', label: 'Item', fieldType: 'text' }],
        slots: [{ values: { item: 'x'.repeat(250) } }],
      });
      expect(r.template.slots[0]!.values.item).toBe('x'.repeat(200));
      expect(r.dropped.coercionFailures).toEqual([]);
    });

    it('blanks a number that is not finite, which the services would take', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [{ ref: 'n', label: 'Count', fieldType: 'number' }],
        slots: [{ values: { n: 'Infinity' } }, { values: { n: '3' } }],
      });
      expect(r.template.slots.map((s) => s.values)).toEqual([{}, { n: 3 }]);
      expect(r.dropped.coercionFailures).toEqual([{ slot: 0, ref: 'n', reason: 'number' }]);
    });

    it('treats an empty or space-only value as blank, not as a value that did not fit', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [
          { ref: 'what', label: 'What', fieldType: 'text' },
          { ref: 'day', label: 'Day', fieldType: 'date' },
          { ref: 'at', label: 'At', fieldType: 'time' },
          { ref: 'size', label: 'Size', fieldType: 'enum', choices: ['S', 'M'] },
          { ref: 'n', label: 'N', fieldType: 'number' },
        ],
        slots: [
          { values: { what: '  ', day: '  ', at: '  ', size: '  ', n: '  ' } },
          { values: { what: '', day: '', at: '', size: '', n: '' } },
        ],
      });
      expect(r.template.slots.map((s) => s.values)).toEqual([{}, {}]);
      expect(r.dropped.coercionFailures).toEqual([]);
    });

    it('still counts a real misfit beside a blank value', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [{ ref: 'day', label: 'Day', fieldType: 'date' }],
        slots: [{ values: { day: '  ' } }, { values: { day: 'tomorrow' } }],
      });
      expect(r.dropped.coercionFailures).toEqual([{ slot: 1, ref: 'day', reason: 'date' }]);
    });

    it('returns empty dropped summary for a clean draft', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
        slots: [{ values: { date: '2026-04-25' } }],
      });
      expect(r.dropped.duplicateRefs).toEqual([]);
      expect(r.dropped.strayValueKeys).toEqual([]);
      expect(r.dropped.coercionFailures).toEqual([]);
      expect(r.dropped.emptyEnumFields).toEqual([]);
    });

    it('demotes an enum field with no choices to free text and records it', () => {
      const r = parseFull({
        title: 'My signup',
        fields: [
          { ref: 'role', label: 'Role', fieldType: 'enum' },
          { ref: 'station', label: 'Station', fieldType: 'enum', choices: ['  ', ' '] },
        ],
        slots: [{ values: { role: 'Driver', station: 'A' } }],
      });
      expect(r.dropped.emptyEnumFields).toEqual(['role', 'station']);
      expect(r.template.fields[0]?.fieldType).toBe('text');
      expect(r.template.fields[1]?.fieldType).toBe('text');
      // The slot values pass through as text now rather than coerce-failing.
      expect(r.template.slots[0]?.values).toEqual({ role: 'Driver', station: 'A' });
    });
  });
});

describe('buildWarnings', () => {
  it('returns nothing for a clean conversion', () => {
    expect(
      buildWarnings({
        duplicateRefs: [],
        strayValueKeys: [],
        coercionFailures: [],
        emptyEnumFields: [],
      }),
    ).toEqual([]);
  });

  it('words one coercion failure in the singular', () => {
    const out = buildWarnings({
      duplicateRefs: [],
      strayValueKeys: [],
      coercionFailures: [{ slot: 0, ref: 'date', reason: 'date' }],
      emptyEnumFields: [],
    });
    expect(out).toEqual([
      "1 value was left blank because it didn't fit its field. Fill it in below.",
    ]);
  });

  it('counts several coercion failures in the plural', () => {
    const out = buildWarnings({
      duplicateRefs: [],
      strayValueKeys: [],
      coercionFailures: [
        { slot: 0, ref: 'date', reason: 'date' },
        { slot: 1, ref: 'date', reason: 'date' },
        { slot: 2, ref: 'time', reason: 'time' },
      ],
      emptyEnumFields: [],
    });
    expect(out).toEqual([
      "3 values were left blank because they didn't fit their fields. Fill them in below.",
    ]);
  });

  it('describes a demoted enum field by ref', () => {
    const out = buildWarnings({
      duplicateRefs: [],
      strayValueKeys: [],
      coercionFailures: [],
      emptyEnumFields: ['role'],
    });
    expect(out).toEqual([
      'Field role arrived without a fixed list of options, so it was switched to free text.',
    ]);
  });

  it('names several demoted enum fields in the plural', () => {
    const out = buildWarnings({
      duplicateRefs: [],
      strayValueKeys: [],
      coercionFailures: [],
      emptyEnumFields: ['Shift', 'Role'],
    });
    expect(out).toEqual([
      'Fields Shift, Role arrived without a fixed list of options, so they were switched to free text.',
    ]);
  });

  it('words duplicate fields and stray values as fields, not columns', () => {
    expect(
      buildWarnings({
        duplicateRefs: ['date'],
        strayValueKeys: [],
        coercionFailures: [],
        emptyEnumFields: [],
      }),
    ).toEqual(['Removed 1 duplicate field the AI tried to add twice.']);
    expect(
      buildWarnings({
        duplicateRefs: ['date', 'time'],
        strayValueKeys: ['a', 'b'],
        coercionFailures: [],
        emptyEnumFields: [],
      }),
    ).toEqual([
      'Removed 2 duplicate fields the AI tried to add twice.',
      "Ignored 2 stray values that didn't match any field.",
    ]);
  });

  it('concatenates multiple categories of warning', () => {
    const out = buildWarnings({
      duplicateRefs: ['date'],
      strayValueKeys: ['typo'],
      coercionFailures: [
        { slot: 0, ref: 'date', reason: 'date' },
        { slot: 1, ref: 'time', reason: 'time' },
      ],
      emptyEnumFields: ['role'],
    });
    expect(out).toHaveLength(4);
  });
});

describe('draftWarnings', () => {
  it('gives each kind of change as a code with its arguments, in the order they are worded', () => {
    expect(
      draftWarnings({
        duplicateRefs: ['date', 'time'],
        strayValueKeys: ['typo'],
        coercionFailures: [
          { slot: 0, ref: 'date', reason: 'date' },
          { slot: 1, ref: 'time', reason: 'time' },
          { slot: 2, ref: 'time', reason: 'time' },
        ],
        emptyEnumFields: ['Shift', 'Role'],
      }),
    ).toEqual([
      { code: 'values_blanked', count: 3 },
      { code: 'enum_fields_to_text', fields: ['Shift', 'Role'] },
      { code: 'duplicate_fields', count: 2 },
      { code: 'stray_values', count: 1 },
    ]);
  });

  it('gives none for a clean conversion', () => {
    expect(
      draftWarnings({
        duplicateRefs: [],
        strayValueKeys: [],
        coercionFailures: [],
        emptyEnumFields: [],
      }),
    ).toEqual([]);
  });
});
