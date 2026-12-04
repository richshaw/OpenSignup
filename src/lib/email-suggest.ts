import type { CatalogLocale } from '@/i18n/config';

/** Domains offered on every signup, whatever its language. */
const COMMON_DOMAINS = [
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'live.com',
  'proton.me',
  'protonmail.com',
];

/**
 * Domains offered only on a signup in that language, beside the common ones.
 * Kept apart so that a real address from another country isn't "corrected":
 * with `hotmail.se` on every signup, a German's `hotmail.de` would be one edit
 * from it.
 */
const DOMAINS_BY_LOCALE = new Map<CatalogLocale, readonly string[]>([
  [
    'sv',
    [
      'hotmail.se',
      'live.se',
      'yahoo.se',
      'telia.com',
      'comhem.se',
      'bredband.net',
      'spray.se',
      'bahnhof.se',
    ],
  ],
]);

/**
 * The address the participant probably meant, when the part after the `@` is
 * a close typo of a common domain or of one common in the signup's language
 * (`locale`), else null.
 */
export function suggestEmail(email: string, locale?: string): string | null {
  const known = [...COMMON_DOMAINS, ...(DOMAINS_BY_LOCALE.get(locale as CatalogLocale) ?? [])];
  const at = email.indexOf('@');
  if (at < 0) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  if (!domain) return null;
  if (known.includes(domain)) return null;

  let best: { domain: string; distance: number } | null = null;
  for (const candidate of known) {
    const d = levenshtein(domain, candidate);
    if (!best || d < best.distance) best = { domain: candidate, distance: d };
  }

  if (!best || best.distance === 0 || best.distance > 2) return null;
  // Avoid suggesting when they've written a short but unrelated domain
  if (domain.length < 5 && best.distance > 1) return null;
  return `${local}@${best.domain}`;
}

/** Every language's domains, for a page that isn't in the person's language. */
const ALL_DOMAINS = [...COMMON_DOMAINS, ...[...DOMAINS_BY_LOCALE.values()].flat()];

/**
 * Real mail domains that the rules below would otherwise take for a typo of
 * a common one (`mail.com` is one letter from `gmail.com`). Only those: a
 * real domain the rules leave alone anyway (`gmx.de`) needs no entry.
 */
const REAL_NEARBY_DOMAINS = ['mail.com', 'email.com', 'ymail.com', 'cloud.com', 'melia.com'];

/**
 * Providers with a domain per country, `hotmail.de` beside `hotmail.com`, so
 * a change to the end alone may move a real address to another country.
 */
const PER_COUNTRY = new Set(['hotmail', 'live', 'outlook', 'yahoo', 'msn', 'aol']);

/**
 * The address someone signing in probably meant, else null. Stricter than
 * `suggestEmail`, because here a suggestion stops the send until they answer
 * it, so a wrong one gets in the way of a real address at every sign-in:
 *
 * - any language's domains are checked, since the sign-in page is in the
 *   site's language, not the person's, and a real one is never changed;
 * - a domain is suggested one letter away (`gmail.con`), or with two
 *   neighbouring letters of its name swapped (`gmial.com`), never for two
 *   letters changed (`tesla.com` isn't `telia.com`);
 * - a name of four letters or fewer (`me`, `aol`, `live`) is never changed,
 *   only its ending (`live.con`), since one letter of so few makes another
 *   word more often than a typo (`line.com`, `aon.com`);
 * - an ending of two letters, which may be a country's, is never changed to
 *   another (`spray.de` isn't `spray.se`), nor to `.com` for a provider with
 *   a domain per country, which means `hotmail.cm` gets no suggestion either.
 *
 * The part before the `@` is kept as typed.
 */
export function signInEmailSuggestion(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at < 0) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  if (!domain || ALL_DOMAINS.includes(domain) || REAL_NEARBY_DOMAINS.includes(domain)) return null;
  const typed = splitDomain(domain);

  let best: { domain: string; distance: number } | null = null;
  for (const candidate of ALL_DOMAINS) {
    const distance = levenshtein(domain, candidate);
    const { name, tld } = splitDomain(candidate);
    const close =
      distance === 1 || (distance === 2 && tld === typed.tld && swapsNeighbours(domain, candidate));
    if (!close) continue;
    if (name !== typed.name && name.length <= 4) continue;
    const country = typed.tld.length === 2 && (tld.length === 2 || PER_COUNTRY.has(name));
    if (name === typed.name && country) continue;
    if (!best || distance < best.distance) best = { domain: candidate, distance };
  }

  if (!best) return null;
  // Avoid suggesting when they've written a short but unrelated domain
  if (domain.length < 5 && best.distance > 1) return null;
  return `${local}@${best.domain}`;
}

/** `domain` before its last dot, and after it. */
function splitDomain(domain: string): { name: string; tld: string } {
  const dot = domain.lastIndexOf('.');
  return { name: domain.slice(0, Math.max(dot, 0)), tld: domain.slice(dot + 1) };
}

/** Whether `b` is `a` with two neighbouring characters swapped. */
function swapsNeighbours(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return (
    i < a.length && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
  );
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min((curr[j - 1] ?? 0) + 1, (prev[j] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n] ?? 0;
}
