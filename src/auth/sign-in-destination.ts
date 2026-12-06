import { NEW_SIGNUP_PATH } from '@/lib/organizer-paths';
import { isConsentPath } from '@/oauth/config';
import { safeCallbackUrl } from './callback-url';

/**
 * Where someone signing in is headed, as a closed set: making a new signup
 * (the New signup page, whatever its query), connecting an app (an OAuth
 * consent page), or anywhere else. `/login` words its heading and intro by
 * it, and `auth.magic_link_sent` records it as `next`, so the sign-in step can
 * be counted for people headed to New signup apart from everyone else.
 */
export type SignInDestination = 'new_signup' | 'connect' | 'other';

/**
 * Which callback paths get their own words on `/login`: the heading, intro
 * and tab title there, and the `next` that `auth.magic_link_sent` records,
 * all come from this table. A path no row matches is `other`, the page's
 * plain wording.
 */
const SIGN_IN_DESTINATIONS: readonly {
  destination: Exclude<SignInDestination, 'other'>;
  matches: (path: string) => boolean;
}[] = [
  { destination: 'new_signup', matches: (path) => path === NEW_SIGNUP_PATH },
  { destination: 'connect', matches: isConsentPath },
];

/** Only for parsing a path; nothing is ever fetched from it. */
const ANY_ORIGIN = 'https://sign-in.invalid';

/**
 * The destination of a sign-in that comes back to `callbackUrl`. Only the
 * path of the page `safeCallbackUrl` says the sign-in goes to counts, so a
 * callback it refuses is `other`, as it falls back to the dashboard, and
 * nothing in a query or fragment can choose the wording. An encoded path
 * (`/app/signups/%6Eew`) is compared as written: it is `other`, the wording
 * the page had before.
 */
export function signInDestination(
  callbackUrl: string | string[] | undefined | null,
): SignInDestination {
  const { pathname } = new URL(safeCallbackUrl(callbackUrl), ANY_ORIGIN);
  return SIGN_IN_DESTINATIONS.find((row) => row.matches(pathname))?.destination ?? 'other';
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
