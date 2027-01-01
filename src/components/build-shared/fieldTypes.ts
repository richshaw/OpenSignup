import { Type, Banknote, Calendar, Clock, Hash, List } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { DATE_INPUT_MAX, DATE_INPUT_MIN } from '@/lib/reminder-fields';
import type { Currency } from '@/lib/currencies';
import type { FieldType, SlotFieldConfig } from '@/schemas/slot-fields';

/** Each field type's icon. Its name is `organizer.build.fieldType.<type>` in the catalog. */
export interface FieldTypeMeta {
  icon: LucideIcon;
}

export const FIELD_TYPE_META: Record<FieldType, FieldTypeMeta> = {
  text: { icon: Type },
  date: { icon: Calendar },
  time: { icon: Clock },
  number: { icon: Hash },
  money: { icon: Banknote },
  enum: { icon: List },
};

/** The boxed look of that input, wherever a value is typed into one. */
export const FIELD_VALUE_INPUT_CLASS =
  'field-value-input rounded-md border border-surface-sunk bg-white px-2.5 py-1.5 text-[13px] text-ink outline-none focus:border-brand';

/**
 * The input a value of each type is typed into. List values use EnumPicker and
 * times use TimeSelect instead, so nothing falls back to the browser's time box.
 * Its placeholder is `organizer.build.placeholder.<type>` in the catalog.
 */
export type FieldValueInput = {
  type: string;
  min?: string;
  max?: string;
  step?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  maxLength?: number;
  /** A Money field's, whose sign shows in the box with the amount (`ValueInput`). */
  currency?: Currency;
};

type InputFieldType = Exclude<FieldType, 'enum' | 'time'>;

const FIELD_VALUE_INPUTS: Record<InputFieldType, FieldValueInput> = {
  text: { type: 'text' },
  // The picker starts and ends where the services do; they refuse a date
  // before 1900 or a year of more than four digits.
  date: { type: 'date', min: DATE_INPUT_MIN, max: DATE_INPUT_MAX },
  number: { type: 'number', inputMode: 'numeric' },
  // `any`, so 12.50 is allowed while the arrows still go up by a whole one.
  money: { type: 'number', inputMode: 'decimal', min: '0', step: 'any' },
};

/**
 * The control a value of `config`'s field is set with, wherever the Build tab
 * sets one (a slot editor's cell, a group's heading), so each can only offer a
 * value the server takes: a List field's choices, a start and an end time
 * list for a Time field, else the input for its type, a Text field's held to
 * its length.
 */
export type FieldValueControl =
  | { kind: 'enum'; choices: string[] }
  | { kind: 'time' }
  | { kind: 'input'; fieldType: InputFieldType; input: FieldValueInput };

export function fieldValueControl(config: SlotFieldConfig): FieldValueControl {
  switch (config.fieldType) {
    case 'enum':
      return { kind: 'enum', choices: config.choices };
    case 'time':
      return { kind: 'time' };
    case 'text':
      return {
        kind: 'input',
        fieldType: 'text',
        input: { ...FIELD_VALUE_INPUTS.text, maxLength: config.maxLength },
      };
    case 'money':
      return {
        kind: 'input',
        fieldType: 'money',
        input: { ...FIELD_VALUE_INPUTS.money, currency: config.currency },
      };
    default:
      return {
        kind: 'input',
        fieldType: config.fieldType,
        input: FIELD_VALUE_INPUTS[config.fieldType],
      };
  }
}
