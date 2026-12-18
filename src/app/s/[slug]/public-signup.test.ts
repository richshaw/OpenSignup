import { describe, expect, it } from 'vitest';
import { toPublicSignup, toSignupViewSlots } from './public-signup';

// A row as getPublicSignup loads it, with every server-only column filled in,
// so a key that leaks shows up in the lists below.
const ROW = {
  id: 'sig_internal',
  workspaceId: 'ws_internal',
  organizerId: 'org_internal',
  slug: 'snack-duty-abc123',
  title: 'Snack duty',
  description: 'Bring something to share',
  status: 'open' as const,
  visibility: 'unlisted',
  tags: ['internal-tag'],
  opensAt: null,
  closesAt: new Date('2030-05-01T00:00:00Z'),
  settings: {
    requireEmail: false,
    sendReminders: true,
    groupByFieldRefs: ['date'],
    lockoutHoursBeforeSlot: 2,
    reminderFromFieldRef: 'date',
    confirmationMessage: 'Organizer-only note',
  },
  deletedAt: null,
  createdAt: new Date('2030-01-01T00:00:00Z'),
  updatedAt: new Date('2030-01-02T00:00:00Z'),
  fields: [
    {
      id: 'fld_internal',
      ref: 'date',
      label: 'Date',
      fieldType: 'date' as const,
      sortOrder: 0,
      config: { fieldType: 'date' as const },
    },
  ],
  slots: [
    {
      id: 'slot_1',
      workspaceId: 'ws_internal',
      signupId: 'sig_internal',
      ref: 'slot-1',
      values: { date: '2030-04-06' },
      slotAt: new Date('2030-04-06T12:00:00Z'),
      capacity: 3,
      status: 'open',
      sortOrder: 0,
      createdAt: new Date('2030-01-01T00:00:00Z'),
      updatedAt: new Date('2030-01-02T00:00:00Z'),
    },
  ],
  committedBySlot: { slot_1: 2 },
};

describe('toPublicSignup', () => {
  const pub = toPublicSignup(ROW, 'en');

  it('sends only the listed signup keys', () => {
    expect(Object.keys(pub).sort()).toEqual(
      [
        'closesAt',
        'committedBySlot',
        'description',
        'fields',
        'opensAt',
        'settings',
        'slots',
        'slug',
        'status',
        'title',
      ].sort(),
    );
    expect(Object.keys(pub.settings).sort()).toEqual(
      ['groupByFieldRefs', 'locale', 'requireEmail', 'sendReminders', 'showNamesAndNotes'].sort(),
    );
  });

  it('sends each slot in the shape the page renders', () => {
    expect(pub.slots).toHaveLength(1);
    expect(Object.keys(pub.slots[0]!).sort()).toEqual(
      [
        'capacity',
        'committed',
        'endAt',
        'hasTime',
        'id',
        'ref',
        'slotAt',
        'status',
        'values',
      ].sort(),
    );
    expect(pub.slots[0]).toMatchObject({
      committed: 2,
      slotAt: '2030-04-06T12:00:00.000Z',
      endAt: null,
    });
  });

  it('sends each field without its id or sort order', () => {
    expect(pub.fields).toHaveLength(1);
    expect(Object.keys(pub.fields[0]!).sort()).toEqual(
      ['config', 'fieldType', 'label', 'ref'].sort(),
    );
  });

  it('copies the settings it keeps, with their defaults', () => {
    expect(pub.settings).toEqual({
      requireEmail: false,
      sendReminders: true,
      showNamesAndNotes: false,
      groupByFieldRefs: ['date'],
      locale: 'en',
    });
    expect(toPublicSignup({ ...ROW, settings: {} }, 'en').settings).toEqual({
      requireEmail: true,
      sendReminders: true,
      showNamesAndNotes: false,
      groupByFieldRefs: [],
      locale: 'en',
    });
  });

  describe('who holds each slot', () => {
    const PEOPLE = { slot_1: [{ name: 'Pat', note: 'Bringing the trifle', quantity: 1 }] };

    it('lists them on each slot when the signup shows names and notes', () => {
      const shown = toPublicSignup(
        {
          ...ROW,
          settings: { ...ROW.settings, showNamesAndNotes: true },
          peopleBySlot: PEOPLE,
        },
        'en',
      );
      expect(shown.settings.showNamesAndNotes).toBe(true);
      expect(shown.slots[0]?.people).toEqual(PEOPLE.slot_1);
    });

    it('gives a slot nobody holds an empty list', () => {
      const shown = toPublicSignup(
        { ...ROW, settings: { ...ROW.settings, showNamesAndNotes: true }, peopleBySlot: {} },
        'en',
      );
      expect(shown.slots[0]?.people).toEqual([]);
    });

    // Loaded or not, nobody's name reaches the page or the API while the
    // setting is off.
    it('leaves them out when the signup does not show them', () => {
      const hidden = toPublicSignup({ ...ROW, peopleBySlot: PEOPLE }, 'en');
      expect(hidden.slots[0]).not.toHaveProperty('people');
    });
  });

  // The route works the language out as the page does, so a stored one that
  // no participant gets is never what the API names.
  it('sends the language it is given as settings.locale, never the stored one', () => {
    const stored = { ...ROW, settings: { ...ROW.settings, locale: 'xx' } };
    expect(toPublicSignup(stored, 'en').settings.locale).toBe('en');
  });

  // The page shows an open signup past its closing time as closed, and the
  // service refuses a sign-up to it, so the API says so too.
  it('sends an open signup whose closing time has passed as closed', () => {
    const now = Date.parse('2030-05-01T12:00:00Z');
    const past = { ...ROW, closesAt: new Date(now - 60 * 60 * 1000) };
    expect(toPublicSignup(past, 'en', now).status).toBe('closed');
    const ahead = { ...ROW, closesAt: new Date(now + 60 * 60 * 1000) };
    expect(toPublicSignup(ahead, 'en', now).status).toBe('open');
  });

  it('sends the description trimmed, as the page shows it', () => {
    expect(toPublicSignup({ ...ROW, description: '  Bring a dish \n' }, 'en').description).toBe(
      'Bring a dish',
    );
  });
});

describe('toSignupViewSlots', () => {
  // A night shift: a time with an end before its start.
  const shift = {
    ...ROW,
    fields: [
      ...ROW.fields,
      {
        id: 'fld_shift',
        ref: 'shift',
        label: 'Shift',
        fieldType: 'time' as const,
        sortOrder: 1,
        config: { fieldType: 'time' as const },
      },
    ],
  };
  const slotWith = (shiftValue: string) => ({
    ...shift,
    slots: [
      {
        ...ROW.slots[0]!,
        values: { date: '2030-04-06', shift: shiftValue },
        slotAt: new Date('2030-04-06T22:00:00Z'),
      },
    ],
  });
  const now = Date.parse('2030-01-01T00:00:00Z');

  it('gives a slot whose time has an end the instant it ends, the next morning for a night shift', () => {
    const [slot] = toSignupViewSlots(slotWith('22:00-02:00'), {}, now);
    expect(slot).toMatchObject({ hasTime: true, endAt: '2030-04-07T02:00:00.000Z' });
  });

  it('gives a slot with a start alone no end', () => {
    const [slot] = toSignupViewSlots(slotWith('22:00'), {}, now);
    expect(slot).toMatchObject({ hasTime: true, endAt: null });
  });
});
