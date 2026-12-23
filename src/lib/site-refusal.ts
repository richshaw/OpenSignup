// No imports, so a client component can use it: the sign-up dialog, the edit
// page's form and the Build tab's rail word a site's refusal here too.

/**
 * Where a site keeps the words for its own refusals (`details.reason`
 * `site.<name>`, from an answer in `src/site/`), by who reads them: the
 * message `<name>` in the audience's `extensions.errors` section of
 * `src/messages/extensions/<language>.json`. OpenSignup ships none.
 */
export const SITE_ERRORS = {
  participant: 'participant.extensions.errors',
  organizer: 'organizer.extensions.errors',
} as const;

export type SiteAudience = keyof typeof SITE_ERRORS;

/**
 * A translator for one audience's `SITE_ERRORS` section, as `siteWords`
 * (src/i18n/site-words.ts) gives a server component and `useTranslations`
 * a client one. Untyped, because OpenSignup's own catalog has no such
 * section for the types to know.
 */
export interface SiteWords {
  (key: string, values?: Record<string, string | number>): string;
  has(key: string): boolean;
}

/**
 * A refusal by a site's own rule (`details.reason` `site.<name>`), as a
 * screen words it: `line` is the site's words for it, filled in with the
 * refusal's `details.values` that are strings or numbers, or null when the
 * site has none and the screen says its general line instead. Null for any
 * other refusal. Never the refusal's `message`, which is English for API
 * callers. Kept short: the sign-up sheet carries it in its JavaScript.
 */
export function siteRefusal(
  words: SiteWords | undefined,
  details: { reason?: unknown; values?: unknown } | undefined,
): { line: string | null } | null {
  const name = /^site\.(\w+)$/.exec(String(details?.reason))?.[1];
  if (!name) return null;
  if (!words?.has(name)) return { line: null };
  const values = Object.entries(details?.values ?? {}).filter(
    ([, value]) => typeof value === 'string' || typeof value === 'number',
  );
  return { line: words(name, Object.fromEntries(values)) };
}
