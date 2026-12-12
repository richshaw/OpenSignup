import { z } from 'zod';
import { NAME_MAX_LENGTH } from '@/lib/participant-limits';

export function idOf<P extends string>(prefix: P) {
  const re = new RegExp(`^${prefix}_[A-Za-z0-9]{22}$`);
  return z.string().regex(re, `expected ${prefix} id`);
}

export function normalizeEmail(v: string): string {
  return v.trim().toLowerCase();
}

/** What a schema says when it refuses a string holding a NUL character. */
export const NUL_MESSAGE = 'must not contain a NUL character';

/** Whether `value` holds a NUL character (U+0000). */
export function hasNul(value: string): boolean {
  return value.includes('\u0000');
}

/**
 * `schema`, refusing a string that holds a NUL character (U+0000). Postgres
 * stores one neither in a text column nor in jsonb, and its error reaches the
 * caller as a 500, so a schema for text that is stored refuses it instead, as
 * `invalid_input` on the field. It runs after the schema's own checks, so
 * theirs are still reported first, and its issue is a `custom` one, which no
 * reasons table names.
 */
export function withoutNul<T extends z.ZodType<string, z.ZodTypeDef, string>>(schema: T) {
  return schema.refine((value) => !hasNul(value), NUL_MESSAGE);
}

// Normalize before validating so callers can pass raw input with surrounding
// whitespace; max(254) is enforced on the raw string to reject pathologically
// long inputs even when most of it is whitespace.
export const EmailSchema = z.string().max(254).transform(normalizeEmail).pipe(z.string().email());

// Trimmed before the min(1) check, like EmailSchema, so a name of only spaces
// is refused rather than stored blank. max(NAME_MAX_LENGTH) is on the raw string.
export const NameSchema = withoutNul(
  z
    .string()
    .max(NAME_MAX_LENGTH)
    .transform((v) => v.trim())
    .pipe(z.string().min(1, 'name is required')),
);

/**
 * The largest value a Postgres int (int4) column holds. A number past it is
 * an out-of-range error from Postgres, which reaches the caller as a 500, so
 * a schema for an int column caps at this instead.
 */
export const MAX_INT4 = 2_147_483_647;

// Bounded by the column, so a value past it is invalid_input on sortOrder
// rather than an out-of-range error from Postgres.
export const SortOrderSchema = z.number().int().nonnegative().max(MAX_INT4);

/**
 * An array of at most `max` items, which never parses more than `max` of them.
 * Zod 3 parses every item even once `.max()` has failed, recording an issue for
 * each bad one, so a 1 MB body of half a million wrong items built half a million
 * issues (some 150 MB) in a single request. This records the same `too_big`
 * issue `.max()` would, first, as `.max()` does, then parses only the first `max`
 * items. The issue isn't fatal, so the checks of the objects above still run,
 * though on the cut-down array, so one that counts its items can miss what the
 * full array would have shown. The first issue is the same either way, and the
 * value is invalid, so the cut-down array never reaches a caller. The JSON Schema an MCP client sees is the inner
 * array's, `maxItems` included.
 */
export function boundedArray<T extends z.ZodTypeAny>(
  item: T,
  { min, max }: { min?: number; max: number },
) {
  const array = z.array(item).max(max);
  return z.preprocess(
    (value, ctx) => {
      if (!Array.isArray(value) || value.length <= max) return value;
      ctx.addIssue({
        code: z.ZodIssueCode.too_big,
        maximum: max,
        type: 'array',
        inclusive: true,
        exact: false,
      });
      return value.slice(0, max);
    },
    min === undefined ? array : array.min(min),
  );
}

const TagSchema = withoutNul(z.string().min(1).max(40));

export const TagsSchema = boundedArray(TagSchema, { max: 20 }).default([]);
