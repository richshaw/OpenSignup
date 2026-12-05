import { describe, expect, it } from 'vitest';
import { makeId } from '@/lib/ids';
import { MAX_JSON_BODY_BYTES } from '@/lib/request-body';
import {
  MAX_BULK_SLOT_ROWS,
  MAX_REORDER_IDS,
  MAX_SLOT_UPDATE_ROWS,
  SlotBulkInputSchema,
  SlotCapacitySchema,
  SlotCreateInputSchema,
  SlotReorderInputSchema,
  SlotUpdateBulkInputSchema,
  SlotUpdateInputSchema,
} from './slots';
import { SlotFieldReorderInputSchema } from './slot-fields';

describe('SlotCapacitySchema', () => {
  it('takes a whole number from 1 up to the int column maximum, or null for no limit', () => {
    for (const ok of [1, 2, 500, 2_147_483_647, null]) {
      expect(SlotCapacitySchema.safeParse(ok).success).toBe(true);
    }
  });

  it('refuses zero, negatives, fractions, a number past the int column and anything not a number', () => {
    for (const bad of [0, -1, 1.5, 2_147_483_648, '2', undefined]) {
      expect(SlotCapacitySchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('slot inputs keep their own capacity defaults', () => {
  it('a single create defaults to 1', () => {
    expect(SlotCreateInputSchema.parse({}).capacity).toBe(1);
  });

  it('a bulk row and an update leave an omitted capacity unset', () => {
    expect(SlotBulkInputSchema.parse({ rows: [{}] }).rows[0]?.capacity).toBeUndefined();
    expect(SlotUpdateInputSchema.parse({}).capacity).toBeUndefined();
  });

  it('every input refuses a capacity the shared rule refuses', () => {
    expect(SlotCreateInputSchema.safeParse({ capacity: 0 }).success).toBe(false);
    expect(SlotBulkInputSchema.safeParse({ rows: [{ capacity: 1.5 }] }).success).toBe(false);
    expect(SlotUpdateInputSchema.safeParse({ capacity: -2 }).success).toBe(false);
  });
});

describe('SlotUpdateBulkInputSchema', () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ slotId: `slot_${i}`, capacity: 2 }));

  it('takes 200 rows and refuses 201', () => {
    expect(MAX_SLOT_UPDATE_ROWS).toBe(200);
    expect(SlotUpdateBulkInputSchema.safeParse({ slots: rows(200) }).success).toBe(true);
    const over = SlotUpdateBulkInputSchema.safeParse({ slots: rows(201) });
    expect(over.error?.issues[0]).toMatchObject({ code: 'too_big', path: ['slots'] });
  });

  it('caps an update lower than a bulk add, which still takes its own maximum', () => {
    expect(MAX_SLOT_UPDATE_ROWS).toBeLessThan(MAX_BULK_SLOT_ROWS);
    const adds = Array.from({ length: MAX_BULK_SLOT_ROWS }, () => ({}));
    expect(SlotBulkInputSchema.safeParse({ rows: adds }).success).toBe(true);
  });
});

describe.each([
  ['slot', SlotReorderInputSchema, 'slotIds'],
  ['fld', SlotFieldReorderInputSchema, 'fieldIds'],
] as const)('reordering %s ids', (prefix, schema, key) => {
  it('takes more ids than fit in a body, so no real reorder meets its cap', () => {
    const ids = Array(MAX_REORDER_IDS + 1).fill(makeId(prefix));
    expect(JSON.stringify({ [key]: ids }).length).toBeGreaterThan(MAX_JSON_BODY_BYTES);
    expect(schema.safeParse({ [key]: ids.slice(1) }).success).toBe(true);
  });

  it('records at most one issue per id it takes for a body-sized array of wrong items', () => {
    const result = schema.safeParse({ [key]: Array(499_990).fill(0) });
    expect(result.error?.issues[0]).toMatchObject({ code: 'too_big', path: [key] });
    expect(result.error?.issues.length).toBe(MAX_REORDER_IDS + 1);
  });
});
