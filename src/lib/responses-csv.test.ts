import { describe, expect, it } from 'vitest';
import { TEST_LOCALES } from '@/i18n/testing/locales';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import { getTranslator } from '@/i18n/translator';
import {
  attachmentNamed,
  csvSeparator,
  responsesCsv,
  type ResponsesCsvInput,
} from './responses-csv';

const BOM = '﻿';

function rows(csv: string): string[] {
  expect(csv.startsWith(BOM)).toBe(true);
  return csv.slice(BOM.length).split('\n');
}

const base: ResponsesCsvInput = {
  fields: [
    { ref: 'date', label: 'Date', fieldType: 'date' },
    { ref: 'what', label: 'What', fieldType: 'text' },
  ],
  slots: [{ id: 'slot_1', values: { date: '2026-11-14', what: 'Fruit and water' } }],
  commitments: [
    {
      id: 'com_1',
      slotId: 'slot_1',
      participantName: 'Pat',
      participantEmail: 'pat@example.com',
      status: 'confirmed',
      quantity: 1,
      notes: null,
      createdAt: new Date('2026-10-01T09:30:00.000Z'),
    },
  ],
  ended: new Map(),
  siteColumns: [],
};

/** The file as an organizer reading English gets it. */
const inEnglish = (input: ResponsesCsvInput) =>
  responsesCsv(input, getTestTranslator('organizer.responses'), ',');

describe('responsesCsv', () => {
  it('writes one column per field, in field order, then the response columns', () => {
    expect(rows(inEnglish(base))).toEqual([
      'Date,What,Name,Email,Status,Spots,Notes,Signed up',
      '2026-11-14,Fruit and water,Pat,pat@example.com,confirmed,1,,2026-10-01T09:30:00.000Z',
    ]);
  });

  it('writes dates, times and numbers as their stored values, not display text', () => {
    const [, row] = rows(
      inEnglish({
        ...base,
        fields: [
          { ref: 'day', label: 'Day', fieldType: 'date' },
          { ref: 'at', label: 'At', fieldType: 'time' },
          { ref: 'qty', label: 'Qty', fieldType: 'number' },
          { ref: 'size', label: 'Size', fieldType: 'enum' },
        ],
        slots: [{ id: 'slot_1', values: { day: '2026-11-14', at: '18:30', qty: -2, size: 'L' } }],
      }),
    );
    expect(row?.startsWith('2026-11-14,18:30,-2,L,')).toBe(true);
  });

  it('leaves out values of fields that were deleted, and blanks missing ones', () => {
    const [header, row] = rows(
      inEnglish({
        ...base,
        slots: [{ id: 'slot_1', values: { what: 'Juice', gone: 'old value' } }],
      }),
    );
    expect(header).toBe('Date,What,Name,Email,Status,Spots,Notes,Signed up');
    expect(row).not.toContain('old value');
    expect(row?.startsWith(',Juice,Pat,')).toBe(true);
  });

  it('says removed, moved or released where the Responses tab does, and keeps a participant cancel', () => {
    const commitment = base.commitments[0]!;
    const out = rows(
      inEnglish({
        ...base,
        commitments: [
          { ...commitment, id: 'com_a', status: 'cancelled' },
          { ...commitment, id: 'com_b', status: 'cancelled' },
          { ...commitment, id: 'com_c', status: 'cancelled' },
          { ...commitment, id: 'com_d', status: 'cancelled' },
        ],
        ended: new Map([
          ['com_a', 'removed'],
          ['com_b', 'moved'],
          ['com_d', 'released'],
        ]),
      }),
    );
    expect(out.slice(1).map((line) => line.split(',')[4])).toEqual([
      'removed',
      'moved',
      'cancelled',
      'released',
    ]);
  });

  it('says held for a sign-up that isn’t final yet', () => {
    const [, row] = rows(
      inEnglish({ ...base, commitments: [{ ...base.commitments[0]!, status: 'tentative' }] }),
    );
    expect(row?.split(',')[4]).toBe('held');
  });

  it('gives repeated labels distinct headers, the fixed columns included', () => {
    const [header] = rows(
      inEnglish({
        ...base,
        fields: [
          { ref: 'start', label: 'Time', fieldType: 'time' },
          { ref: 'end', label: 'Time', fieldType: 'time' },
          { ref: 'who', label: 'Name', fieldType: 'text' },
        ],
      }),
    );
    expect(header).toBe('Time,Time (2),Name (2),Name,Email,Status,Spots,Notes,Signed up');
  });

  it('defuses formulas in headers and text, but leaves negative numbers as numbers', () => {
    const [header, row] = rows(
      inEnglish({
        ...base,
        fields: [
          { ref: 'sum', label: '=SUM(A1)', fieldType: 'text' },
          { ref: 'n', label: 'N', fieldType: 'number' },
        ],
        slots: [{ id: 'slot_1', values: { sum: '-1+1', n: -3 } }],
      }),
    );
    expect(header?.startsWith("'=SUM(A1),N,")).toBe(true);
    expect(row?.startsWith("'-1+1,-3,")).toBe(true);
  });

  it('quotes commas, quotes and line breaks', () => {
    const commitment = base.commitments[0]!;
    const csv = inEnglish({
      ...base,
      commitments: [{ ...commitment, participantName: 'Pat "P", Jr', notes: 'a\nb' }],
    });
    expect(csv).toContain(',"Pat ""P"", Jr",');
    expect(csv).toContain(',"a\nb",');
  });

  it('writes the header alone when nobody has signed up', () => {
    expect(rows(inEnglish({ ...base, commitments: [] }))).toEqual([
      'Date,What,Name,Email,Status,Spots,Notes,Signed up',
    ]);
  });
});

describe.each(TEST_LOCALES)('responsesCsv for an organizer reading %s', (locale) => {
  const t = getStandInTranslator(locale, 'organizer.responses');
  const say = (key: string) => `organizer.responses.${key} in ${locale}`;

  it('names the response columns and each status in that language, and nothing else', () => {
    const commitment = base.commitments[0]!;
    const out = rows(
      responsesCsv(
        {
          ...base,
          commitments: [
            { ...commitment, id: 'com_a' },
            { ...commitment, id: 'com_b', status: 'cancelled' },
            { ...commitment, id: 'com_c', status: 'cancelled', notes: 'Bringing cups' },
          ],
          ended: new Map([['com_c', 'removed']]),
        },
        t,
        ',',
      ),
    );
    expect(out).toEqual([
      [
        // The organizer's own labels, as written.
        'Date',
        'What',
        say('table.name'),
        say('table.email'),
        say('table.status'),
        say('table.spots'),
        say('table.notes'),
        say('csv.signedUp'),
      ].join(','),
      // Values, names, counts and the signed-up time as stored.
      `2026-11-14,Fruit and water,Pat,pat@example.com,${say('status.confirmed')},1,,2026-10-01T09:30:00.000Z`,
      `2026-11-14,Fruit and water,Pat,pat@example.com,${say('status.cancelled')},1,,2026-10-01T09:30:00.000Z`,
      `2026-11-14,Fruit and water,Pat,pat@example.com,${say('status.removed')},1,Bringing cups,2026-10-01T09:30:00.000Z`,
    ]);
  });

  it('gives a field label that matches a column’s name in that language a header of its own', () => {
    const [header] = rows(
      responsesCsv(
        {
          ...base,
          fields: [
            { ref: 'who', label: say('table.name'), fieldType: 'text' },
            // English's column name is just a label here.
            { ref: 'name', label: 'Name', fieldType: 'text' },
          ],
        },
        t,
        ',',
      ),
    );
    expect(header?.split(',').slice(0, 3)).toEqual([
      `${say('table.name')} (2)`,
      'Name',
      say('table.name'),
    ]);
  });
});

describe('csvSeparator', () => {
  it('is a comma where decimals are written with a point', () => {
    expect(csvSeparator('en')).toBe(',');
  });

  it('is a semicolon where decimals are written with a comma, as Excel splits there', () => {
    expect(csvSeparator('sv')).toBe(';');
    expect(csvSeparator('de')).toBe(';');
  });
});

describe('responsesCsv with a semicolon separator', () => {
  const sv = getTranslator('sv', 'organizer.responses', {
    onError: (error) => {
      throw error;
    },
  });
  const inSwedish = (input: ResponsesCsvInput) => responsesCsv(input, sv, ';');

  it('splits cells on semicolons, keeps the BOM and the stored values', () => {
    expect(
      rows(
        inSwedish({
          ...base,
          fields: [...base.fields, { ref: 'qty', label: 'Qty', fieldType: 'number' }],
          slots: [{ id: 'slot_1', values: { date: '2026-11-14', what: 'Frukt', qty: 1.5 } }],
        }),
      ),
    ).toEqual([
      'Date;What;Qty;Namn;E-post;Status;Antal platser;Kommentar;Anmäld',
      `2026-11-14;Frukt;1.5;Pat;pat@example.com;${sv('status.confirmed')};1;;2026-10-01T09:30:00.000Z`,
    ]);
  });

  it('writes an amount of money with a decimal comma, so a spreadsheet there reads a number', () => {
    const out = rows(
      inSwedish({
        ...base,
        fields: [{ ref: 'price', label: 'Pris', fieldType: 'money' }],
        slots: [
          { id: 'slot_1', values: { price: 22.5 } },
          { id: 'slot_2', values: { price: 10 } },
        ],
        commitments: [
          base.commitments[0]!,
          { ...base.commitments[0]!, id: 'com_2', slotId: 'slot_2' },
        ],
      }),
    );
    expect(out.slice(1).map((line) => line.split(';')[0])).toEqual(['"22,5"', '10']);
  });

  it('quotes semicolons, commas, quotes and line breaks', () => {
    const commitment = base.commitments[0]!;
    const csv = inSwedish({
      ...base,
      commitments: [
        { ...commitment, participantName: 'Pat; Sam', notes: 'Kaffe, te' },
        { ...commitment, id: 'com_2', participantName: 'Pat "P"', notes: 'a\nb' },
      ],
    });
    expect(csv).toContain(';"Pat; Sam";');
    expect(csv).toContain(';"Kaffe, te";');
    expect(csv).toContain(';"Pat ""P""";');
    expect(csv).toContain(';"a\nb";');
  });
});

describe('responsesCsv with the default separator', () => {
  it('writes an amount of money as stored', () => {
    const [, row] = rows(
      inEnglish({
        ...base,
        fields: [{ ref: 'price', label: 'Price', fieldType: 'money' }],
        slots: [{ id: 'slot_1', values: { price: 22.5 } }],
      }),
    );
    expect(row?.startsWith('22.5,Pat,')).toBe(true);
  });

  it('leaves a semicolon in a cell unquoted, as before', () => {
    const commitment = base.commitments[0]!;
    const csv = inEnglish({ ...base, commitments: [{ ...commitment, notes: 'cups; plates' }] });
    expect(csv).toContain(',cups; plates,');
  });
});

describe('responsesCsv: a site’s own columns', () => {
  const [pat] = base.commitments;
  const people = [pat!, { ...pat!, id: 'com_2', participantName: 'Sam' }];

  it('go last, a value for each sign-up', () => {
    const csv = inEnglish({
      ...base,
      commitments: people,
      siteColumns: [
        { header: 'Badge', value: (c) => (c.id === 'com_1' ? 'B-12' : null) },
        { header: 'Hours', value: (c) => (c.id === 'com_1' ? -1.5 : 0) },
      ],
    });
    expect(rows(csv)).toEqual([
      'Date,What,Name,Email,Status,Spots,Notes,Signed up,Badge,Hours',
      '2026-11-14,Fruit and water,Pat,pat@example.com,confirmed,1,,2026-10-01T09:30:00.000Z,B-12,-1.5',
      '2026-11-14,Fruit and water,Sam,pat@example.com,confirmed,1,,2026-10-01T09:30:00.000Z,,0',
    ]);
  });

  it('are escaped as the rest are, headings too, so none runs as a formula', () => {
    const [header, row] = rows(
      inEnglish({
        ...base,
        siteColumns: [
          { header: '=Badge', value: () => '=HYPERLINK("https://example.com")' },
          { header: 'Course, level', value: () => '+1' },
        ],
      }),
    );
    expect(header?.endsWith(`,Signed up,'=Badge,"Course, level"`)).toBe(true);
    expect(row?.endsWith(`,"'=HYPERLINK(""https://example.com"")",'+1`)).toBe(true);
  });

  it('are split as the rest are where a spreadsheet splits on semicolons', () => {
    const csv = responsesCsv(
      { ...base, siteColumns: [{ header: 'Badge', value: () => 'B;12' }] },
      getTestTranslator('organizer.responses'),
      ';',
    );
    const [header, row] = rows(csv);
    expect(header?.endsWith(';Signed up;Badge')).toBe(true);
    expect(row?.endsWith(';"B;12"')).toBe(true);
  });

  it('are the ones renamed when a heading is taken', () => {
    const [header] = rows(
      inEnglish({
        ...base,
        siteColumns: ['What', 'Status', 'Badge', 'Badge'].map((h) => ({
          header: h,
          value: () => null,
        })),
      }),
    );
    expect(header).toBe(
      'Date,What,Name,Email,Status,Spots,Notes,Signed up,What (2),Status (2),Badge,Badge (2)',
    );
  });
});

describe('attachmentNamed', () => {
  it('names an ASCII file as before', () => {
    expect(attachmentNamed('snack-duty-responses.csv')).toBe(
      'attachment; filename="snack-duty-responses.csv"',
    );
  });

  it('gives a name with å, ä or ö in filename*, with a plain fallback beside it', () => {
    const name = getTranslator('sv', 'organizer.responses', {
      onError: (error) => {
        throw error;
      },
    })('csv.fileName', { slug: 'snack-duty' });
    expect(name).toBe('snack-duty-anmälningar.csv');
    expect(attachmentNamed(name)).toBe(
      `attachment; filename="snack-duty-anmalningar.csv"; filename*=UTF-8''snack-duty-anm%C3%A4lningar.csv`,
    );
  });

  it('keeps quotes out of the plain name and encodes what RFC 5987 refuses', () => {
    expect(attachmentNamed('a "b" (ü).csv')).toBe(
      `attachment; filename="a _b_ (u).csv"; filename*=UTF-8''a%20%22b%22%20%28%C3%BC%29.csv`,
    );
  });
});
