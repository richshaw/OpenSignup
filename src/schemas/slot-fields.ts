import { z } from 'zod';
import { CURRENCIES } from '@/lib/currencies';
import { boundedArray, SortOrderSchema, withoutNul } from './common';
import { MAX_REORDER_IDS } from './slots';
import {
  CHOICE_MAX_LENGTH,
  FIELD_TYPES,
  LABEL_MAX_LENGTH,
  MAX_CHOICES,
  REF_MAX_LENGTH,
  TEXT_DEFAULT_MAX_LENGTH,
  type FieldType,
} from './slot-field-basics';

// Client code imports these from `./slot-field-basics`, which has no zod in it.
export {
  FIELD_TYPES,
  MAX_CHOICES,
  REF_MAX_LENGTH,
  TEXT_DEFAULT_MAX_LENGTH,
  configFor,
  sanitizeEnumChoices,
  type FieldType,
} from './slot-field-basics';

export const RefSchema = z
  .string()
  .min(1)
  .max(REF_MAX_LENGTH)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'ref must be lowercase kebab');

export const LabelSchema = withoutNul(z.string().min(1).max(LABEL_MAX_LENGTH));

/**
 * One choice of an enum field, stored trimmed: a slot's value is trimmed
 * before it is checked against the choices, so a padded choice could never be
 * chosen, and a blank one is refused.
 */
const ChoiceSchema = withoutNul(z.string().trim().min(1).max(CHOICE_MAX_LENGTH));

const TextConfigSchema = z.object({
  fieldType: z.literal('text'),
  maxLength: z.number().int().positive().max(2000).default(TEXT_DEFAULT_MAX_LENGTH),
});

const DateConfigSchema = z.object({
  fieldType: z.literal('date'),
});

const TimeConfigSchema = z.object({
  fieldType: z.literal('time'),
});

const NumberConfigSchema = z.object({
  fieldType: z.literal('number'),
  unit: withoutNul(z.string().max(20)).optional(),
  target: z.number().optional(),
});

export const CurrencySchema = z.enum(CURRENCIES);

const MoneyConfigSchema = z.object({
  fieldType: z.literal('money'),
  currency: CurrencySchema,
});

const EnumConfigSchema = z.object({
  fieldType: z.literal('enum'),
  // Unique once trimmed: the picker keys its options by value, and a second
  // copy of a choice adds nothing a slot could be set to.
  choices: boundedArray(ChoiceSchema, { min: 1, max: MAX_CHOICES }).superRefine((choices, ctx) => {
    const seen = new Set<string>();
    choices.forEach((choice, index) => {
      if (seen.has(choice)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `choices must be unique: "${choice}" appears more than once`,
          path: [index],
        });
      }
      seen.add(choice);
    });
  }),
});

export const SlotFieldConfigSchema = z.discriminatedUnion('fieldType', [
  TextConfigSchema,
  DateConfigSchema,
  TimeConfigSchema,
  NumberConfigSchema,
  MoneyConfigSchema,
  EnumConfigSchema,
]);
export type SlotFieldConfig = z.infer<typeof SlotFieldConfigSchema>;

export const SlotFieldInputSchema = z
  .object({
    ref: RefSchema,
    label: LabelSchema,
    fieldType: z.enum(FIELD_TYPES),
    /** Position among the signup's fields. Omit to append. */
    sortOrder: SortOrderSchema.optional(),
    // Put the field in front of this one instead, and move it and every later
    // field down one. Not allowed together with `sortOrder`; `addField` checks
    // that, as `addSlotsBulk` does for `beforeSlotId`.
    beforeFieldId: z.string().optional(),
    config: SlotFieldConfigSchema,
  })
  .refine((d) => d.fieldType === d.config.fieldType, {
    message: 'fieldType must match config.fieldType',
    path: ['config', 'fieldType'],
  });
export type SlotFieldInput = z.infer<typeof SlotFieldInputSchema>;

export const SlotFieldUpdateInputSchema = z
  .object({
    label: LabelSchema.optional(),
    sortOrder: SortOrderSchema.optional(),
    fieldType: z.enum(FIELD_TYPES).optional(),
    config: SlotFieldConfigSchema.optional(),
  })
  .strict();
export type SlotFieldUpdateInput = z.infer<typeof SlotFieldUpdateInputSchema>;

// Every field id of the signup, in the order they should be shown. Bounded as
// `SlotReorderInputSchema` is: by what fits in the body cap.
export const SlotFieldReorderInputSchema = z.object({
  fieldIds: boundedArray(z.string(), { min: 1, max: MAX_REORDER_IDS }),
});

export type SlotFieldDefinition = {
  id: string;
  ref: string;
  label: string;
  fieldType: FieldType;
  sortOrder: number;
  config: SlotFieldConfig;
};
