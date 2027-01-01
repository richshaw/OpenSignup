import { describe, expect, it } from 'vitest';
import { getTestTranslator } from '@/i18n/testing/translator';
import type { SignupViewField, SignupViewSlot } from './signup-view-types';
import { slotLayout } from './slot-groups';

const tSlot = getTestTranslator('participant.slot');

const fields: SignupViewField[] = [
  { ref: 'item', label: 'Item', fieldType: 'text' },
  { ref: 'day', label: 'Day', fieldType: 'date' },
  { ref: 'note', label: 'Note', fieldType: 'text' },
];

const slot = (id: string, values: Record<string, unknown>): SignupViewSlot => ({
  id,
  ref: id,
  values,
  slotAt: null,
  hasTime: false,
  endAt: null,
  capacity: 1,
  status: 'open',
  committed: 0,
});

const slots = [
  slot('a', { item: 'Cake', day: '2026-06-01' }),
  slot('b', { item: 'Tea', day: '2026-06-02' }),
  slot('c', { item: 'Pie', day: '2026-06-01' }),
];

describe('slotLayout', () => {
  it('groups by the named field and titles each slot by the first other field', () => {
    const layout = slotLayout(fields, 'day', slots, 'en', tSlot);
    expect(layout.groupField?.ref).toBe('day');
    expect(layout.groupRef).toBe('day');
    expect(layout.primary?.ref).toBe('item');
    expect(layout.primaryRef).toBe('item');
    expect(layout.groups.map((g) => g.slots.map((s) => s.id))).toEqual([['a', 'c'], ['b']]);
  });

  it('puts days in order whatever order their slots are in, and slots without one last', () => {
    const late = slot('late', { item: 'Cups', day: '2026-06-09' });
    const none = slot('none', { item: 'Plates', day: '' });
    const layout = slotLayout(fields, 'day', [none, late, ...slots], 'en', tSlot);
    expect(layout.groups.map((g) => g.slots.map((s) => s.id))).toEqual([
      ['a', 'c'],
      ['b'],
      ['late'],
      ['none'],
    ]);
  });

  it('keeps any other groups in the order of their first slot', () => {
    const layout = slotLayout(fields, 'item', slots, 'en', tSlot);
    expect(layout.groups.map((g) => g.label)).toEqual(['Cake', 'Tea', 'Pie']);
  });

  it('puts every slot in one group, titled by the first field, when not grouped', () => {
    const layout = slotLayout(fields, null, slots, 'en', tSlot);
    expect(layout.groupField).toBeNull();
    expect(layout.groupRef).toBeNull();
    expect(layout.primaryRef).toBe('item');
    expect(layout.groups).toHaveLength(1);
  });

  it('treats a group ref no field has as not grouped', () => {
    const layout = slotLayout(fields, 'gone', slots, 'en', tSlot);
    expect(layout.groupField).toBeNull();
    expect(layout.groupRef).toBeNull();
    expect(layout.groups).toHaveLength(1);
  });

  it('titles a slot by the field after the group field when the group field comes first', () => {
    const layout = slotLayout(fields, 'item', slots, 'en', tSlot);
    expect(layout.primaryRef).toBe('day');
  });
});
