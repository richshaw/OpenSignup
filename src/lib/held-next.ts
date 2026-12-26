import { isSitePath, type HeldSignUp } from '@/services/site-rules';
import { heldNext } from '@/site/held-next';
import { log } from './log';

/**
 * The path of the site's own page where a held sign-up goes on
 * (`src/site/held-next.ts`), or null on a site that has none. It carries the
 * edit token, so treat it as an edit link: never log it, and never link to it
 * for anyone but whoever holds the token.
 *
 * An answer that isn't a path on this site, or an error, is a mistake of the
 * site's. It's logged and ignored rather than thrown, because the sign-up is
 * already made: the person then sees that their spot is held, with no link.
 * What the site answered, or what its error says, may hold the token, so the
 * log line leaves it out.
 */
export function heldNextPath(held: HeldSignUp): string | null {
  if (!heldNext) return null;
  let path: unknown;
  try {
    path = heldNext(held);
  } catch {
    // Reported below, with any other answer that can't be used.
  }
  if (typeof path === 'string' && isSitePath(path)) return path;
  log.error(
    { commitmentId: held.commitmentId },
    'src/site/held-next.ts gave no path on this site (one that starts with a single /), so a held sign-up links nowhere',
  );
  return null;
}
