import { beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '@/lib/result';
import { serviceError } from '@/lib/errors';
import { DraftFieldSchema } from '@/lib/magic-compose/prompt';
import { SlotFieldUpdateInputSchema } from '@/schemas/slot-fields';
import { SlotBulkRowSchema, SlotUpdateInputSchema, SlotUpdateRowSchema } from '@/schemas/slots';
import { connectTestClient } from '../testing/client';
import { unitContext } from '../testing/fixtures';
import { addFieldTool, deleteFieldTool, reorderFieldsTool, updateFieldTool } from './fields';
import {
  addSlotsTool,
  deleteSlotTool,
  reorderSlotsTool,
  updateSlotsTool,
  updateSlotTool,
} from './slots';

// runTool records each failed call; the record has its own tests
// (failed-calls.test.ts), and these calls fail on purpose with no database.
vi.mock('@/mcp/failed-calls', () => ({ recordFailedCall: async () => {} }));

const fields = {
  addField: vi.fn(),
  updateField: vi.fn(),
  deleteField: vi.fn(),
  reorderFields: vi.fn(),
};
const slots = {
  addSlotsBulk: vi.fn(),
  updateSlot: vi.fn(),
  updateSlotsBulk: vi.fn(),
  deleteSlot: vi.fn(),
  reorderSlots: vi.fn(),
};
vi.mock('@/services/slot-fields', () => ({
  addField: (...a: unknown[]) => fields.addField(...a),
  updateField: (...a: unknown[]) => fields.updateField(...a),
  deleteField: (...a: unknown[]) => fields.deleteField(...a),
  reorderFields: (...a: unknown[]) => fields.reorderFields(...a),
}));
vi.mock('@/services/slots', () => ({
  addSlotsBulk: (...a: unknown[]) => slots.addSlotsBulk(...a),
  updateSlot: (...a: unknown[]) => slots.updateSlot(...a),
  updateSlotsBulk: (...a: unknown[]) => slots.updateSlotsBulk(...a),
  deleteSlot: (...a: unknown[]) => slots.deleteSlot(...a),
  reorderSlots: (...a: unknown[]) => slots.reorderSlots(...a),
}));
vi.mock('@/mcp/links', () => ({ signupLinks: () => ({ edit: 'e', preview: 'v', public: 'p' }) }));

const TOOLS = [
  addFieldTool,
  updateFieldTool,
  reorderFieldsTool,
  deleteFieldTool,
  addSlotsTool,
  updateSlotTool,
  updateSlotsTool,
  deleteSlotTool,
  reorderSlotsTool,
];
const ctx = unitContext();
const field = {
  id: 'fld_1',
  ref: 'what',
  label: 'What',
  fieldType: 'text',
  sortOrder: 0,
  config: { fieldType: 'text', maxLength: 200 },
};
const slot = {
  id: 'slot_1',
  signupId: 'sig_1',
  workspaceId: 'ws_1',
  values: { what: 'x' },
  capacity: 1,
  sortOrder: 0,
  status: 'open',
  slotAt: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

beforeEach(() => {
  for (const f of [...Object.values(fields), ...Object.values(slots)]) f.mockReset();
});

describe('field tools', () => {
  it('add_field takes the create_signup field shape and builds the config itself', async () => {
    fields.addField.mockResolvedValueOnce(
      ok({
        ...field,
        ref: 'day',
        label: 'Day',
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['Sat', 'Sun'] },
      }),
    );
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'add_field',
      arguments: {
        signupId: 'sig_1',
        ref: 'day',
        label: 'Day',
        fieldType: 'enum',
        choices: ['Sat', 'Sun'],
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(fields.addField).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      ref: 'day',
      label: 'Day',
      fieldType: 'enum',
      config: { fieldType: 'enum', choices: ['Sat', 'Sun'] },
    });
    expect((r.structuredContent as { field: { config: unknown } }).field.config).toEqual({
      fieldType: 'enum',
      choices: ['Sat', 'Sun'],
    });
  });

  it('add_field passes beforeFieldId through and defaults text to a 200-character config', async () => {
    fields.addField.mockResolvedValueOnce(ok(field));
    const client = await connectTestClient(ctx, TOOLS);
    await client.callTool({
      name: 'add_field',
      arguments: {
        signupId: 'sig_1',
        ref: 'what',
        label: 'What',
        fieldType: 'text',
        beforeFieldId: 'fld_0',
      },
    });
    expect(fields.addField).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      ref: 'what',
      label: 'What',
      fieldType: 'text',
      config: { fieldType: 'text', maxLength: 200 },
      beforeFieldId: 'fld_0',
    });
  });

  it('add_field refuses a sortOrder and points at beforeFieldId', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'add_field',
      arguments: { signupId: 'sig_1', ref: 'what', label: 'What', fieldType: 'text', sortOrder: 0 },
    });
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('invalid_input');
    expect(JSON.stringify(r.structuredContent)).toContain('beforeFieldId');
    expect(fields.addField).not.toHaveBeenCalled();
  });

  it('add_field names what it takes when it refuses a key that is not sortOrder', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'add_field',
      arguments: {
        signupId: 'sig_1',
        ref: 'what',
        label: 'What',
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['a'] },
      },
    });
    expect(r.isError).toBe(true);
    const text = JSON.stringify(r.structuredContent);
    expect(text).toContain('invalid_input');
    expect(text).toContain(
      'add_field takes signupId, ref, label, fieldType, choices, currency and beforeFieldId.',
    );
    expect(text).not.toContain('no sortOrder');
    expect(fields.addField).not.toHaveBeenCalled();
  });

  it('update_field refuses a sortOrder and points at reorder_fields', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'update_field',
      arguments: { fieldId: 'fld_1', sortOrder: 0 },
    });
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('invalid_input');
    expect(JSON.stringify(r.structuredContent)).toContain('reorder_fields');
    expect(fields.updateField).not.toHaveBeenCalled();
  });

  it('reorder_fields passes the ids through and returns the fields', async () => {
    fields.reorderFields.mockResolvedValueOnce(ok([{ ...field, id: 'fld_2' }, field]));
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'reorder_fields',
      arguments: { signupId: 'sig_1', fieldIds: ['fld_2', 'fld_1'] },
    });
    expect(r.isError).toBeFalsy();
    expect(fields.reorderFields).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      fieldIds: ['fld_2', 'fld_1'],
    });
    expect((r.structuredContent as { fields: { id: string }[] }).fields.map((f) => f.id)).toEqual([
      'fld_2',
      'fld_1',
    ]);
  });

  it('update_field keeps the strict schema closed', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'update_field',
      arguments: { fieldId: 'fld_1', label: 'When', bogus: 1 },
    });
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('invalid_input');
    expect(fields.updateField).not.toHaveBeenCalled();
    fields.updateField.mockResolvedValueOnce(ok({ ...field, label: 'When' }));
    const good = await client.callTool({
      name: 'update_field',
      arguments: { fieldId: 'fld_1', label: 'When' },
    });
    expect(good.isError).toBeFalsy();
    expect(fields.updateField).toHaveBeenCalledWith(ctx.db, ctx.actor, 'fld_1', { label: 'When' });
  });

  it('delete_field is destructive and returns deleted', async () => {
    fields.deleteField.mockResolvedValueOnce(ok({ deleted: true }));
    const client = await connectTestClient(ctx, TOOLS);
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'delete_field')?.annotations?.destructiveHint).toBe(true);
    const r = await client.callTool({ name: 'delete_field', arguments: { fieldId: 'fld_1' } });
    expect(r.structuredContent).toEqual({ deleted: true });
  });
});

describe('slot tools', () => {
  it('add_slots sends the rows to the bulk service with capacity defaulting to 1', async () => {
    slots.addSlotsBulk.mockResolvedValueOnce(ok([slot, { ...slot, id: 'slot_2', capacity: null }]));
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'add_slots',
      arguments: {
        signupId: 'sig_1',
        rows: [{ values: { what: 'x' } }, { values: { what: 'y' }, capacity: null }],
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(slots.addSlotsBulk).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      rows: [
        { values: { what: 'x' }, capacity: 1 },
        { values: { what: 'y' }, capacity: null },
      ],
    });
    expect(r.structuredContent).toEqual({
      slots: [
        { id: 'slot_1', values: { what: 'x' }, capacity: 1, status: 'open', sortOrder: 0 },
        { id: 'slot_2', values: { what: 'x' }, capacity: null, status: 'open', sortOrder: 0 },
      ],
    });
  });

  it('add_slots passes beforeSlotId through', async () => {
    slots.addSlotsBulk.mockResolvedValueOnce(ok([slot]));
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'add_slots',
      arguments: { signupId: 'sig_1', beforeSlotId: 'slot_9', rows: [{ values: { what: 'x' } }] },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(slots.addSlotsBulk).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      rows: [{ values: { what: 'x' }, capacity: 1 }],
      beforeSlotId: 'slot_9',
    });
  });

  it('add_slots refuses a row sortOrder and points at beforeSlotId', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    // An assistant that remembers the old input sends this to mean "at the
    // top". Dropping it quietly would put the slot last and call it a success.
    const r = await client.callTool({
      name: 'add_slots',
      arguments: { signupId: 'sig_1', rows: [{ values: { what: 'x' }, sortOrder: 0 }] },
    });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.structuredContent)).toContain('invalid_input');
    expect(JSON.stringify(r.structuredContent)).toContain('beforeSlotId');
    expect(slots.addSlotsBulk).not.toHaveBeenCalled();
  });

  it('add_slots says where the rows go and offers beforeSlotId, not sortOrder', () => {
    expect(addSlotsTool.description).toContain('beforeSlotId');
    expect(addSlotsTool.description).toContain('at the end');
    expect(addSlotsTool.description).not.toContain('sortOrder');
  });

  it('reorder_slots strips signupId and returns the slots in the new order', async () => {
    slots.reorderSlots.mockResolvedValueOnce(
      ok([
        { ...slot, id: 'slot_2', sortOrder: 0 },
        { ...slot, id: 'slot_1', sortOrder: 1 },
      ]),
    );
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'reorder_slots',
      arguments: { signupId: 'sig_1', slotIds: ['slot_2', 'slot_1'] },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(slots.reorderSlots).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      slotIds: ['slot_2', 'slot_1'],
    });
    expect(r.structuredContent).toEqual({
      slots: [
        { id: 'slot_2', values: { what: 'x' }, capacity: 1, status: 'open', sortOrder: 0 },
        { id: 'slot_1', values: { what: 'x' }, capacity: 1, status: 'open', sortOrder: 1 },
      ],
    });
  });

  it('reorder_slots relays a refusal with what was wrong', async () => {
    slots.reorderSlots.mockResolvedValueOnce(
      err(
        serviceError('invalid_input', 'slotIds must list every slot', {
          field: 'slotIds',
          details: { missing: ['slot_3'] },
        }),
      ),
    );
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'reorder_slots',
      arguments: { signupId: 'sig_1', slotIds: ['slot_2', 'slot_1'] },
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      error: { code: 'invalid_input', field: 'slotIds', details: { missing: ['slot_3'] } },
    });
  });

  it('reorder_slots asks for every slot id and says where to get them', () => {
    expect(reorderSlotsTool.description).toContain('every slot id');
    expect(reorderSlotsTool.description).toContain('get_signup');
    expect(reorderSlotsTool.description).toContain('nothing changes');
    expect(reorderSlotsTool.scope).toBe('signups:write');
  });

  it('update_slot addresses the slot by id', async () => {
    slots.updateSlot.mockResolvedValueOnce(ok({ ...slot, capacity: 4 }));
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'update_slot',
      arguments: { slotId: 'slot_1', capacity: 4 },
    });
    expect(slots.updateSlot).toHaveBeenCalledWith(ctx.db, ctx.actor, 'slot_1', { capacity: 4 });
    expect((r.structuredContent as { slot: { capacity: number } }).slot.capacity).toBe(4);
  });

  it('update_slot and update_slots say what a field left out of values means, and how to clear one', async () => {
    for (const tool of [updateSlotTool, updateSlotsTool]) {
      expect(tool.description).toMatch(/left out of .*values keeps the value/);
      expect(tool.description).toContain('null clears one');
      expect(tool.description).not.toContain('include every field');
    }
    slots.updateSlot.mockResolvedValueOnce(ok({ ...slot, values: {} }));
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'update_slot',
      arguments: { slotId: 'slot_1', values: { what: null } },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(slots.updateSlot).toHaveBeenCalledWith(ctx.db, ctx.actor, 'slot_1', {
      values: { what: null },
    });
  });

  it('update_slot refuses a sortOrder and points at reorder_slots', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    // One slot's number on its own can tie with another's, which is how a slot
    // meant for the top landed second.
    const r = await client.callTool({
      name: 'update_slot',
      arguments: { slotId: 'slot_1', sortOrder: 0 },
    });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.structuredContent)).toContain('invalid_input');
    expect(JSON.stringify(r.structuredContent)).toContain('reorder_slots');
    expect(slots.updateSlot).not.toHaveBeenCalled();
  });

  it('update_slot sends order changes to reorder_slots', () => {
    expect(updateSlotTool.description).toContain('reorder_slots');
    expect(updateSlotTool.description).not.toContain('sortOrder');
  });

  it('update_slots hands the rows to the service and lists the slots it returns', async () => {
    slots.updateSlotsBulk.mockResolvedValueOnce(
      ok([
        { ...slot, values: { what: 'x', where: 'Hall' } },
        { ...slot, id: 'slot_2', capacity: 3 },
      ]),
    );
    const client = await connectTestClient(ctx, TOOLS);
    const rows = [
      { slotId: 'slot_1', values: { what: 'x', where: 'Hall' } },
      { slotId: 'slot_2', capacity: 3 },
    ];
    const r = await client.callTool({
      name: 'update_slots',
      arguments: { signupId: 'sig_1', slots: rows },
    });
    expect(slots.updateSlotsBulk).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      slots: rows,
    });
    const out = (r.structuredContent as { slots: { id: string }[] }).slots;
    expect(out.map((s) => s.id)).toEqual(['slot_1', 'slot_2']);
  });

  it('update_slots refuses a row with a sortOrder and points at reorder_slots', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'update_slots',
      arguments: { signupId: 'sig_1', slots: [{ slotId: 'slot_1', sortOrder: 0 }] },
    });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.structuredContent)).toContain('invalid_input');
    expect(JSON.stringify(r.structuredContent)).toContain('reorder_slots');
    expect(slots.updateSlotsBulk).not.toHaveBeenCalled();
  });

  it('add_field points at update_slots for filling in the new field', () => {
    expect(addFieldTool.description).toContain('update_slots');
    expect(updateSlotsTool.scope).toBe('signups:write');
    expect(updateSlotsTool.description).toContain('nothing changes');
  });

  it('delete_slot asks the service not to force unless told, and relays the conflict', async () => {
    slots.deleteSlot.mockResolvedValueOnce(
      err(
        serviceError('conflict', '2 people have signed up for this slot', {
          details: { filled: 2 },
        }),
      ),
    );
    const client = await connectTestClient(ctx, TOOLS);
    const refused = await client.callTool({ name: 'delete_slot', arguments: { slotId: 'slot_1' } });
    expect(slots.deleteSlot).toHaveBeenCalledWith(ctx.db, ctx.actor, 'slot_1', { force: false });
    expect(
      (refused.structuredContent as { error: { code: string; details: { filled: number } } }).error,
    ).toMatchObject({ code: 'conflict', details: { filled: 2 } });
    slots.deleteSlot.mockResolvedValueOnce(ok({ deleted: true, commitmentsRemoved: 2 }));
    const forced = await client.callTool({
      name: 'delete_slot',
      arguments: { slotId: 'slot_1', force: true },
    });
    expect(slots.deleteSlot).toHaveBeenLastCalledWith(ctx.db, ctx.actor, 'slot_1', { force: true });
    expect(forced.structuredContent).toEqual({ deleted: true, commitmentsRemoved: 2 });
  });
});

/**
 * Each tool's refusal of a key it doesn't know, the keys it should name (read
 * from the schemas the tool is built from, so a key added there is expected
 * here too), and a call that sends one unknown key.
 */
const UNKNOWN_KEY_REFUSALS = [
  {
    tool: 'add_field',
    arguments: { signupId: 'sig_1', ref: 'what', label: 'What', fieldType: 'text', bogus: 1 },
    message:
      'add_field takes signupId, ref, label, fieldType, choices, currency and beforeFieldId. To place the field, pass beforeFieldId.',
    keys: ['signupId', ...Object.keys(DraftFieldSchema.shape), 'beforeFieldId'],
  },
  {
    tool: 'update_field',
    arguments: { fieldId: 'fld_1', bogus: 1 },
    message: 'update_field takes label, fieldType and config. To reorder, call reorder_fields.',
    keys: Object.keys(SlotFieldUpdateInputSchema.omit({ sortOrder: true }).shape),
  },
  {
    tool: 'add_slots',
    arguments: { signupId: 'sig_1', rows: [{ values: { what: 'x' }, bogus: 1 }] },
    message: 'A row takes values and capacity only. To place rows, pass beforeSlotId.',
    keys: Object.keys(SlotBulkRowSchema.omit({ sortOrder: true }).shape),
  },
  {
    tool: 'update_slot',
    arguments: { slotId: 'slot_1', bogus: 1 },
    message: 'update_slot takes values, capacity and status. To reorder, call reorder_slots.',
    keys: Object.keys(SlotUpdateInputSchema.omit({ sortOrder: true }).shape),
  },
  {
    tool: 'update_slots',
    arguments: { signupId: 'sig_1', slots: [{ slotId: 'slot_1', bogus: 1 }] },
    message: 'A row takes slotId, values, capacity and status. To reorder, call reorder_slots.',
    keys: Object.keys(SlotUpdateRowSchema.shape),
  },
];

describe('refusing a key a tool does not take', () => {
  it.each(UNKNOWN_KEY_REFUSALS)('$tool says what it takes', async (c) => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({ name: c.tool, arguments: c.arguments });
    expect(r.isError).toBe(true);
    const text = JSON.stringify(r.structuredContent);
    expect(text).toContain('invalid_input');
    expect(text).toContain(c.message);
  });

  it.each(UNKNOWN_KEY_REFUSALS)('$tool names every key its schemas give it', (c) => {
    for (const key of c.keys) expect(c.message).toMatch(new RegExp(`\\b${key}\\b`));
  });
});
