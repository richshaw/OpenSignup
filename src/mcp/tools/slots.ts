import { z } from 'zod';
import { ok } from '@/lib/result';
import { boundedArray } from '@/schemas/common';
import {
  MAX_BULK_SLOT_ROWS,
  MAX_SLOT_UPDATE_ROWS,
  SlotBulkRowSchema,
  SlotCreateInputSchema,
  SlotReorderInputSchema,
  SlotUpdateInputSchema,
  SlotUpdateRowSchema,
} from '@/schemas/slots';
import {
  addSlotsBulk,
  deleteSlot,
  reorderSlots,
  updateSlot,
  updateSlotsBulk,
} from '@/services/slots';
import { defineTool } from '../registry';
import { slotOut } from './signups-read';
import { SLOT_VALUE_FORMATS, SLOT_VALUES_GUIDE, keysTaken } from './guides';

/**
 * Like the REST bulk row, but an omitted capacity means 1, as it does in
 * create_signup, and there is no sortOrder: an assistant asked for "at the
 * top" sent 0, tied with the slot already there and landed second. It says
 * which slot the rows go in front of instead, and the service does the numbers.
 * Strict, so a sortOrder from an assistant that remembers the old input is
 * refused: dropping it would put the slot last and report a success.
 */
const SlotRowShape = SlotBulkRowSchema.omit({ sortOrder: true }).extend({
  capacity: SlotCreateInputSchema.shape.capacity,
});
const SlotRowSchema = SlotRowShape.strict(
  `A row takes ${keysTaken(SlotRowShape.shape)} only. To place rows, pass beforeSlotId.`,
);

export const addSlotsTool = defineTool({
  name: 'add_slots',
  scope: 'signups:write',
  title: 'Add slots',
  description: `Add one or more slots (up to ${MAX_BULK_SLOT_ROWS}) to a signup. They go at the end, unless you pass beforeSlotId: then they go in front of that slot, in the order given, and that slot and everything after it move down. To put a slot first, pass the id of the slot that is first now. Each row has values (${SLOT_VALUE_FORMATS}) and a capacity. ${SLOT_VALUES_GUIDE} Call get_signup first to see the field refs and the slot ids.`,
  annotations: { readOnlyHint: false, destructiveHint: false },
  inputSchema: z.object({
    signupId: z.string(),
    rows: boundedArray(SlotRowSchema, { min: 1, max: MAX_BULK_SLOT_ROWS }),
    beforeSlotId: z
      .string()
      .optional()
      .describe('Put the new slots in front of this slot. Leave out to add them at the end.'),
  }),
  handler: async (ctx, input) => {
    const { signupId, ...rest } = input;
    const r = await addSlotsBulk(ctx.db, ctx.actor, signupId, rest);
    return r.ok ? ok({ slots: r.value.map(slotOut) }) : r;
  },
});

/**
 * Like the REST update, without sortOrder: one slot's number set on its own can
 * tie with another's. The browser sends both halves of a swap; an assistant
 * sent one, so it gets reorder_slots, which takes the whole order.
 */
const SlotUpdateInput = SlotUpdateInputSchema.omit({ sortOrder: true });
const SlotUpdateSchema = SlotUpdateInput.extend({ slotId: z.string() }).strict(
  `update_slot takes ${keysTaken(SlotUpdateInput.shape)}. To reorder, call reorder_slots.`,
);

export const updateSlotTool = defineTool({
  name: 'update_slot',
  scope: 'signups:write',
  title: 'Update slot',
  description:
    "Change a slot's values, capacity (a number, or null for unlimited) or status (open or closed). Pass only what changes, in values too: a field left out of values keeps the value it has, and null clears one. To change the order slots are shown in, call reorder_slots.",
  annotations: { readOnlyHint: false, destructiveHint: true },
  inputSchema: SlotUpdateSchema,
  handler: async (ctx, input) => {
    const { slotId, ...rest } = input;
    const r = await updateSlot(ctx.db, ctx.actor, slotId, rest);
    return r.ok ? ok({ slot: slotOut(r.value) }) : r;
  },
});

/**
 * update_slot's input for each slot, strict for the same reason. Built with
 * slotId first, so the refusal names it first, as a row is written.
 */
const SlotUpdateRowShape = z
  .object({ slotId: SlotUpdateRowSchema.shape.slotId })
  .extend(SlotUpdateRowSchema.omit({ slotId: true }).shape);
const SlotUpdateRowToolSchema = SlotUpdateRowShape.strict(
  `A row takes ${keysTaken(SlotUpdateRowShape.shape)}. To reorder, call reorder_slots.`,
);

export const updateSlotsTool = defineTool({
  name: 'update_slots',
  scope: 'signups:write',
  title: 'Update slots',
  description: `Change several slots of one signup in one call (up to ${MAX_SLOT_UPDATE_ROWS}), by the same rules as update_slot. Each row has a slotId and what changes for that slot: values, capacity (a number, or null for unlimited) or status (open or closed). A field left out of a row's values keeps the value that slot has, and null clears one. Each slot can appear once. If any row is refused, nothing changes, and the error's field names the row (slots.3.capacity). The result lists the slots in the order given. Filling in a field on every slot after add_field is one call.`,
  annotations: { readOnlyHint: false, destructiveHint: true },
  inputSchema: z.object({
    signupId: z.string(),
    slots: boundedArray(SlotUpdateRowToolSchema, { min: 1, max: MAX_SLOT_UPDATE_ROWS }),
  }),
  handler: async (ctx, input) => {
    const { signupId, ...rest } = input;
    const r = await updateSlotsBulk(ctx.db, ctx.actor, signupId, rest);
    return r.ok ? ok({ slots: r.value.map(slotOut) }) : r;
  },
});

export const deleteSlotTool = defineTool({
  name: 'delete_slot',
  scope: 'signups:write',
  title: 'Delete slot',
  description:
    "Remove a slot. If anyone has signed up for it the call fails with conflict and says how many; force: true removes the slot and those people's places.",
  annotations: { readOnlyHint: false, destructiveHint: true },
  askFirst: true,
  inputSchema: z.object({
    slotId: z.string(),
    force: z
      .boolean()
      .default(false)
      .describe('Remove the slot even if people have signed up for it.'),
  }),
  handler: (ctx, input) => deleteSlot(ctx.db, ctx.actor, input.slotId, { force: input.force }),
});

export const reorderSlotsTool = defineTool({
  name: 'reorder_slots',
  scope: 'signups:write',
  title: 'Reorder slots',
  description:
    "Put a signup's slots in a new order in one call. Pass every slot id of the signup exactly once, in the order the organizer wants them shown. When the signup is grouped by a date field, its days still show earliest first, and this order applies within each day. Get the ids from get_signup, or from the result of create_signup or add_slots. A list that leaves a slot out or names one twice is refused and nothing changes.",
  annotations: { readOnlyHint: false, destructiveHint: true },
  inputSchema: SlotReorderInputSchema.extend({ signupId: z.string() }),
  handler: async (ctx, input) => {
    const { signupId, ...rest } = input;
    const r = await reorderSlots(ctx.db, ctx.actor, signupId, rest);
    return r.ok ? ok({ slots: r.value.map(slotOut) }) : r;
  },
});
