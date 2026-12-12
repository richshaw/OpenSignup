import { afterEach, describe, expect, it, vi } from 'vitest';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { TEST_STARTER } from '@/lib/testing/starter';
import { type SignupStarter, toDraft } from './signup-starters';

// A Thursday. The starter's dates are a Friday in March 2026.
const TODAY = '2026-12-03';

/** The weekday of a YYYY-MM-DD date, 0 for Sunday, read in UTC as dates are. */
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

function starter(overrides: Partial<SignupStarter> = {}): SignupStarter {
  return { ...TEST_STARTER, ...overrides };
}

describe('toDraft', () => {
  it('keeps the title, description, fields and slots, in their order', () => {
    const draft = toDraft(TEST_STARTER, TODAY);
    expect(draft.input.title).toBe('School bake sale');
    expect(draft.input.description).toBe(TEST_STARTER.description);
    expect(draft.template.fields.map((f) => [f.ref, f.label, f.fieldType, f.sortOrder])).toEqual([
      ['what', 'What', 'text', 0],
      ['date', 'Date', 'date', 1],
      ['kind', 'Kind', 'enum', 2],
    ]);
    expect(draft.template.slots.map((s) => [s.values.what, s.capacity, s.sortOrder])).toEqual([
      ['Chocolate cake', 1, 0],
      ['Any cupcakes', 3, 1],
      ['Any cookies', 4, 2],
      ['Set up the tables', 2, 3],
      ['Run the till', 2, 4],
    ]);
  });

  it('marks the template as a starter', () => {
    expect(toDraft(TEST_STARTER, TODAY).template.id).toBe('starter');
  });

  it('leaves out the spots an example shows as taken', () => {
    const draft = toDraft(TEST_STARTER, TODAY);
    for (const slot of draft.template.slots) {
      expect(Object.keys(slot).sort()).toEqual(['capacity', 'sortOrder', 'values']);
    }
  });

  it('keeps a slot with no limit on spots', () => {
    const open = starter({
      slots: [
        { values: { what: 'Anything sweet', date: '2026-03-06', kind: 'Cakes' }, capacity: null },
      ],
    });
    expect(toDraft(open, TODAY).template.slots[0]?.capacity).toBeNull();
  });

  it('gives no description as an empty one', () => {
    const { description: _description, ...rest } = TEST_STARTER;
    expect(toDraft(rest, TODAY).input.description).toBe('');
  });

  it('builds a List’s choices from its slots’ values, in the order they first come', () => {
    const kind = toDraft(TEST_STARTER, TODAY).template.fields.find((f) => f.ref === 'kind');
    expect(kind?.config).toEqual({ fieldType: 'enum', choices: ['Cakes', 'Cookies', 'Help'] });
  });

  it('builds them trimmed, without blanks or repeats', () => {
    const list = starter({
      fields: [{ ref: 'kind', label: 'Kind', fieldType: 'enum' }],
      slots: [
        { values: { kind: ' Main ' }, capacity: 1 },
        { values: { kind: '' }, capacity: 1 },
        { values: { kind: 'Main' }, capacity: 1 },
        { values: {}, capacity: 1 },
        { values: { kind: 'Side' }, capacity: 1 },
      ],
      groupBy: 'kind',
    });
    expect(toDraft(list, TODAY).template.fields[0]?.config).toEqual({
      fieldType: 'enum',
      choices: ['Main', 'Side'],
    });
  });

  it('keeps the choices a starter gives, in its order', () => {
    const given = starter({
      fields: [
        { ref: 'what', label: 'What', fieldType: 'text' },
        {
          ref: 'kind',
          label: 'Kind',
          fieldType: 'enum',
          config: { fieldType: 'enum', choices: ['Help', 'Cakes', 'Cookies', 'Drinks'] },
        },
      ],
      slots: [{ values: { what: 'Cake', kind: 'Cakes' }, capacity: 1 }],
    });
    expect(toDraft(given, TODAY).template.fields[1]?.config).toEqual({
      fieldType: 'enum',
      choices: ['Help', 'Cakes', 'Cookies', 'Drinks'],
    });
  });

  it('gives a field the settings a new field of its type starts with, unless the starter gives some', () => {
    const fields = toDraft(
      starter({
        fields: [
          { ref: 'what', label: 'What', fieldType: 'text' },
          {
            ref: 'note',
            label: 'Note',
            fieldType: 'text',
            config: { fieldType: 'text', maxLength: 80 },
          },
          {
            ref: 'trays',
            label: 'Trays',
            fieldType: 'number',
            config: { fieldType: 'number', unit: 'trays' },
          },
        ],
        slots: [{ values: { what: 'Cake', note: 'Nut free', trays: 2 }, capacity: 1 }],
        groupBy: undefined,
      }),
      TODAY,
    ).template.fields;
    expect(fields.map((f) => f.config)).toEqual([
      { fieldType: 'text', maxLength: 200 },
      { fieldType: 'text', maxLength: 80 },
      { fieldType: 'number', unit: 'trays' },
    ]);
  });

  describe('its dates', () => {
    it('moves a past date forward by whole weeks, to the first of its weekday at least a week ahead', () => {
      const draft = toDraft(TEST_STARTER, TODAY);
      const dates = draft.template.slots.map((s) => s.values.date);
      // Friday 2026-03-06 → the first Friday on or after Thursday 2026-12-10.
      expect(new Set(dates)).toEqual(new Set(['2026-12-11']));
      expect(weekday('2026-12-11')).toBe(weekday('2026-03-06'));
    });

    it('moves every date by the same days, so the days between them stay', () => {
      const weekly = starter({
        fields: [
          { ref: 'what', label: 'What', fieldType: 'text' },
          { ref: 'date', label: 'Date', fieldType: 'date' },
          { ref: 'setup', label: 'Set up', fieldType: 'date' },
        ],
        slots: [
          { values: { what: 'Week 1', date: '2026-09-05', setup: '2026-09-04' }, capacity: 1 },
          { values: { what: 'Week 2', date: '2026-09-12' }, capacity: 1 },
          { values: { what: 'Week 3', date: '2026-09-19', setup: '2026-09-18' }, capacity: 1 },
        ],
        groupBy: undefined,
      });
      const slots = toDraft(weekly, TODAY).template.slots.map((s) => s.values);
      // The earliest, Friday 2026-09-04, lands on Friday 2026-12-11: 14 weeks on.
      expect(slots).toEqual([
        { what: 'Week 1', date: '2026-12-12', setup: '2026-12-11' },
        { what: 'Week 2', date: '2026-12-19' },
        { what: 'Week 3', date: '2026-12-26', setup: '2026-12-25' },
      ]);
    });

    it('lands a date a week ahead on that day, and one six days ahead a week later', () => {
      const on = (date: string) =>
        toDraft(
          starter({
            slots: [{ values: { what: 'Cake', date, kind: 'Cakes' }, capacity: 1 }],
          }),
          TODAY,
        ).template.slots[0]?.values.date;
      expect(on('2026-12-10')).toBe('2026-12-10');
      expect(on('2026-12-09')).toBe('2026-12-16');
      expect(on('2026-12-03')).toBe('2026-12-10');
    });

    it('leaves dates already a week or more ahead where they are', () => {
      const later = starter({
        slots: [{ values: { what: 'Cake', date: '2027-01-18', kind: 'Cakes' }, capacity: 1 }],
      });
      expect(toDraft(later, TODAY).template.slots[0]?.values.date).toBe('2027-01-18');
    });

    it('moves only dates: times and text stay as they are', () => {
      const shifts = starter({
        fields: [
          { ref: 'date', label: 'Date', fieldType: 'date' },
          { ref: 'start', label: 'Start', fieldType: 'time' },
          { ref: 'what', label: 'What', fieldType: 'text' },
        ],
        slots: [
          { values: { date: '2026-03-06', start: '09:00', what: '2026-03-06' }, capacity: 1 },
        ],
        groupBy: undefined,
      });
      expect(toDraft(shifts, TODAY).template.slots[0]?.values).toEqual({
        date: '2026-12-11',
        start: '09:00',
        what: '2026-03-06',
      });
    });

    it('leaves a starter with no date field as it is', () => {
      const undated = starter({
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'Cake' }, capacity: 1 }],
        groupBy: undefined,
      });
      expect(toDraft(undated, TODAY).template.slots[0]?.values).toEqual({ what: 'Cake' });
    });
  });

  it('groups by the field the starter groups by, and times reminders from its date anchor', () => {
    expect(toDraft(starter({ dateAnchor: 'date' }), TODAY).input.settings).toEqual({
      groupByFieldRefs: ['kind'],
      reminderFromFieldRef: 'date',
    });
    expect(
      toDraft(starter({ groupBy: undefined, dateAnchor: undefined }), TODAY).input.settings,
    ).toEqual({});
  });

  it('changes nothing in the starter it is given', () => {
    const before = structuredClone(TEST_STARTER);
    toDraft(TEST_STARTER, TODAY);
    expect(TEST_STARTER).toEqual(before);
  });
});

describe('findStarter', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('@/lib/site-starters');
  });

  // Mocks the registry rather than reading src/lib/site-starters.ts, which a
  // site fills in its own copy of: these tests must pass there too. The
  // modules are loaded again for it, so a test changes the languages shipped
  // through the `ship` loaded with them.
  async function withStarters(starters: SignupStarter[]) {
    vi.resetModules();
    vi.doMock('@/lib/site-starters', () => ({ SITE_STARTERS: starters }));
    return {
      findStarter: (await import('./signup-starters')).findStarter,
      ...(await import('@/i18n/testing/ship')),
    };
  }

  it('finds a site’s starter by its key', async () => {
    const { findStarter } = await withStarters([TEST_STARTER]);
    expect(findStarter('bake-sale')).toBe(TEST_STARTER);
  });

  it('finds nothing for a key no starter has, or no key', async () => {
    const { findStarter } = await withStarters([TEST_STARTER]);
    expect(findStarter('Bake-Sale')).toBeNull();
    expect(findStarter('potluck')).toBeNull();
    expect(findStarter(undefined)).toBeNull();
    expect(findStarter(['bake-sale'])).toBeNull();
    expect(findStarter('')).toBeNull();
  });

  it('finds nothing when the site has no starters', async () => {
    const { findStarter } = await withStarters([]);
    expect(findStarter('bake-sale')).toBeNull();
  });

  it('finds no starter in a language that hasn’t shipped to participants', async () => {
    const { findStarter, ship, shipOnlyEnglish } = await withStarters([
      starter({ locale: OTHER_LOCALE }),
    ]);
    shipOnlyEnglish();
    expect(findStarter('bake-sale')).toBeNull();
    ship('participant', ['en', OTHER_LOCALE]);
    expect(findStarter('bake-sale')?.locale).toBe(OTHER_LOCALE);
  });
});
