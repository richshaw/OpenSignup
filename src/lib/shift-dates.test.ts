import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addDays,
  dateFieldRefs,
  dateRange,
  daysBetween,
  earliestDate,
  shiftSlotDates,
  todayUtc,
} from './shift-dates';

describe('daysBetween', () => {
  it('counts whole days from one date to the next', () => {
    expect(daysBetween('2026-09-05', '2026-09-12')).toBe(7);
    expect(daysBetween('2026-09-05', '2026-09-05')).toBe(0);
  });

  it('is negative when the second date is earlier', () => {
    expect(daysBetween('2026-09-12', '2026-09-05')).toBe(-7);
  });

  it('counts across months, years and a leap day', () => {
    expect(daysBetween('2026-01-31', '2026-03-01')).toBe(29);
    expect(daysBetween('2028-01-31', '2028-03-01')).toBe(30);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2026-09-05', '2027-09-04')).toBe(364);
  });

  it('counts the days a clock change falls between as whole days', () => {
    // Dates have no time zone: a daylight saving change is not an hour off.
    expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31);
    expect(daysBetween('2026-10-20', '2026-11-10')).toBe(21);
  });
});

describe('addDays', () => {
  it('moves a date forward or back by whole days', () => {
    expect(addDays('2026-09-05', 7)).toBe('2026-09-12');
    expect(addDays('2026-09-12', -7)).toBe('2026-09-05');
    expect(addDays('2026-09-05', 0)).toBe('2026-09-05');
  });

  it('rolls over months and years, and knows leap years', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  });

  it('writes the year with four digits', () => {
    expect(addDays('1900-01-02', -1)).toBe('1900-01-01');
  });
});

describe('earliestDate', () => {
  it('is the earliest date in any of the date fields', () => {
    const slots = [
      { what: 'Snacks', date: '2026-09-12', setup: '2026-09-11' },
      { what: 'Drinks', date: '2026-09-05' },
      { what: 'Cups', date: '2026-09-19', setup: '2026-09-04' },
    ];
    expect(earliestDate(slots, ['date'])).toBe('2026-09-05');
    expect(earliestDate(slots, ['date', 'setup'])).toBe('2026-09-04');
  });

  it('is null when no slot has a date', () => {
    expect(earliestDate([{ what: 'Snacks' }, { date: '' }], ['date'])).toBeNull();
    expect(earliestDate([], ['date'])).toBeNull();
    expect(earliestDate([{ date: '2026-09-05' }], [])).toBeNull();
  });

  it('passes over a value that is not a real date', () => {
    const slots = [{ date: 'next Saturday' }, { date: '1066-10-14' }, { date: '2026-09-05' }];
    expect(earliestDate(slots, ['date'])).toBe('2026-09-05');
  });
});

describe('dateRange', () => {
  it('is the earliest and latest date in any of the date fields', () => {
    const slots = [
      { what: 'Snacks', date: '2026-09-12', setup: '2026-09-26' },
      { what: 'Drinks', date: '2026-09-05' },
      { what: 'Cups', date: '2026-09-19', setup: '2026-09-04' },
    ];
    expect(dateRange(slots, ['date'])).toEqual({ first: '2026-09-05', last: '2026-09-19' });
    expect(dateRange(slots, ['date', 'setup'])).toEqual({
      first: '2026-09-04',
      last: '2026-09-26',
    });
  });

  it('starts and ends on the same day when only one date is set', () => {
    expect(dateRange([{ date: '2026-09-05' }, { date: '' }], ['date'])).toEqual({
      first: '2026-09-05',
      last: '2026-09-05',
    });
  });

  it('is null when no slot has a real date', () => {
    expect(dateRange([{ what: 'Snacks' }, { date: 'next Saturday' }], ['date'])).toBeNull();
    expect(dateRange([{ date: '2026-09-05' }], [])).toBeNull();
  });
});

describe('shiftSlotDates', () => {
  it('moves every date by the days between the earliest and the new first date', () => {
    const slots = [
      { what: 'Snacks', date: '2026-09-12' },
      { what: 'Drinks', date: '2026-09-05' },
      { what: 'Cups', date: '2026-09-19' },
    ];
    expect(shiftSlotDates(slots, ['date'], '2027-09-04')).toEqual({
      values: [
        { what: 'Snacks', date: '2027-09-11' },
        { what: 'Drinks', date: '2027-09-04' },
        { what: 'Cups', date: '2027-09-18' },
      ],
      days: 364,
    });
  });

  it('keeps the days between slots across a month and a leap day', () => {
    const slots = [{ date: '2027-02-27' }, { date: '2027-03-02' }];
    expect(shiftSlotDates(slots, ['date'], '2028-02-27')).toEqual({
      values: [{ date: '2028-02-27' }, { date: '2028-03-01' }],
      days: 365,
    });
  });

  it('moves every date field by the same days, from the earliest date in any of them', () => {
    const slots = [
      { date: '2026-09-12', setup: '2026-09-11' },
      { date: '2026-09-19', setup: '' },
    ];
    expect(shiftSlotDates(slots, ['date', 'setup'], '2026-10-09')).toEqual({
      values: [
        { date: '2026-10-10', setup: '2026-10-09' },
        { date: '2026-10-17', setup: '' },
      ],
      days: 28,
    });
  });

  it('can move the dates earlier', () => {
    expect(shiftSlotDates([{ date: '2026-09-12' }], ['date'], '2026-09-05')).toEqual({
      values: [{ date: '2026-09-05' }],
      days: -7,
    });
  });

  it('leaves other fields, blank values and values that are not dates as they are', () => {
    const slots = [
      { what: 'Snacks', when: '2026-09-12', time: '09:00', spots: 3, note: 'Sat 9am' },
      { what: 'Drinks', when: '   ' },
      { what: 'Cups', when: 'TBD' },
      { what: 'Plates', when: null },
      { what: 'Napkins' },
    ];
    expect(shiftSlotDates(slots, ['when'], '2026-09-19')).toEqual({
      values: [
        { what: 'Snacks', when: '2026-09-19', time: '09:00', spots: 3, note: 'Sat 9am' },
        { what: 'Drinks', when: '   ' },
        { what: 'Cups', when: 'TBD' },
        { what: 'Plates', when: null },
        { what: 'Napkins' },
      ],
      days: 7,
    });
  });

  it('moves nothing when no slot has a date, or the first date is already the earliest', () => {
    const undated = [{ what: 'Snacks' }, { what: 'Drinks', date: '' }];
    expect(shiftSlotDates(undated, ['date'], '2026-09-19')).toEqual({ values: undated, days: 0 });
    const dated = [{ date: '2026-09-12' }, { date: '2026-09-19' }];
    expect(shiftSlotDates(dated, ['date'], '2026-09-12')).toEqual({ values: dated, days: 0 });
    expect(shiftSlotDates(dated, [], '2027-01-01')).toEqual({ values: dated, days: 0 });
  });

  it('leaves the values it was given unchanged', () => {
    const slots = [{ date: '2026-09-12' }];
    shiftSlotDates(slots, ['date'], '2027-01-01');
    expect(slots).toEqual([{ date: '2026-09-12' }]);
  });
});

describe('dateFieldRefs', () => {
  it('names the date fields, in their order, and no others', () => {
    const fields = [
      { ref: 'what', fieldType: 'text' },
      { ref: 'day', fieldType: 'date' },
      { ref: 'start', fieldType: 'time' },
      { ref: 'spots', fieldType: 'number' },
      { ref: 'kind', fieldType: 'enum' },
      { ref: 'until', fieldType: 'date' },
    ];
    expect(dateFieldRefs(fields)).toEqual(['day', 'until']);
  });

  it('is empty when no field is a date', () => {
    expect(dateFieldRefs([])).toEqual([]);
    expect(dateFieldRefs([{ ref: 'what', fieldType: 'text' }])).toEqual([]);
  });
});

describe('todayUtc', () => {
  it("is the UTC day of the moment it's given, whatever the hour", () => {
    expect(todayUtc(new Date('2026-09-12T00:00:00Z'))).toBe('2026-09-12');
    expect(todayUtc(new Date('2026-09-12T23:59:59.999Z'))).toBe('2026-09-12');
    // Late evening west of UTC is already tomorrow in UTC.
    expect(todayUtc(new Date('2026-09-12T20:30:00-07:00'))).toBe('2026-09-13');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is the UTC day now when given nothing', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-31T23:30:00Z'));
    expect(todayUtc()).toBe('2027-01-31');
  });
});
