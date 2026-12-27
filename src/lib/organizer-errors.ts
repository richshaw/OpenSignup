// For pages rendered on the server. The Build tab and Magic Compose word their
// refusals in `saveErrorMessage` and `explainDraftFailure` instead, which carry
// less into the browser's JavaScript than this file's tables would.
import type { Translator } from '@/i18n/translator';
import { isErrorCode, type ErrorCode } from './error-codes';
import type { ErrorReason, ServiceError } from './errors';
import { siteRefusal, type SiteWords } from './site-refusal';
import { TITLE_MIN_LENGTH } from './signup-limits';

/**
 * A screen's own lines for a refusal: each under the `details.reason` or the
 * code it words, and `other` for any refusal it has no line for. None for
 * `forbidden`, which reads the same on every screen.
 */
export type OwnLines = Partial<
  Record<ErrorReason | Exclude<ErrorCode, 'forbidden'> | 'other', string>
>;

/**
 * What an organizer page rendered on the server says for a refusal, in the
 * translator's language. A viewer's refusal (`forbidden`) reads the same on
 * every screen: the line for its code. A refusal by a site's own rule
 * (`details.reason` `site.<name>`) reads as the site's words for it, from
 * `site` (`siteWords(locale, 'organizer')`), and otherwise as the screen's
 * `other` or the line for `internal`: the line for its code (`conflict`'s
 * "Reload to see the latest changes") is about another case. Any other, the
 * first of:
 *
 * 1. the screen's line for the reason;
 * 2. the line every screen gives that reason (`title_too_short`);
 * 3. the screen's line for the code;
 * 4. the screen's `other`;
 * 5. the line for the code.
 *
 * Never the service's `message`, which is English for API callers ("your
 * role cannot modify this workspace").
 */
export function refusalText(
  t: Translator<'organizer.errors'>,
  error: Pick<ServiceError, 'code' | 'details'>,
  own: OwnLines = {},
  site?: SiteWords,
): string {
  if (error.code === 'forbidden') return t('code.forbidden');
  const reason = error.details?.reason;
  const bySite = siteRefusal(site, error.details);
  if (bySite) return bySite.line ?? own.other ?? t('code.internal');
  return (
    ownLine(own, reason) ??
    (reason === 'title_too_short' ? t('titleTooShort', { min: TITLE_MIN_LENGTH }) : undefined) ??
    own[error.code] ??
    own.other ??
    t(`code.${error.code}`)
  );
}

/**
 * The same, for the error code a page's `?error=` carries, which a server
 * action put there after a refusal (`refusalQuery`). Null for anything that
 * isn't a code, so a link can't put words of its own on the page. A site's
 * reason in `?reason=` is read too, but only a site's: its words come from
 * the catalog, and its `values` don't travel in the address, so they can't
 * use any.
 */
export function refusalFromQuery(
  t: Translator<'organizer.errors'>,
  error: string | undefined,
  own: OwnLines = {},
  site?: { reason: string | undefined; words: SiteWords | undefined },
): string | null {
  if (!isErrorCode(error)) return null;
  const reason = site?.reason;
  return siteRefusal(undefined, { reason })
    ? refusalText(t, { code: error, details: { reason: reason as ErrorReason } }, own, site?.words)
    : refusalText(t, { code: error }, own);
}

/**
 * The query a server action redirects with after a refusal, for
 * `refusalFromQuery`: `error=<code>`, and `&reason=site.<name>` when a site's
 * rule refused.
 */
export function refusalQuery(error: Pick<ServiceError, 'code' | 'details'>): string {
  const reason = error.details?.reason;
  return siteRefusal(undefined, { reason })
    ? `error=${error.code}&reason=${reason}`
    : `error=${error.code}`;
}

/** The screen's line for `reason`, if it is one of `own`'s keys (not `toString` or the like). */
function ownLine(own: OwnLines, reason: ErrorReason | undefined): string | undefined {
  return reason !== undefined && Object.hasOwn(own, reason) ? own[reason] : undefined;
}
