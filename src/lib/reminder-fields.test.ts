import { describe, expect, it } from 'vitest';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import {
  chooseAnchorRef,
  parseTimeValue,
  pickAnchorRef,
  rangeMinutes,
  resolveAnchorRef,
  slotEndAt,
  slotTimeOfDay,
  timeValueOf,
} from './reminder-fields';

const date = (ref: string, sortOrder: number) => ({ ref, fieldType: 'date' as const, sortOrder });
const text = (ref: string, sortOrder: number) => ({ ref, fieldType: 'text' as const, sortOrder });

describe('pickAnchorRef', () => {
  it('returns null when there is no date field', () => {
    expect(pickAnchorRef([text('what', 0)])).toBeNull();
    expect(pickAnchorRef([])).toBeNull();
  });

  it('picks the first date field by sortOrder, whatever order the caller passed', () => {
    expect(pickAnchorRef([date('return', 2), text('what', 0), date('depart', 1)])).toBe('depart');
  });

  it('breaks a sortOrder tie by ref, in code-point order', () => {
    // Matches migration 0005's COLLATE "C" tiebreak exactly.
    expect(pickAnchorRef([date('b-day', 1), date('a-day', 1)])).toBe('a-day');
    expect(pickAnchorRef([date('ab', 1), date('a-b', 1)])).toBe('a-b');
  });
});

describe('resolveAnchorRef', () => {
  const fields = [text('what', 0), date('depart', 1), date('return', 2)];

  it('keeps a ref that still names a date field, even when it is not the first', () => {
    expect(resolveAnchorRef({ reminderFromFieldRef: 'return' }, fields)).toBe('return');
  });

  it('moves to the first date field when the ref names nothing', () => {
    expect(resolveAnchorRef({ reminderFromFieldRef: 'gone' }, fields)).toBe('depart');
    expect(resolveAnchorRef({}, fields)).toBe('depart');
  });

  it('moves when the ref names a field that is no longer a date', () => {
    expect(resolveAnchorRef({ reminderFromFieldRef: 'what' }, fields)).toBe('depart');
  });

  it('resolves to null once no date field is left', () => {
    expect(resolveAnchorRef({ reminderFromFieldRef: 'depart' }, [text('what', 0)])).toBeNull();
  });
});

describe('chooseAnchorRef', () => {
  const fields = [text('what', 0), date('depart', 1), date('return', 2)];

  it('takes a requested ref that names a date field', () => {
    expect(chooseAnchorRef('return', 'depart', fields)).toEqual({ ok: true, value: 'return' });
  });

  it('refuses a requested ref that is not a date field, saying which', () => {
    expect(chooseAnchorRef('what', 'depart', fields)).toEqual({
      ok: false,
      error: {
        code: 'invalid_input',
        message: "reminderFromFieldRef must name one of the signup's date fields",
        field: 'settings.reminderFromFieldRef',
        received: 'what',
      },
    });
  });

  it('keeps the current ref when nothing is requested and it still names a date field', () => {
    expect(chooseAnchorRef(undefined, 'return', fields)).toEqual({ ok: true, value: 'return' });
  });

  it('falls back to the first date field when nothing is requested and the current ref is stale', () => {
    expect(chooseAnchorRef(undefined, 'gone', fields)).toEqual({ ok: true, value: 'depart' });
    expect(chooseAnchorRef(undefined, undefined, fields)).toEqual({ ok: true, value: 'depart' });
  });

  it('is null when nothing is requested and the signup has no date field', () => {
    expect(chooseAnchorRef(undefined, undefined, [text('what', 0)])).toEqual({
      ok: true,
      value: null,
    });
  });
});

describe('slotTimeOfDay', () => {
  // A trip: reminders come from the departure date, so the departure time is
  // the one paired with it.
  const field = (
    ref: string,
    fieldType: 'date' | 'time',
    sortOrder: number,
  ): SlotFieldDefinition => ({
    id: `fld_${ref}`,
    ref,
    label: ref,
    fieldType,
    sortOrder,
    config: { fieldType },
  });
  const trip = [
    field('depart-date', 'date', 0),
    field('depart-time', 'time', 1),
    field('return-date', 'date', 2),
    field('return-time', 'time', 3),
  ];
  const settings = { reminderFromFieldRef: 'depart-date' };

  it('is the paired time when the slot fills it in', () => {
    expect(
      slotTimeOfDay(settings, trip, { 'depart-date': '2026-11-18', 'depart-time': '09:30' }),
    ).toBe('09:30');
  });

  it('is null when the paired time is blank, even with another time filled in', () => {
    expect(
      slotTimeOfDay(settings, trip, { 'depart-date': '2026-11-18', 'return-time': '17:00' }),
    ).toBeNull();
  });

  it('is null for a value that is not a real time', () => {
    expect(
      slotTimeOfDay(settings, trip, { 'depart-date': '2026-11-18', 'depart-time': '24:00' }),
    ).toBeNull();
  });

  it('is the start of a time with an end', () => {
    expect(
      slotTimeOfDay(settings, trip, { 'depart-date': '2026-11-18', 'depart-time': '09:30-12:00' }),
    ).toBe('09:30');
  });

  describe('slotEndAt', () => {
    const at = new Date('2026-11-18T09:30:00.000Z');

    it('is the slot’s instant plus the length of its time', () => {
      expect(
        slotEndAt(at, settings, trip, {
          'depart-date': '2026-11-18',
          'depart-time': '09:30-12:00',
        }),
      ).toEqual(new Date('2026-11-18T12:00:00.000Z'));
    });

    it('ends the next morning when the end is before the start', () => {
      const night = new Date('2026-11-18T22:00:00.000Z');
      expect(
        slotEndAt(night, settings, trip, {
          'depart-date': '2026-11-18',
          'depart-time': '22:00-02:00',
        }),
      ).toEqual(new Date('2026-11-19T02:00:00.000Z'));
    });

    it('is null for a time with no end, or a slot with no instant', () => {
      expect(
        slotEndAt(at, settings, trip, { 'depart-date': '2026-11-18', 'depart-time': '09:30' }),
      ).toBeNull();
      expect(slotEndAt(null, settings, trip, { 'depart-time': '09:30-12:00' })).toBeNull();
    });
  });
});

describe('parseTimeValue', () => {
  it('reads a time alone', () => {
    expect(parseTimeValue('09:00')).toEqual({ start: '09:00', end: null });
  });

  it('reads a start and an end', () => {
    expect(parseTimeValue('09:00-12:30')).toEqual({ start: '09:00', end: '12:30' });
  });

  it('takes an end before the start, as a night shift has', () => {
    expect(parseTimeValue('22:00-02:00')).toEqual({ start: '22:00', end: '02:00' });
  });

  it.each([
    ['', 'blank'],
    ['9:00', 'one-digit hour'],
    ['09:00-', 'no end after the dash'],
    ['-12:00', 'no start'],
    ['09:00-24:00', 'an end that is not a time'],
    ['09:00-10:00-11:00', 'three times'],
    ['09:00 - 12:00', 'spaces'],
  ])('is null for %j (%s)', (value) => {
    expect(parseTimeValue(value)).toBeNull();
  });

  it('is null for a value that is not a string', () => {
    expect(parseTimeValue(900)).toBeNull();
    expect(parseTimeValue(null)).toBeNull();
  });
});

describe('timeValueOf', () => {
  it('joins a start and an end, and gives a start alone without one', () => {
    expect(timeValueOf('09:00', '12:00')).toBe('09:00-12:00');
    expect(timeValueOf('09:00', null)).toBe('09:00');
    expect(timeValueOf('09:00', '')).toBe('09:00');
  });
});

describe('rangeMinutes', () => {
  it('counts forward from the start to the end', () => {
    expect(rangeMinutes('09:00', '12:30')).toBe(210);
  });

  it('goes on past midnight when the end is before the start', () => {
    expect(rangeMinutes('22:00', '02:00')).toBe(240);
  });

  it('counts an end equal to the start as a whole day', () => {
    expect(rangeMinutes('09:00', '09:00')).toBe(1440);
  });
});
