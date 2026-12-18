import { randomInt } from 'node:crypto';
import { toKebab } from './kebab';

const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz';
/**
 * The random suffix's length unless the instance sets `SLUG_SUFFIX_LENGTH`:
 * 5 characters, 25 bits. Each character adds 5 bits, so 26 gives 130.
 */
export const DEFAULT_SLUG_SUFFIX_LENGTH = 5;
const MAX_BASE_LENGTH = 60;

function randomSuffix(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CROCKFORD[randomInt(CROCKFORD.length)];
  }
  return out;
}

/**
 * A slug without the suffix `toSlug(…, { suffix: true })` added, so two
 * titles can be compared by the words their slugs keep. A slug without one
 * comes back as it is. A suffix of the default length is taken off too, so a
 * slug made before the instance lengthened its suffix still compares.
 */
export function slugBase(slug: string, suffixLength = DEFAULT_SLUG_SUFFIX_LENGTH): string {
  const suffixes = [...new Set([suffixLength, DEFAULT_SLUG_SUFFIX_LENGTH])]
    .map((n) => `[${CROCKFORD}]{${n}}`)
    .join('|');
  return slug.replace(new RegExp(`-(?:${suffixes})$`), '');
}

export interface SlugOptions {
  suffix?: boolean;
  /** The suffix's length in characters, 5 bits each. */
  suffixLength?: number;
  fallback?: string;
}

export function toSlug(input: string, opts: SlugOptions = {}): string {
  const { suffix = false, fallback = 'signup', suffixLength = DEFAULT_SLUG_SUFFIX_LENGTH } = opts;
  let base = toKebab(input);
  if (!base) base = fallback;
  if (base.length > MAX_BASE_LENGTH) base = base.slice(0, MAX_BASE_LENGTH).replace(/-+$/, '');
  if (!suffix) return base;
  return `${base}-${randomSuffix(suffixLength)}`;
}

/**
 * The slug with any punctuation typed straight after a pasted link taken off
 * its end ("…/s/team-snacks-a7vc8." reads as "team-snacks-a7vc8"). A slug only
 * holds a-z, 0-9 and "-" (`toSlug`), so nothing else at its end can be part
 * of one. Only the end: a stray character in the middle is left as it is.
 */
export function trimSlugTail(slug: string): string {
  return slug.replace(/[^a-z0-9-]+$/, '');
}
