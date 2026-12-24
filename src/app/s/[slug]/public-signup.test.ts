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
  heldBySlot: {},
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
      ['groupByFieldRefs', 'locale', 'requireEmail', 'sendReminders'].sort(),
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

  // Only a site that holds sign-ups has any, so every other site's answer is
  // the same as ever.
  it('says how many of a slot’s spots are only held, where any are', () => {
    const [slot] = toPublicSignup({ ...ROW, heldBySlot: { slot_1: 1 } }, 'en').slots;
    expect(slot).toMatchObject({ committed: 2, held: 1 });
    expect(pub.slots[0]).not.toHaveProperty('held');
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
      groupByFieldRefs: ['date'],
      locale: 'en',
    });
    expect(toPublicSignup({ ...ROW, settings: {} }, 'en').settings).toEqual({
      requireEmail: true,
      sendReminders: true,
      groupByFieldRefs: [],
      locale: 'en',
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
