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
 * Where a site keeps the words for its own refusals of a publish or a reopen
 * (`src/site/publish-rule.ts`): a section `<name>` with `title`, `body`,
 * `action` and `dismiss` (`sitePublishRefusal`). OpenSignup ships none.
 */
export const SITE_PUBLISH = 'organizer.extensions.publish';

/** The messages of a `SITE_PUBLISH` section. */
export const SITE_PUBLISH_WORDS = ['title', 'body', 'action', 'dismiss'] as const;

/**
 * A translator for one audience's `SITE_ERRORS` section, or for
 * `SITE_PUBLISH`, as `siteWords` and `sitePublishWords`
 * (src/i18n/site-words.ts) give a server component and `useTranslations`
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
  const name = siteReasonName(details?.reason);
  if (!name) return null;
  return { line: words?.has(name) ? words(name, siteValues(details?.values)) : null };
}

/** The name in a site's `details.reason` (`members_only` in `site.members_only`), or undefined for any other. */
export function siteReasonName(reason: unknown): string | undefined {
  return /^site\.(\w+)$/.exec(String(reason))?.[1];
}

/** What a site's words can print of a refusal's `details.values`: the strings and the numbers. */
export function siteValues(values: unknown): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(values ?? {}).filter(
      ([, value]) => typeof value === 'string' || typeof value === 'number',
    ),
  );
}
