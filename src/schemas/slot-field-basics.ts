import { toKebab } from '@/lib/kebab';
import { STARTING_CURRENCY, type Currency } from '@/lib/currencies';
import type { SlotFieldConfig } from './slot-fields';

// The slot-field constants and helpers the Build tab runs in the browser.
// This module must not import zod (types aside): `slot-fields.ts` builds its
// schemas at the top level, so a client value import from there ships all of
// zod to the browser. `slot-fields.ts` re-exports these for server code.

export const FIELD_TYPES = ['text', 'date', 'time', 'number', 'money', 'enum'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** The longest a field's name may be. */
export const LABEL_MAX_LENGTH = 80;

export const MAX_CHOICES = 20;
export const CHOICE_MAX_LENGTH = 60;

/** How close to its maximum a box on the Build tab gets before it shows its character count. */
const COUNT_WITHIN = 10;

/** The length at which a box that takes `max` characters starts to show its count. */
export function countFrom(max: number): number {
  return max - COUNT_WITHIN;
}

/** A text field's `maxLength` when the organizer hasn't set one. */
export const TEXT_DEFAULT_MAX_LENGTH = 200;

export const REF_MAX_LENGTH = 40;

function cutRef(base: string, maxLength: number): string {
  return base.slice(0, maxLength).replace(/-+$/, '');
}

/**
 * A new field's ref, made from its name: kebab-case, cut to fit `RefSchema`,
 * and numbered (`-2`, `-3`…) when `existingRefs` already has it.
 */
export function toFieldRef(name: string, existingRefs: readonly string[]): string {
  const base = cutRef(toKebab(name), REF_MAX_LENGTH) || 'field';
  if (!existingRefs.includes(base)) return base;
  for (let i = 2; ; i++) {
    const suffix = `-${i}`;
    const ref = `${cutRef(base, REF_MAX_LENGTH - suffix.length)}${suffix}`;
    if (!existingRefs.includes(ref)) return ref;
  }
}

/**
 * A list of enum choices, trimmed, without blanks or repeats (the first copy
 * stays), and cut to `MAX_CHOICES`.
 */
export function sanitizeEnumChoices(choices: string[] | undefined): string[] {
  return (choices ?? [])
    .map((c) => c.trim())
    .filter((c, i, all) => c.length > 0 && all.indexOf(c) === i)
    .slice(0, MAX_CHOICES);
}

/**
 * A new field's starting config for its type. The Build tab, Magic Compose and
 * the MCP `add_field` tool all create fields through this, so they agree. A
 * Money field with no currency given is in US dollars.
 */
export function configFor(
  fieldType: FieldType,
  choices?: string[],
  currency: Currency = STARTING_CURRENCY.en,
): SlotFieldConfig {
  switch (fieldType) {
    case 'text':
      return { fieldType: 'text', maxLength: TEXT_DEFAULT_MAX_LENGTH };
    case 'date':
      return { fieldType: 'date' };
    case 'time':
      return { fieldType: 'time' };
    case 'number':
      return { fieldType: 'number' };
    case 'money':
      return { fieldType: 'money', currency };
    case 'enum':
      return { fieldType: 'enum', choices: sanitizeEnumChoices(choices) };
  }
}
