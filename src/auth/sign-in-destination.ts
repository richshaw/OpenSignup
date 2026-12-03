import { isConsentPath } from '@/oauth/config';
import { safeCallbackUrl } from './callback-url';

/**
 * Where someone signing in is headed, as a closed set: making a new signup
 * (the New signup page, whatever its query), connecting an app (an OAuth
 * consent page), or anywhere else. `/login` words its heading and intro by
 * it, and `auth.magic_link_sent` records it as `next`, so the sign-in step can
 * be counted for people who are starting out apart from people coming back.
 */
export type SignInDestination = 'new_signup' | 'connect' | 'other';

const NEW_SIGNUP_PATH = '/app/signups/new';

/**
 * The destination of a sign-in that comes back to `callbackUrl`. Only the
 * path `safeCallbackUrl` makes of it counts, so a callback the page wouldn't
 * go to is `other`, as it falls back to the dashboard, and nothing in its
 * query or fragment can choose the wording. `safeCallbackUrl` writes back a
 * parsed path, whose own `?` and `#` are percent-encoded, so the path is what
 * comes before the first of them. An encoded path (`/app/signups/%6Eew`) is
 * compared as written: it is `other`, the wording the page had before.
 */
export function signInDestination(
  callbackUrl: string | string[] | undefined | null,
): SignInDestination {
  const [path] = safeCallbackUrl(callbackUrl).split(/[?#]/, 1);
  if (path === NEW_SIGNUP_PATH) return 'new_signup';
  if (path !== undefined && isConsentPath(path)) return 'connect';
  return 'other';
}

/**
 * The destination of the magic link Auth.js hands `sendVerificationRequest`:
 * its `callbackUrl`, which Auth.js has made an absolute URL on this site (its
 * `redirect` callback turns `/app` into `<origin>/app` and anything off the
 * site into the origin). Only the path and query are read; the origin may be
 * the request's own host rather than `AUTH_URL`'s, as `canonicalizeMagicLinkUrl`
 * explains. A link with no readable callback is `other`.
 */
export function magicLinkDestination(link: string): SignInDestination {
  let callback: URL;
  try {
    const url = new URL(link);
    callback = new URL(url.searchParams.get('callbackUrl') ?? '', url);
  } catch {
    return 'other';
  }
  return signInDestination(`${callback.pathname}${callback.search}`);
}
